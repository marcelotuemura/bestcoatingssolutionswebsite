import type { NextConfig } from 'next';

/**
 * Next.js configuration.
 *
 * Kept intentionally lean. Security headers, image remote patterns and future
 * integration rewrites (Supabase / Stripe / customer portal) will be layered in
 * as those features land, so each addition is traceable in git history.
 */
const PDFKIT_RUNTIME_FILES =
  './node_modules/.pnpm/pdfkit@*/node_modules/pdfkit/js/{standard-fonts,data}/**';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  // pdfkit (used by @react-pdf/renderer for estimate and invoice PDFs) loads its
  // built-in fonts and ICC profile at runtime through paths the file tracer
  // cannot see, so Vercel functions shipped without them and PDF rendering
  // failed with "Cannot load the standard font Helvetica". Ship them with every
  // route that can render a PDF.
  outputFileTracingIncludes: {
    '/c/**': [PDFKIT_RUNTIME_FILES],
    '/media/billing/**': [PDFKIT_RUNTIME_FILES],
    '/api/stripe/webhook': [PDFKIT_RUNTIME_FILES],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
