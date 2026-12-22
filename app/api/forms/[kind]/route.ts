import { handleFormSubmission } from '@/lib/submissions/handle-form';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
  const { kind } = await params;
  if (kind !== 'contact' && kind !== 'estimate') {
    return new Response(null, { status: 404 });
  }
  return handleFormSubmission(kind, request);
}
