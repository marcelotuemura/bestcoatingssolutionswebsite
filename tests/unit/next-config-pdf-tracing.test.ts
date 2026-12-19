import { describe, expect, it } from 'vitest';
import nextConfig from '@/next.config';

// pdfkit loads its standard fonts at runtime through paths the file tracer
// cannot follow. Without these includes, Vercel functions ship without the
// fonts and every estimate/invoice PDF fails ("Cannot load the standard font").
describe('next.config PDF file tracing', () => {
  const includes = nextConfig.outputFileTracingIncludes ?? {};

  it.each(['/c/**', '/media/billing/**', '/api/stripe/webhook'])(
    'ships pdfkit fonts with %s',
    (route) => {
      const globs = includes[route] ?? [];
      expect(
        globs.some((g) => g.includes('pdfkit') && g.includes('standard-fonts')),
      ).toBe(true);
    },
  );
});
