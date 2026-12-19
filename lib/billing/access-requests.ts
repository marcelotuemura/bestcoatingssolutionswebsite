import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import type { MediaTrustedActor } from '@/lib/media-intelligence/auth/session';
import { billingBaseUrl } from '@/lib/billing/config';
import { withBillingActor, withBillingService } from '@/lib/billing/db';
import { sendBillingEmail, type SendResult } from '@/lib/billing/email';
import { getSettings } from '@/lib/billing/repo';
import {
  accessDecisionEmail,
  accessRequestEmail,
} from '@/lib/billing/templates';

/*
 * Customer-access requests. The database decides everything (who may ask,
 * who may approve, single use, expiry); this file only creates the email
 * link token and sends the emails. Only the token's SHA-256 is stored.
 */

export type AccessOperation =
  'create_estimate' | 'create_invoice' | 'record_payment';

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function decidePath(token: string): string {
  return `/media/billing/access/decide?t=${encodeURIComponent(token)}`;
}

type RequestRow = {
  id: string;
  requester: string;
  customer_id: string;
  operation: AccessOperation;
  note: string;
  status: string;
};

async function logAccessEmail(
  actor: MediaTrustedActor,
  requestId: string,
  to: string,
  subject: string,
  result: SendResult,
) {
  await withBillingActor(actor, (client) =>
    client.query(
      'select public.billing_log_access_email($1, $2, $3, $4, $5, $6, $7)',
      [
        requestId,
        to,
        subject,
        result.provider,
        'messageId' in result ? result.messageId : null,
        result.status,
        'error' in result ? result.error : null,
      ],
    ),
  );
}

/** Names for the emails (trusted server read; staff never get these rows). */
async function describe(requestId: string) {
  return withBillingService(async (client) => {
    const res = await client.query(
      `select r.operation, r.note, c.display_name as customer_name, c.city as customer_city,
              coalesce(nullif(u.display_name, ''), u.email, 'A staff member') as requester_name,
              case when u.email like '%@media.local' then null else u.email end as requester_email
         from public.billing_access_requests r
         join public.billing_customers c on c.id = r.customer_id
         left join public.media_users u on u.id = r.requester
        where r.id = $1`,
      [requestId],
    );
    return res.rows[0] as
      | {
          operation: string;
          note: string;
          customer_name: string;
          customer_city: string;
          requester_name: string;
          requester_email: string | null;
        }
      | undefined;
  });
}

export async function requestCustomerAccess(
  actor: MediaTrustedActor,
  customerId: string,
  operation: AccessOperation,
  note: string,
): Promise<{ id: string; emailed: number; status: string }> {
  const token = randomBytes(32).toString('base64url');
  const { row, settings, approvers } = await withBillingActor(
    actor,
    async (client) => {
      const res = await client.query(
        'select * from public.billing_request_customer_access($1, $2, $3, $4)',
        [customerId, operation, note, hashAccessToken(token)],
      );
      const emails = await client.query(
        'select email from public.billing_approver_emails()',
      );
      return {
        row: res.rows[0] as RequestRow,
        settings: await getSettings(client),
        approvers: emails.rows.map((r) => r.email as string),
      };
    },
  );
  // An existing pending request is returned as is: its link was sent before.
  const fresh = await withBillingService(async (client) => {
    const r = await client.query(
      'select email_token_hash = $2 as fresh from public.billing_access_requests where id = $1',
      [row.id, hashAccessToken(token)],
    );
    return Boolean(r.rows[0]?.fresh);
  });
  if (!fresh) return { id: row.id, emailed: 0, status: row.status };

  const info = await describe(row.id);
  const recipients = approvers.length ? approvers : [settings.company_email];
  const mail = accessRequestEmail({
    settings,
    requesterName: info?.requester_name ?? 'A staff member',
    customerName: info?.customer_name ?? 'a customer',
    customerCity: info?.customer_city ?? '',
    operation,
    note,
    decideUrl: `${billingBaseUrl()}${decidePath(token)}`,
  });
  let emailed = 0;
  for (const to of recipients.filter(Boolean)) {
    const result = await sendBillingEmail({ to, ...mail });
    await logAccessEmail(actor, row.id, to, mail.subject, result);
    if (result.status !== 'failed') emailed += 1;
  }
  return { id: row.id, emailed, status: row.status };
}

