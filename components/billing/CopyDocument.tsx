import Link from 'next/link';
import { btnQuiet, input, label } from '@/components/billing/BillingShell';
import { formatUsd } from '@/lib/billing/money';
import type { Estimate, Invoice } from '@/lib/billing/types';

/** On a saved document: start a new one with the same contents. */
export function CopyMenu({
  type,
  id,
}: {
  readonly type: 'estimate' | 'invoice';
  readonly id: string;
}) {
  const item = 'block px-3 py-2 text-sm whitespace-nowrap hover:bg-[#f4f6f8]';
  return (
    <details className="relative" data-testid="copy-menu">
      <summary className={`${btnQuiet} cursor-pointer list-none`}>
        Copy to new…
      </summary>
      <div className="absolute right-0 z-20 mt-1 border border-[#cbd3dc] bg-white shadow-md">
        <Link
          className={item}
          href={`/media/billing/estimates/new?from=${type}:${id}`}
        >
          New estimate
        </Link>
        <Link
          className={item}
          href={`/media/billing/invoices/new?from=${type}:${id}`}
        >
          New invoice
        </Link>
      </div>
    </details>
  );
}

/** On the "new" pages: choose an old document to fill the form from. */
export function CopyFromPicker({
  estimates,
  invoices,
  selected,
  note,
}: {
  readonly estimates: readonly Estimate[];
  readonly invoices: readonly Invoice[];
  readonly selected?: string;
  readonly note?: string;
}) {
  if (estimates.length + invoices.length === 0) return null;
  const line = (d: Estimate | Invoice) =>
    [d.number, d.customer_name, d.title, formatUsd(d.total)]
      .filter(Boolean)
      .join(' · ');
  return (
    <form
      className="mb-4 border border-[#d7dde4] bg-white p-4"
      data-testid="copy-from"
    >
      <label className={label} htmlFor="from">
        Start from an old invoice or estimate (optional)
      </label>
      <div className="flex max-w-2xl gap-2">
        <select
          id="from"
          name="from"
          defaultValue={selected ?? ''}
          required
          className={input}
        >
          <option value="">Choose one…</option>
          <optgroup label="Invoices">
            {invoices.map((i) => (
              <option key={i.id} value={`invoice:${i.id}`}>
                {line(i)}
              </option>
            ))}
          </optgroup>
          <optgroup label="Estimates">
            {estimates.map((e) => (
              <option key={e.id} value={`estimate:${e.id}`}>
                {line(e)}
              </option>
            ))}
          </optgroup>
        </select>
        <button type="submit" className={`${btnQuiet} whitespace-nowrap`}>
          Fill in the form
        </button>
      </div>
      {note ? (
        <p className="mt-2 text-sm" role="status" data-testid="copy-note">
          {note}
        </p>
      ) : null}
    </form>
  );
}
