import { Panel } from '@/components/billing/BillingShell';
import { formatUsd } from '@/lib/billing/money';
import type { Margin } from '@/lib/billing/repo';

/** Owner/administrator only: supplies cost vs. sell. Never shown to staff. */
export function MarginPanel({ margin }: { readonly margin: Margin }) {
  const pct =
    margin.supplies_sell > 0
      ? Math.round((margin.margin / margin.supplies_sell) * 1000) / 10
      : 0;
  return (
    <Panel title="Margin (owner / administrator)">
      <dl className="space-y-1 text-sm" data-testid="margin-panel">
        <div className="flex justify-between">
          <dt>Supplies cost</dt>
          <dd>{formatUsd(margin.supplies_cost)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Supplies sell</dt>
          <dd>{formatUsd(margin.supplies_sell)}</dd>
        </div>
        <div className="flex justify-between font-semibold">
          <dt>Supplies margin</dt>
          <dd data-testid="margin-amount">
            {formatUsd(margin.margin)} ({pct}%)
          </dd>
        </div>
        <div className="flex justify-between text-[#5b6675]">
          <dt>Labor</dt>
          <dd>{formatUsd(margin.labor_total)}</dd>
        </div>
      </dl>
    </Panel>
  );
}
