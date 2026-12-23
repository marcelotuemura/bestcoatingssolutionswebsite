import 'server-only';
import type { PoolClient } from 'pg';
import type { MediaTrustedActor } from '@/lib/media-intelligence/auth/session';
import { billingBaseUrl, resolveStripeMode } from '@/lib/billing/config';
import {
  normalizeRow,
  withBillingActor,
  withBillingService,
} from '@/lib/billing/db';
import { sendBillingEmail, type SendResult } from '@/lib/billing/email';
import { renderEstimatePdf, renderInvoicePdf } from '@/lib/billing/pdf';
import {
  getEstimateBundle,
  getEstimateBundleByToken,
  getInvoiceBundle,
  getInvoiceBundleByToken,
  getPayment,
  getPaymentLink,
  getSettings,
  isEstimateInvoiced,
  getCustomer,
  customerSafeBundle,
} from '@/lib/billing/repo';
import {
  createCheckoutSession,
  createStripeRefund,
} from '@/lib/billing/stripe';
import {
  estimateEmail,
  invoiceEmail,
  receiptEmail,
} from '@/lib/billing/templates';
import { acceptsCard, depositDue } from '@/lib/billing/payment-options';
import type { DepositOption, PaymentLink } from '@/lib/billing/types';

export function estimatePublicPath(token: string) {
  return `/c/estimate/${token}`;
}
export function invoicePublicPath(token: string) {
  return `/c/invoice/${token}`;
}
export function estimatePayPath(token: string) {
  return `/c/pay/estimate/${token}`;
}
export function invoicePayPath(token: string) {
  return `/c/pay/invoice/${token}`;
}
/** The amount is worked out when opened, so an old link cannot pay twice. */
export function invoiceDepositPayPath(token: string) {
  return `${invoicePayPath(token)}?deposit=1`;
}

async function logEmail(
  client: PoolClient,
  docType: 'estimate' | 'invoice' | 'receipt',
  docId: string,
  to: string,
  subject: string,
  result: SendResult,
) {
  await client.query(
    'select public.billing_log_email($1, $2, $3, $4, $5, $6, $7, $8)',
    [
      docType,
      docId,
      to,
      subject,
      result.provider,
      'messageId' in result ? result.messageId : null,
      result.status,
      'error' in result ? result.error : null,
    ],
  );
}

export type ActionResult =
  { ok: true; message: string } | { ok: false; error: string };

/** Owner/admin: mark the estimate sent and email it with accept + deposit links. */
export async function sendEstimate(
  actor: MediaTrustedActor,
  id: string,
): Promise<ActionResult> {
  return withBillingActor(actor, async (client) => {
    await client.query('select public.billing_mark_estimate_sent($1)', [id]);
    const bundle = await getEstimateBundle(client, id);
    if (!bundle) return { ok: false, error: 'Estimate not found.' };
    const base = billingBaseUrl();
    const { doc } = bundle;
    const invoiced = await isEstimateInvoiced(client, id);
    const payable =
      // Before acceptance the email has one button: accept, then choose how to
      // pay the deposit.
      doc.status === 'accepted' &&
      !invoiced &&
      doc.deposit_amount - doc.deposit_paid >= 0.5 &&
      resolveStripeMode() !== 'off';
    const mail = estimateEmail({
      settings: bundle.settings,
      estimate: doc,
      invoiced,
      customer: bundle.customer,
      craft: bundle.craft,
      viewUrl: `${base}${estimatePublicPath(doc.public_token)}`,
      payDepositUrl: payable
        ? `${base}${estimatePayPath(doc.public_token)}`
        : null,
    });
    const pdf = await renderEstimatePdf(customerSafeBundle(bundle));
    const result = await sendBillingEmail({
      to: bundle.customer.email,
      ...mail,
      attachments: [{ filename: `${doc.number}.pdf`, content: pdf }],
    });
    await logEmail(
      client,
      'estimate',
      doc.id,
      bundle.customer.email,
      mail.subject,
      result,
    );
    return emailOutcome(result, `Estimate ${doc.number}`);
  });
}

