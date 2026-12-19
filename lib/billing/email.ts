import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveEmailMode } from '@/lib/billing/config';

export type OutgoingEmail = {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly attachments?: readonly {
    readonly filename: string;
    readonly content: Buffer;
  }[];
};

export type SendResult =
  | {
      readonly status: 'sent';
      readonly provider: 'resend';
      readonly messageId: string;
    }
  | {
      readonly status: 'test_logged';
      readonly provider: 'test';
      readonly messageId: string;
    }
  | {
      readonly status: 'failed';
      readonly provider: 'resend' | 'test';
      readonly error: string;
    };

/** Where test-mode emails are written so staff and tests can read them. */
export function billingOutboxDir(): string {
  return (
    process.env.BILLING_EMAIL_OUTBOX_DIR?.trim() ||
    path.join(os.tmpdir(), 'bcs-billing-outbox')
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
export { escapeHtml };

export async function sendBillingEmail(
  mail: OutgoingEmail,
): Promise<SendResult> {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.to)) {
    return {
      status: 'failed',
      provider: 'test',
      error: 'Customer has no valid email address.',
    };
  }

  if (resolveEmailMode() === 'test') {
    const id = `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const dir = billingOutboxDir();
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, `${id}.json`),
        JSON.stringify(
          {
            id,
            to: mail.to,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
            attachments: (mail.attachments ?? []).map((a) => ({
              filename: a.filename,
              bytes: a.content.length,
            })),
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    } catch {
      // Read-only file systems (Vercel) — the database log is still written.
    }
    return { status: 'test_logged', provider: 'test', messageId: id };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.BILLING_EMAIL_FROM!.trim(),
        to: [mail.to],
        reply_to: process.env.BILLING_EMAIL_REPLY_TO?.trim() || undefined,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        attachments: (mail.attachments ?? []).map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
        })),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!res.ok || !body.id) {
      return {
        status: 'failed',
        provider: 'resend',
        error: body.message ?? `Resend responded ${res.status}`,
      };
    }
    return { status: 'sent', provider: 'resend', messageId: body.id };
  } catch (error) {
    return {
      status: 'failed',
      provider: 'resend',
      error: error instanceof Error ? error.message : 'Email request failed',
    };
  }
}