export async function decideAccessRequest(
  actor: MediaTrustedActor,
  input: { id?: string; token?: string; approve: boolean },
): Promise<{ status: string; customerName: string }> {
  const row = await withBillingActor(actor, async (client) => {
    const res = input.token
      ? await client.query(
          'select * from public.billing_decide_access_request_by_token($1, $2)',
          [hashAccessToken(input.token), input.approve],
        )
      : await client.query(
          'select * from public.billing_decide_access_request($1, $2)',
          [input.id, input.approve],
        );
    return res.rows[0] as RequestRow;
  });
  const info = await describe(row.id);
  if (info?.requester_email) {
    const settings = await withBillingActor(actor, (c) => getSettings(c));
    const mail = accessDecisionEmail({
      settings,
      customerName: info.customer_name,
      operation: row.operation,
      approved: row.status === 'approved',
      useUrl: `${billingBaseUrl()}/media/billing`,
    });
    const result = await sendBillingEmail({
      to: info.requester_email,
      ...mail,
    });
    await logAccessEmail(
      actor,
      row.id,
      info.requester_email,
      mail.subject,
      result,
    );
  }
  return { status: row.status, customerName: info?.customer_name ?? '' };
}

export type PendingRequest = {
  id: string;
  operation: AccessOperation;
  note: string;
  status: string;
  created_at: string;
  expires_at: string | null;
  customer_id: string;
  customer_name: string | null;
  customer_city: string | null;
  requester_name: string | null;
};

/**
 * Managers: every request. Staff: their own. Customer names for staff come
 * only from rows they may already see, else the name from the request list
 * (name and city are what staff saw in search).
 */
export async function listAccessRequests(
  actor: MediaTrustedActor,
  status: 'pending' | 'all',
): Promise<PendingRequest[]> {
  const ids = await withBillingActor(actor, async (client) => {
    const res = await client.query(
      `select id from public.billing_access_requests
        where ($1 = 'all' or status = 'pending')
        order by created_at desc limit 50`,
      [status],
    );
    return res.rows.map((r) => r.id as string);
  });
  if (!ids.length) return [];
  return withBillingService(async (client) => {
    const res = await client.query(
      `select r.id, r.operation, r.note,
              case when r.status = 'approved' and r.expires_at < now() then 'expired' else r.status end as status,
              r.created_at, r.expires_at, r.customer_id,
              c.display_name as customer_name, c.city as customer_city,
              coalesce(nullif(u.display_name, ''), u.email) as requester_name
         from public.billing_access_requests r
         join public.billing_customers c on c.id = r.customer_id
         left join public.media_users u on u.id = r.requester
        where r.id = any($1::uuid[])
        order by r.created_at desc`,
      [ids],
    );
    return res.rows.map((r) => ({
      ...r,
      created_at: new Date(r.created_at).toISOString(),
      expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    })) as PendingRequest[];
  });
}

/** For the email-link confirm page (managers only; the RPC checks). */
export async function accessRequestForToken(
  actor: MediaTrustedActor,
  token: string,
): Promise<PendingRequest | null> {
  const id = await withBillingActor(actor, async (client) => {
    const res = await client.query(
      'select id from public.billing_access_request_by_token($1)',
      [hashAccessToken(token)],
    );
    return (res.rows[0]?.id as string | null) ?? null;
  });
  if (!id) return null;
  const rows = await withBillingService(async (client) => {
    const res = await client.query(
      `select r.id, r.operation, r.note, r.status, r.created_at, r.expires_at, r.customer_id,
              c.display_name as customer_name, c.city as customer_city,
              coalesce(nullif(u.display_name, ''), u.email) as requester_name,
              r.email_token_used_at is not null as link_used,
              r.email_token_expires_at < now() as link_expired
         from public.billing_access_requests r
         join public.billing_customers c on c.id = r.customer_id
         left join public.media_users u on u.id = r.requester
        where r.id = $1`,
      [id],
    );
    return res.rows;
  });
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    status: r.link_used
      ? `link already used (${r.status})`
      : r.link_expired
        ? 'link expired'
        : r.status,
    created_at: new Date(r.created_at).toISOString(),
    expires_at: r.expires_at ? new Date(r.expires_at).toISOString() : null,
  } as PendingRequest;
}