export async function sendInvoice(
  actor: MediaTrustedActor,
  id: string,
): Promise<ActionResult> {
  return withBillingActor(actor, async (client) => {
    await client.query('select public.billing_mark_invoice_sent($1)', [id]);
    const bundle = await getInvoiceBundle(client, id);
    if (!bundle) return { ok: false, error: 'Invoice not found.' };
    const base = billingBaseUrl();
    const { doc } = bundle;
    const payable =
      acceptsCard(doc) &&
      doc.balance_due >= 0.5 &&
      resolveStripeMode() !== 'off';
    const payPath =
      depositDue(doc) >= 0.5 ? invoiceDepositPayPath : invoicePayPath;
    const mail = invoiceEmail({
      settings: bundle.settings,
      invoice: doc,
      customer: bundle.customer,
      craft: bundle.craft,
      viewUrl: `${base}${invoicePublicPath(doc.public_token)}`,
      payUrl: payable ? `${base}${payPath(doc.public_token)}` : null,
    });
    const pdf = await renderInvoicePdf(customerSafeBundle(bundle));
    const result = await sendBillingEmail({
      to: bundle.customer.email,
      ...mail,
      attachments: [{ filename: `${doc.number}.pdf`, content: pdf }],
    });
    await logEmail(
      client,
      'invoice',
      doc.id,
      bundle.customer.email,
      mail.subject,
      result,
    );
    return emailOutcome(result, `Invoice ${doc.number}`);
  });
}

function emailOutcome(result: SendResult, label: string): ActionResult {
  if (result.status === 'sent')
    return { ok: true, message: `${label} emailed to the customer.` };
  if (result.status === 'test_logged') {
    return {
      ok: true,
      message: `${label} marked sent. Email is in test mode, so nothing was delivered; the message was saved to the log.`,
    };
  }
  return {
    ok: false,
    error: `${label} marked sent, but the email failed: ${result.error}`,
  };
}

// ── Customer-facing (service context) ─────────────────────────────────────

export type CheckoutStart =
  { ok: true; redirectTo: string } | { ok: false; error: string };

async function startCheckoutForLink(
  client: PoolClient,
  link: PaymentLink,
  documentNumber: string,
  description: string,
  customerEmail: string,
  returnPath: string,
): Promise<CheckoutStart> {
  const session = await createCheckoutSession({
    link,
    documentNumber,
    description,
    customerEmail,
    returnPath,
  });
  await client.query(
    'select public.billing_attach_checkout_session($1, $2, $3, $4)',
    [link.id, session.sessionId, session.url, session.expiresAt.toISOString()],
  );
  return { ok: true, redirectTo: session.redirectTo };
}

export async function startPublicCheckout(
  type: 'estimate' | 'invoice',
  token: string,
  partialAmount: number | 'deposit' | null,
): Promise<CheckoutStart> {
  if (resolveStripeMode() === 'off') {
    return {
      ok: false,
      error:
        'Card payments are not available right now. Please use the payment instructions on the document.',
    };
  }
  try {
    return await withBillingService(async (client) => {
      if (type === 'estimate') {
        const bundle = await getEstimateBundleByToken(client, token);
        if (!bundle) return { ok: false, error: 'This link is not valid.' };
        const res = await client.query(
          `select * from public.billing_prepare_payment_link('estimate', $1, 'deposit', null)`,
          [bundle.doc.id],
        );
        const link = normalizeRow<PaymentLink>(res.rows[0]);
        return startCheckoutForLink(
          client,
          link,
          bundle.doc.number,
          bundle.doc.title,
          bundle.customer.email,
          estimatePublicPath(token),
        );
      }
      const bundle = await getInvoiceBundleByToken(client, token);
      if (!bundle) return { ok: false, error: 'This link is not valid.' };
      const amount =
        partialAmount === 'deposit' ? depositDue(bundle.doc) : partialAmount;
      if (partialAmount === 'deposit' && !amount) {
        return {
          ok: false,
          error: 'The deposit on this invoice has already been received.',
        };
      }
      const res = await client.query(
        `select * from public.billing_prepare_payment_link('invoice', $1, $2, $3)`,
        [bundle.doc.id, amount ? 'partial' : 'balance', amount],
      );
      const link = normalizeRow<PaymentLink>(res.rows[0]);
      return startCheckoutForLink(
        client,
        link,
        bundle.doc.number,
        bundle.doc.title,
        bundle.customer.email,
        invoicePublicPath(token),
      );
    });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    if (e.code === '22023' || e.code === 'P0002') {
      return {
        ok: false,
        error: e.message ?? 'This document cannot be paid online.',
      };
    }
    return {
      ok: false,
      error:
        'We could not start the card payment. Please try again or call us.',
    };
  }
}

