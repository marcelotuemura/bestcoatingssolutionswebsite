import { decideAccessRequestAction } from '@/app/media/billing/actions';
import {
  BillingShell,
  Panel,
  btn,
  btnQuiet,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import { accessRequestForToken } from '@/lib/billing/access-requests';
import { ACCESS_OPERATION_LABEL } from '@/lib/billing/templates';

export const dynamic = 'force-dynamic';

/*
 * Opened from the Approve / Deny email link. Opening it changes nothing (mail
 * scanners follow links): the signed-in owner or administrator confirms with
 * a button, and the database checks the link is unused and unexpired.
 */
export default async function DecideAccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  const token = sp.t ?? '';
  const wanted = sp.a === 'deny' ? 'deny' : 'approve';
  if (!access.canManage) {
    return (
      <BillingShell active="overview" title="Access request">
        <p className="text-sm" data-testid="decide-forbidden">
          Only the owner or an administrator can decide access requests.
        </p>
      </BillingShell>
    );
  }
  let request = null;
  try {
    request =
      token.length >= 32
        ? await accessRequestForToken(access.actor, token)
        : null;
  } catch {
    request = null;
  }
  if (!request) {
    return (
      <BillingShell active="overview" title="Access request">
        <p className="text-sm" data-testid="decide-invalid">
          This link is not valid. Open Billing to see pending requests.
        </p>
      </BillingShell>
    );
  }
  const decidable = request.status === 'pending';
  return (
    <BillingShell active="overview" title="Access request">
      <div className="max-w-lg">
        <Panel title="Confirm">
          <p className="text-sm" data-testid="decide-summary">
            <strong>{request.requester_name ?? 'A staff member'}</strong> asks
            to {ACCESS_OPERATION_LABEL[request.operation] ?? request.operation}{' '}
            for <strong>{request.customer_name}</strong>
            {request.customer_city ? ` (${request.customer_city})` : ''}.
          </p>
          {request.note ? (
            <p className="mt-1 text-sm text-[#5b6675]">“{request.note}”</p>
          ) : null}
          {decidable ? (
            <form
              action={decideAccessRequestAction}
              className="mt-3 flex gap-2"
            >
              <input type="hidden" name="token" value={token} />
              <button
                type="submit"
                name="decision"
                value={wanted}
                className={btn}
                data-testid="confirm-decision"
              >
                {wanted === 'approve' ? 'Approve this one operation' : 'Deny'}
              </button>
              <button
                type="submit"
                name="decision"
                value={wanted === 'approve' ? 'deny' : 'approve'}
                className={btnQuiet}
              >
                {wanted === 'approve' ? 'Deny instead' : 'Approve instead'}
              </button>
            </form>
          ) : (
            <p className="mt-3 text-sm" data-testid="decide-closed">
              Already decided: {request.status}.
            </p>
          )}
        </Panel>
      </div>
    </BillingShell>
  );
}
