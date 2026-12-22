import 'server-only';
import { estimateUploadPolicy } from '@/config/estimate-upload';
import {
  formDelivery,
  type FormErrorCode,
  type FormKind,
} from '@/config/form-delivery';
import { getDictionarySync } from '@/i18n/get-dictionary';
import { createContactSchema } from '@/lib/forms/contact-schema';
import { createFullEstimateSchema } from '@/lib/forms/estimate-schema';
import { contactEmail, estimateEmail } from '@/lib/submissions/form-email';
import { allowFormAttempt } from '@/lib/submissions/form-rate-limit';
import {
  sendFormEmail,
  type FormAttachment,
} from '@/lib/submissions/send-form-email';

const statusFor: Record<FormErrorCode, number> = {
  invalid: 400,
  photos: 400,
  blocked: 403,
  rate_limited: 429,
  not_configured: 503,
  send_failed: 502,
};

const fail = (code: FormErrorCode) =>
  Response.json({ ok: false, code }, { status: statusFor[code] });

/** Checks the file's own bytes, not the name or type the browser claims. */
export function photoExtension(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.subarray(0, 4).toString('latin1') === '\x89PNG') return 'png';
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'webp';
  }
  if (
    bytes.subarray(4, 8).toString('latin1') === 'ftyp' &&
    /^(hei[cfmsx]|hev[cx]|mif1|msf1)$/.test(
      bytes.subarray(8, 12).toString('latin1'),
    )
  ) {
    return 'heic';
  }
  return null;
}

async function readPhotos(form: FormData): Promise<FormAttachment[] | null> {
  const files = form.getAll('photos');
  if (files.length > estimateUploadPolicy.maxFiles) return null;
  const photos: FormAttachment[] = [];
  let total = 0;
  for (const file of files) {
    if (typeof file === 'string') return null;
    const content = Buffer.from(await file.arrayBuffer());
    total += content.length;
    const extension = photoExtension(content);
    if (!extension || total > formDelivery.maxPhotoBytesTotal) return null;
    photos.push({
      filename: `photo-${photos.length + 1}.${extension}`,
      content,
    });
  }
  return photos;
}

function isSameSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function handleFormSubmission(
  kind: FormKind,
  request: Request,
): Promise<Response> {
  if (!isSameSite(request)) return fail('blocked');
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > formDelivery.maxRequestBytes) return fail('photos');

  const address =
    request.headers.get('x-real-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  if (!allowFormAttempt(address)) return fail('rate_limited');

  let form: FormData;
  let payload: unknown;
  try {
    form = await request.formData();
    payload = JSON.parse(String(form.get('payload')));
  } catch {
    return fail('invalid');
  }

  // Report it rather than faking success: if autofill ever fills this field for
  // a real person, they still learn the message was not sent.
  if (form.get(formDelivery.honeypotField)) return fail('blocked');

  const locale = form.get('locale') === 'es' ? 'es' : 'en';
  const messages = getDictionarySync('en').conversion.validation;

  if (kind === 'contact') {
    const parsed = createContactSchema(messages).safeParse(payload);
    if (!parsed.success) return fail('invalid');
    const sent = await sendFormEmail(contactEmail(parsed.data, locale), []);
    return sent.ok ? Response.json({ ok: true }) : fail(sent.code);
  }

  const parsed = createFullEstimateSchema(messages).safeParse(payload);
  if (!parsed.success) return fail('invalid');
  const photos = await readPhotos(form);
  if (!photos) return fail('photos');
  const sent = await sendFormEmail(
    estimateEmail(parsed.data, locale, photos.length),
    photos,
  );
  return sent.ok ? Response.json({ ok: true }) : fail(sent.code);
}