/** Staff see this choice; a failure here must not undo the acceptance. */
async function noteDepositMethod(token: string, method: DepositOption) {
  try {
    await withBillingService((client) =>
      client.query('select public.billing_note_deposit_method($1, $2)', [
        token,
        method,
      ]),
    );
  } catch (error) {
    console.error('billing: deposit method not saved', {
      code: (error as { code?: string }).code,
    });
  }
}

/** Customer clicks Accept and types their name. */
export async function acceptEstimatePublic(
  token: string,
  name: string,
  ip: string,
  method: DepositOption | null,
): Promise<ActionResult> {
  try {
    await withBillingService((client) =>
      client.query('select public.billing_accept_estimate_public($1, $2, $3)', [
        token,
        name,
        ip,
      ]),
    );
    if (method) await noteDepositMethod(token, method);
    return {
      ok: true,
      message:
        'Thank you. The estimate is accepted and we will be in touch to schedule the work.',
    };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    if (e.code === '22023' || e.code === 'P0002')
      return { ok: false, error: e.message ?? 'Could not accept.' };
    return {
      ok: false,
      error: 'Something went wrong. Please call us to accept.',
    };
  }
}

// ── Stripe webhook outcomes (service context) ─────────────────────────────

export async function recordCheckoutCompleted(input: {
  eventId: string;
  sessionId: string;
  paymentIntentId: string;
  amountTotalCents: number;
  customerName: string;
}): Promise<string> {
  const outcome = await withBillingService(async (client) => {
    const res = await client.query<{ outcome: string }>(
      'select public.billing_record_stripe_checkout($1, $2, $3, $4, $5) as outcome',
      [
        input.eventId,
        input.sessionId,
        input.paymentIntentId,
        input.amountTotalCents,
        input.customerName,
      ],
    );
    return res.rows[0]!.outcome;
  });
  if (outcome === 'recorded') {
    await sendReceipt(input.sessionId).catch(() => undefined);
  }
  return outcome;
}

async function sendReceipt(sessionId: string): Promise<void> {
  await withBillingService(async (client) => {
    const res = await client.query(
      'select * from public.billing_payment_links where stripe_checkout_session_id = $1',
      [sessionId],
    );
    if (!res.rows[0]) return;
    const link = normalizeRow<PaymentLink>(res.rows[0]);
    const settings = await getSettings(client);
    const base = billingBaseUrl();
    if (link.document_type === 'estimate') {
      const bundle = await getEstimateBundle(client, link.document_id);
      if (!bundle) return;
      const mail = receiptEmail({
        settings,
        customer: bundle.customer,
        documentLabel: `deposit on estimate ${bundle.doc.number}`,
        amount: link.amount,
        surcharge: link.surcharge_amount,
        surchargePercent: link.surcharge_percent,
        paidAt: new Date().toISOString(),
        reference: sessionId.slice(-12),
        balanceAfter: null,
        viewUrl: `${base}${estimatePublicPath(bundle.doc.public_token)}`,
      });
      const result = await sendBillingEmail({
        to: bundle.customer.email,
        ...mail,
      });
      await logEmail(
        client,
        'receipt',
        bundle.doc.id,
        bundle.customer.email,
        mail.subject,
        result,
      );
    } else {
      const bundle = await getInvoiceBundle(client, link.document_id);
      if (!bundle) return;
      const mail = receiptEmail({
        settings,
        customer: bundle.customer,
        documentLabel: `invoice ${bundle.doc.number}`,
        amount: link.amount,
        surcharge: link.surcharge_amount,
        surchargePercent: link.surcharge_percent,
        paidAt: new Date().toISOString(),
        reference: sessionId.slice(-12),
        balanceAfter: bundle.doc.balance_due,
        viewUrl: `${base}${invoicePublicPath(bundle.doc.public_token)}`,
      });
      const result = await sendBillingEmail({
        to: bundle.customer.email,
        ...mail,
      });
      await logEmail(
        client,
        'receipt',
        bundle.doc.id,
        bundle.customer.email,
        mail.subject,
        result,
      );
    }
  });
}

export async function recordChargeRefunded(input: {
  eventId: string;
  paymentIntentId: string;
  amountRefundedCents: number;
  refundIds: string[];
}): Promise<string> {
  return withBillingService(async (client) => {
    const res = await client.query<{ outcome: string }>(
      'select public.billing_record_stripe_refund($1, $2, $3, $4) as outcome',
      [
        input.eventId,
        input.paymentIntentId,
        input.amountRefundedCents,
        input.refundIds,
      ],
    );
    return res.rows[0]!.outcome;
  });
}

