import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FormEmail } from '@/lib/submissions/form-email';

export interface FormAttachment {
  readonly filename: string;
  readonly content: Buffer;
}

export type FormSendResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'not_configured' | 'send_failed';
    };

/**
 * Test mode writes a file instead of sending. It never applies on Vercel, so a
 * stray setting there cannot make the site report success without sending.
 */
function isTestMode(): boolean {
  if (process.env.VERCEL_ENV) return false;
  return (
    process.env.FORM_DELIVERY_MODE?.trim() === 'test' ||
    process.env.NODE_ENV === 'development'
  );
}

export function formOutboxDir(): string {
  return (
    process.env.FORM_DELIVERY_OUTBOX_DIR?.trim() ||
    path.join(os.tmpdir(), 'bcs-form-outbox')
  );
}

export async function sendFormEmail(
  mail: FormEmail,
  attachments: readonly FormAttachment[],
): Promise<FormSendResult> {
  if (isTestMode()) {
    const dir = formOutboxDir();
    await mkdir(dir, { recursive: true });
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFile(
      path.join(dir, `${id}.json`),
      JSON.stringify({
        ...mail,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          bytes: a.content.length,
        })),
      }),
    );
    return { ok: true };
  }

  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.CONTACT_FROM_EMAIL?.trim();
  const to = process.env.CONTACT_TO_EMAIL?.trim();
  if (!key || !from || !to) {
    console.error('[forms] email settings missing', {
      RESEND_API_KEY: Boolean(key),
      CONTACT_FROM_EMAIL: Boolean(from),
      CONTACT_TO_EMAIL: Boolean(to),
    });
    return { ok: false, code: 'not_configured' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: mail.replyTo,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
        })),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
    };
    if (res.ok && body.id) return { ok: true };
    // Provider error name only: never log customer details.
    console.error('[forms] email rejected', {
      status: res.status,
      name: body.name,
    });
  } catch (error) {
    console.error('[forms] email request failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
  }
  return { ok: false, code: 'send_failed' };
}
