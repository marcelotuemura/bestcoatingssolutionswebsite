'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import {
  createCustomerInlineAction,
  customerForEditorAction,
  requestCustomerAccessAction,
  searchCustomersAction,
  type CustomerSearchRow,
  type EditorCustomer,
} from '@/app/media/billing/actions';
import type { Customer } from '@/lib/billing/types';

const inputCls =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-[#5b6675]';

function addressLines(c: Customer): string[] {
  return [
    c.address_line1,
    c.address_line2,
    [c.city, c.state, c.postal_code].filter(Boolean).join(', '),
  ].filter(Boolean);
}

/**
 * Find a saved customer by name, phone, email or company, or add a new one.
 * Customers the database does not let this person use show name and city
 * only, with a "Request access" button (one approved operation each).
 */
export function CustomerPicker({
  kind,
  selected,
  onSelect,
}: {
  readonly kind: 'estimate' | 'invoice';
  readonly selected: Customer | null;
  readonly onSelect: (picked: EditorCustomer | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<CustomerSearchRow[]>([]);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [requestFor, setRequestFor] = useState<CustomerSearchRow | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setRows([]);
      return;
    }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const found = await searchCustomersAction(q);
      if (mine === seq.current) {
        setRows(found);
        setOpen(true);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  function pick(id: string) {
    setError(null);
    startTransition(async () => {
      const details = await customerForEditorAction(id);
      if (!details) {
        setError('That customer is not available to you.');
        return;
      }
      onSelect(details);
      setOpen(false);
      setQuery('');
    });
  }

  function saveNew() {
    setError(null);
    if (!draft.display_name?.trim()) {
      setError('Name is required.');
      return;
    }
    startTransition(async () => {
      const res = await createCustomerInlineAction(draft);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setAdding(false);
      setDraft({});
      if (res.id) pick(res.id);
    });
  }

  function sendRequest() {
    if (!requestFor) return;
    setError(null);
    startTransition(async () => {
      const res = await requestCustomerAccessAction({
        customerId: requestFor.id,
        operation: kind === 'estimate' ? 'create_estimate' : 'create_invoice',
        note,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'Request sent.');
      setRequestFor(null);
      setNote('');
    });
  }

  if (selected) {
    return (
      <div data-testid="customer-card">
        <span className={labelCls}>Customer</span>
        <div className="flex items-start justify-between gap-3 border border-[#d7dde4] bg-[#fafbfc] px-3 py-2 text-sm">
          <div>
            <p className="font-semibold" data-testid="customer-card-name">
              {selected.display_name}
            </p>
            {selected.company_name ? <p>{selected.company_name}</p> : null}
            <p className="text-[#5b6675]">
              {[selected.email, selected.phone].filter(Boolean).join(' · ')}
            </p>
            {addressLines(selected).map((l) => (
              <p key={l} className="text-[#5b6675]">
                {l}
              </p>
            ))}
          </div>
          <button
            type="button"
            className="text-xs text-[#0066cc] underline"
            onClick={() => onSelect(null)}
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <label className={labelCls} htmlFor="customer-search">
        Customer — search by name, phone, email or company
      </label>
      <input
        id="customer-search"
        className={inputCls}
        value={query}
        autoComplete="off"
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => rows.length && setOpen(true)}
        placeholder="Start typing…"
        data-testid="customer-search"
      />
      {open && query.trim().length >= 2 ? (
        <ul
          className="absolute z-20 mt-1 max-h-72 w-full overflow-auto border border-[#cbd3dc] bg-white text-sm shadow-sm"
          data-testid="customer-results"
        >
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex items-center justify-between gap-2 border-b border-[#eef1f4] px-3 py-2"
            >
              {r.accessible ? (
                <button
                  type="button"
                  className="flex-1 text-left"
                  onClick={() => pick(r.id)}
                  disabled={pending}
                >
                  <span className="font-medium">{r.display_name}</span>
                  <span className="ml-2 text-xs text-[#5b6675]">
                    {[r.company_name, r.phone, r.email, r.city]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              ) : (
                <>
                  <span className="flex-1">
                    <span className="font-medium">{r.display_name}</span>
                    {r.city ? (
                      <span className="ml-2 text-xs text-[#5b6675]">
                        {r.city}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className="border border-[#0a1a2f] px-2 py-0.5 text-xs"
                    onClick={() => {
                      setRequestFor(r);
                      setOpen(false);
                    }}
                  >
                    Request access
                  </button>
                </>
              )}
            </li>
          ))}
          <li className="px-3 py-2">
            <button
              type="button"
              className="text-[#0066cc] underline"
              onClick={() => {
                setAdding(true);
                setOpen(false);
                setDraft({ display_name: query.trim() });
              }}
            >
              + New customer “{query.trim()}”
            </button>
          </li>
        </ul>
      ) : null}

      {requestFor ? (
        <div
          className="mt-2 border border-[#c48a1c] bg-[#fffaf0] p-3 text-sm"
          data-testid="access-request-form"
        >
          <p>
            <strong>{requestFor.display_name}</strong> was added by someone
            else. Ask the owner or an administrator for access to create one{' '}
            {kind}.
          </p>
          <label className={`${labelCls} mt-2`} htmlFor="access-note">
            Note (optional)
          </label>
          <input
            id="access-note"
            className={inputCls}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Customer called about bottom paint"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="bg-[#0a1a2f] px-3 py-1.5 text-white"
              onClick={sendRequest}
              disabled={pending}
              data-testid="send-access-request"
            >
              Send request
            </button>
            <button
              type="button"
              className="px-3 py-1.5"
              onClick={() => setRequestFor(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {adding ? (
        <div
          className="mt-2 grid gap-2 border border-[#d7dde4] bg-[#fafbfc] p-3 md:grid-cols-2"
          data-testid="new-customer-form"
        >
          {(
            [
              ['display_name', 'Name'],
              ['company_name', 'Company'],
              ['email', 'Email'],
              ['phone', 'Phone'],
              ['address_line1', 'Address'],
              ['city', 'City'],
              ['state', 'State'],
              ['postal_code', 'ZIP'],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className={labelCls} htmlFor={`new-${key}`}>
                {label}
              </label>
              <input
                id={`new-${key}`}
                className={inputCls}
                value={draft[key] ?? ''}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, [key]: e.target.value }))
                }
              />
            </div>
          ))}
          <div className="flex gap-2 md:col-span-2">
            <button
              type="button"
              className="bg-[#0a1a2f] px-3 py-1.5 text-sm text-white"
              onClick={saveNew}
              disabled={pending}
            >
              Save customer
            </button>
            <button
              type="button"
              className="px-3 py-1.5 text-sm"
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {message ? (
        <p
          className="mt-2 text-sm text-[#1f6f3f]"
          role="status"
          data-testid="access-request-sent"
        >
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-[#a12a2a]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