/** Local fake checkout (tests only): behaves like the Stripe webhook. */
export async function completeFakeCheckout(
  linkId: string,
): Promise<{ returnPath: string } | null> {
  if (resolveStripeMode() !== 'fake') return null;
  const found = await withBillingService(async (client) => {
    const link = await getPaymentLink(client, linkId);
    if (!link?.stripe_checkout_session_id) return null;
    const token = await client.query<{ public_token: string }>(
      link.document_type === 'estimate'
        ? 'select public_token from public.billing_estimates where id = $1'
        : 'select public_token from public.billing_invoices where id = $1',
      [link.document_id],
    );
    const customer = await client.query<{ display_name: string }>(
      link.document_type === 'estimate'
        ? 'select c.display_name from public.billing_estimates e join public.billing_customers c on c.id = e.customer_id where e.id = $1'
        : 'select c.display_name from public.billing_invoices i join public.billing_customers c on c.id = i.customer_id where i.id = $1',
      [link.document_id],
    );
    return {
      link,
      token: token.rows[0]!.public_token,
      name: customer.rows[0]?.display_name ?? 'Customer',
    };
  });
  if (!found) return null;
  await recordCheckoutCompleted({
    eventId: `evt_fake_${linkId}`,
    sessionId: found.link.stripe_checkout_session_id!,
    paymentIntentId: `pi_fake_${linkId.replace(/-/g, '')}`,
    amountTotalCents: Math.round(found.link.total_charged * 100),
    customerName: found.name,
  });
  return {
    returnPath:
      found.link.document_type === 'estimate'
        ? estimatePublicPath(found.token)
        : invoicePublicPath(found.token),
  };
}

export async function getFakeCheckoutLink(linkId: string) {
  if (resolveStripeMode() !== 'fake') return null;
  return withBillingService((client) => getPaymentLink(client, linkId));
}

// ── Staff: refunds ────────────────────────────────────────────────────────

export async function refundPayment(
  actor: MediaTrustedActor,
  paymentId: string,
  amount: number,
  reason: string,
): Promise<ActionResult> {
  return withBillingActor(actor, async (client) => {
    const pay = await getPayment(client, paymentId);
    if (!pay) return { ok: false, error: 'Payment not found.' };
    if (pay.method !== 'stripe') {
      await client.query('select public.billing_record_refund($1)', [
        JSON.stringify({ payment_id: paymentId, amount, reason }),
      ]);
      return { ok: true, message: 'Refund recorded.' };
    }
    // Check permission and amount in the database first (no Stripe call yet).
    await client.query('savepoint refund_check');
    await client.query('select public.billing_record_refund($1)', [
      JSON.stringify({
        payment_id: paymentId,
        amount,
        reason,
        stripe_refund_id: 're_pending_check',
      }),
    ]);
    await client.query('rollback to savepoint refund_check');

    const mode = resolveStripeMode();
    if (mode === 'fake') {
      const refundId = `re_fake_${Date.now()}`;
      await client.query('select public.billing_record_refund($1)', [
        JSON.stringify({
          payment_id: paymentId,
          amount,
          reason,
          stripe_refund_id: refundId,
        }),
      ]);
      // Simulate the charge.refunded webhook in the same transaction.
      await client.query(
        `select set_config('request.jwt.claim.role', 'service_role', true)`,
      );
      await client.query(
        `select set_config('request.jwt.claim.sub', '', true)`,
      );
      await client.query('reset role');
      await client.query(
        'select public.billing_record_stripe_refund($1, $2, $3, $4)',
        [
          `evt_fake_refund_${refundId}`,
          pay.stripe_payment_intent_id,
          Math.round((pay.refunded_amount + amount) * 100),
          [refundId],
        ],
      );
      return { ok: true, message: 'Test refund completed.' };
    }
    if (mode === 'off')
      return { ok: false, error: 'Stripe is not configured.' };
    const { refundId } = await createStripeRefund(
      pay.stripe_payment_intent_id!,
      amount,
      paymentId,
    );
    await client.query('select public.billing_record_refund($1)', [
      JSON.stringify({
        payment_id: paymentId,
        amount,
        reason,
        stripe_refund_id: refundId,
      }),
    ]);
    return {
      ok: true,
      message:
        'Refund sent to Stripe. The balance updates when Stripe confirms it (usually seconds).',
    };
  });
}

export { getCustomer };
