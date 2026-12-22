/** Shared limits for the public Contact and Estimate forms. */
export const formDelivery = {
  /** Hidden field people never see. Bots that fill every field trip it. */
  honeypotField: 'website',
  /**
   * Vercel rejects request bodies over 4.5 MB, so photos are shrunk in the
   * browser to fit this total before they are sent.
   */
  maxPhotoBytesTotal: 3.6 * 1024 * 1024,
  maxRequestBytes: 4.4 * 1024 * 1024,
  rateLimit: { windowMs: 10 * 60 * 1000, maxAttempts: 6 },
} as const;

export type FormKind = 'contact' | 'estimate';

export type FormErrorCode =
  | 'invalid'
  | 'photos'
  | 'blocked'
  | 'rate_limited'
  | 'not_configured'
  | 'send_failed';
