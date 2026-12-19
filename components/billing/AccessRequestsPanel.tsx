import { decideAccessRequestAction } from '@/app/media/billing/actions';
import { Panel, btn, btnQuiet } from '@/components/billing/BillingShell';
import type { PendingRequest } from '@/lib/billing/access-requests';
import { ACCESS_OPERATION_LABEL } from '@/lib/billing/templates';

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
  });
}

/** Owner/administrators: decide. Invoice staff: see their own requests. */
export function AccessRequestsPanel({
  requests,
  canDecide,
}: {
  readonly requests: readonly PendingRequest[];
  readonly canDecide: boolean;
}) {
  if (!canDecide && requests.length === 0) return null;
  return (
    <Panel title={canDecide ? 'Pending requests' : 'My access requests'}>
      {requests.length === 0 ? (
        <p className="text-sm text-[#5b6675]" data-testid="no-requests">
          No requests waiting.
        </p>
      ) : (
        <ul className="divide-y divide-[#eef1f4]" data-testid="access-requests">
          {requests.map((r) => (
            <li
              key={r.id}
              className="py-2 text-sm"
              data-testid="access-request"
            >
              <p>
                {canDecide ? (
                  <>
                    <strong>{r.requester_name ?? 'Staff'}</strong> wants to{' '}
                  </>
                ) : (
                  'To '
                )}
                {ACCESS_OPERATION_LABEL[r.operation] ?? r.operation} for{' '}
                <strong>{r.customer_name}</strong>
                {r.customer_city ? ` (${r.customer_city})` : ''}
              </p>
              {r.note ? <p className="text-[#5b6675]">“{r.note}”</p> : null}
              <p className="text-xs text-[#5b6675]">
                {when(r.created_at)}
                {canDecide ? null : (
                  <>
                    {' · '}
                    <span data-testid="request-status">{r.status}</span>
                    {r.status === 'approved' && r.expires_at
                      ? ` until ${when(r.expires_at)}`
                      : ''}
                  </>
                )}
              </p>
              {canDecide && r.status === 'pending' ? (
                <form
                  action={decideAccessRequestAction}
                  className="mt-1 flex gap-2"
                >
                  <input type="hidden" name="id" value={r.id} />
                  <button
                    type="submit"
                    name="decision"
                    value="approve"
                    className={btn}
                    data-testid="approve-request"
                  >
                    Approve
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="deny"
                    className={btnQuiet}
                    data-testid="deny-request"
                  >
                    Deny
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
