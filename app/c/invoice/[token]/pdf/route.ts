import {
  isBillingDatabaseConfigured,
  withBillingService,
} from '@/lib/billing/db';
import { renderInvoicePdf } from '@/lib/billing/pdf';
import { getInvoiceBundleByToken } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!isBillingDatabaseConfigured())
    return new Response('Not found', { status: 404 });
  const { token } = await params;
  const bundle = await withBillingService((c) =>
    getInvoiceBundleByToken(c, token),
  );
  if (!bundle) return new Response('Not found', { status: 404 });
  const pdf = await renderInvoicePdf(bundle);
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${bundle.doc.number}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
