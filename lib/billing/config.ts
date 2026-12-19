import { siteConfig } from '@/config/site';

/** Absolute origin used in customer emails and Stripe return URLs. */
export function billingBaseUrl(): string {
  const raw =
    process.env.BILLING_PUBLIC_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    siteConfig.url;
  return raw.replace(/\/+$/, '');
}

export type StripeMode = 'off' | 'test' | 'live' | 'fake';

/**
 * Stripe stays in test mode unless the owner explicitly turns on live keys
 * (BILLING_STRIPE_ALLOW_LIVE=true). "fake" is a local-only stand-in used by
 * automated tests when no Stripe test keys are present; it never runs on Vercel.
 */
export function resolveStripeMode(): StripeMode {
  if (
    process.env.BILLING_STRIPE_MODE?.trim() === 'fake' &&
    !process.env.VERCEL_ENV
  ) {
    return 'fake';
  }
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  if (
    (key.startsWith('sk_live_') || key.startsWith('rk_live_')) &&
    process.env.BILLING_STRIPE_ALLOW_LIVE?.trim() === 'true'
  ) {
    return 'live';
  }
  return 'off';
}

export type EmailMode = 'test' | 'live';

/**
 * Real email only when explicitly switched on with a Resend key and a sender.
 * Otherwise messages are logged (and written to the local outbox) only.
 */
export function resolveEmailMode(): EmailMode {
  const live =
    process.env.BILLING_EMAIL_MODE?.trim() === 'live' &&
    Boolean(process.env.RESEND_API_KEY?.trim()) &&
    Boolean(process.env.BILLING_EMAIL_FROM?.trim());
  return live ? 'live' : 'test';
}
