// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formDelivery, type FormKind } from '@/config/form-delivery';
import { getDictionarySync } from '@/i18n/get-dictionary';
import { resetFormRateLimit } from '@/lib/submissions/form-rate-limit';
import { handleFormSubmission } from '@/lib/submissions/handle-form';

const contact = {
  name: 'Alex <b>Rivera</b>',
  email: 'alex@example.com',
  phone: '305-555-0100',
  inquiryType: 'general',
  message: 'Looking for gelcoat repair advice.',
  preferredContactMethod: 'either',
  consent: true,
};
const estimate = {
  fullName: 'Alex Rivera',
  email: 'alex@example.com',
  phone: '305-555-0100',
  preferredContactMethod: 'phone',
  manufacturer: 'Sea Ray',
  model: 'Sundancer',
  year: 2019,
  lengthFeet: 40,
  currentLocation: 'Fort Lauderdale',
  services: ['gelcoat-repair'],
  damageDescription: 'Starboard gelcoat crack near the swim platform.',
  affectedArea: 'small',
  operability: 'limited',
  insuranceRelated: 'no',
  urgency: 'soon',
  acknowledgeNotQuote: true,
  acknowledgeInspection: true,
  acknowledgeNoAppointment: true,
};
const jpeg = () =>
  new File(
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(1)])],
    'a.jpg',
  );

function post(
  kind: FormKind,
  payload: unknown,
  extra: {
    origin?: string;
    photos?: File[];
    honeypot?: string;
    locale?: string;
  } = {},
) {
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  body.set('locale', extra.locale ?? 'en');
  body.set(formDelivery.honeypotField, extra.honeypot ?? '');
  for (const p of extra.photos ?? []) body.append('photos', p);
  return handleFormSubmission(
    kind,
    new Request('https://www.example.test/api/forms/x', {
      method: 'POST',
      body,
      headers: {
        host: 'www.example.test',
        origin: extra.origin ?? 'https://www.example.test',
      },
    }),
  );
}

const provider = vi.fn();
const sentMail = () =>
  JSON.parse(String(provider.mock.calls[0]![1].body)) as Record<string, never>;

beforeEach(() => {
  resetFormRateLimit();
  provider.mockReset();
  provider.mockImplementation(async () => Response.json({ id: 'mail_1' }));
  vi.stubGlobal('fetch', provider);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubEnv('CONTACT_FROM_EMAIL', 'site@example.test');
  vi.stubEnv('CONTACT_TO_EMAIL', 'office@example.test');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('contact and estimate form delivery', () => {
  it('emails a contact message with replies going to the customer', async () => {
    const res = await post('contact', contact, { locale: 'es' });
    expect(res.status).toBe(200);
    const mail = sentMail();
    expect(mail.to).toEqual(['office@example.test']);
    expect(mail.reply_to).toBe('alex@example.com');
    expect(mail.text).toContain('Looking for gelcoat repair advice.');
    expect(mail.text).toContain('Site language: Spanish');
    expect(mail.html).toContain('&lt;b&gt;Rivera');
    expect(mail.html).not.toContain('<b>Rivera');
  });

  it('attaches estimate photos and includes the boat details', async () => {
    const res = await post('estimate', estimate, { photos: [jpeg(), jpeg()] });
    expect(res.status).toBe(200);
    const mail = sentMail() as unknown as {
      subject: string;
      text: string;
      attachments: { filename: string }[];
    };
    expect(mail.subject).toContain('2019 Sea Ray Sundancer');
    expect(mail.text).toContain('Photos: 2 attached');
    expect(mail.attachments.map((a) => a.filename)).toEqual([
      'photo-1.jpg',
      'photo-2.jpg',
    ]);
  });

  it('never reports success when the email service refuses or fails', async () => {
    provider.mockResolvedValueOnce(
      Response.json({ name: 'validation_error' }, { status: 403 }),
    );
    expect((await post('contact', contact)).status).toBe(502);
    provider.mockRejectedValueOnce(new Error('offline'));
    expect((await post('contact', contact)).status).toBe(502);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toMatch(/alex@example|305-555|Rivera/);
  });

  it('reports a problem when settings are missing, even if test mode is set on Vercel', async () => {
    vi.stubEnv('CONTACT_TO_EMAIL', '');
    vi.stubEnv('FORM_DELIVERY_MODE', 'test');
    expect((await post('contact', contact)).status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
  });

  it('blocks spam, other sites, bad data, fake photos and floods', async () => {
    expect((await post('contact', contact, { honeypot: 'x' })).status).toBe(
      403,
    );
    expect(
      (await post('contact', contact, { origin: 'https://evil.test' })).status,
    ).toBe(403);
    expect((await post('contact', { ...contact, email: 'no' })).status).toBe(
      400,
    );
    const fake = new File(['<script>alert(1)</script>'], 'photo.jpg');
    expect((await post('estimate', estimate, { photos: [fake] })).status).toBe(
      400,
    );
    expect(provider).not.toHaveBeenCalled();

    resetFormRateLimit();
    const codes: number[] = [];
    for (let i = 0; i <= formDelivery.rateLimit.maxAttempts; i += 1) {
      codes.push((await post('contact', contact)).status);
    }
    expect(codes.at(-2)).toBe(200);
    expect(codes.at(-1)).toBe(429);
  });

  it('has no demonstration wording left in either language', () => {
    for (const locale of ['en', 'es'] as const) {
      const text = JSON.stringify(getDictionarySync(locale).conversion);
      expect(text).not.toMatch(/demonstration|modo demostración|prepared in/i);
    }
  });
});
