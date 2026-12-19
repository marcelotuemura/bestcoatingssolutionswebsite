'use client';

import { useState } from 'react';

/** Staff builds a card link for part of the balance (validated again on click). */
export function PartialLinkBuilder({
  baseLink,
  max,
}: {
  readonly baseLink: string;
  readonly max: number;
}) {
  const [amount, setAmount] = useState('');
  const n = Number(amount);
  const valid = n >= 0.5 && n <= max;
  return (
    <div className="mt-3 border-t border-[#eef1f4] pt-3">
      <label
        className="mb-1 block text-xs text-[#5b6675]"
        htmlFor="partial-amount"
      >
        Link for part of the balance
      </label>
      <input
        id="partial-amount"
        inputMode="decimal"
        placeholder="Amount"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        className="w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm focus:border-[#0066cc] focus:outline-none"
      />
      {amount && !valid ? (
        <p className="mt-1 text-xs text-[#a12a2a]">
          Between $0.50 and the balance due.
        </p>
      ) : null}
      {valid ? (
        <input
          readOnly
          aria-label="Partial payment link"
          value={`${baseLink}?amount=${n.toFixed(2)}`}
          className="mt-2 w-full border border-[#cbd3dc] bg-[#fafbfc] px-2 py-1.5 text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}
