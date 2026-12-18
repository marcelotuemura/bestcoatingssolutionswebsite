import { requireMediaSession } from '@/lib/media-intelligence/auth/guards';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { renderEstimatePdf } from '@/lib/billing/pdf';
import { getEstimateBundle } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await requireMediaSession();
  if (!session.ok) return new Response('Unauthorized', { status: 401 });
  if (!isBillingDatabaseConfigured())
    return new Response('Not configured', { status: 503 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id))
    return new Response('Not found', { status: 404 });
  const bundle = await withBillingActor(session.actor, (c) =>
    getEstimateBundle(c, id),
  );
  if (!bundle) return new Response('Not found', { status: 404 });
  const pdf = await renderEstimatePdf(bundle);
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${bundle.doc.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
