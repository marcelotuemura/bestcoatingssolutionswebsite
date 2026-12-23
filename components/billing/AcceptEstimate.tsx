'use client';

import { useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { formatUsd } from '@/lib/billing/money';
import type { DepositOption } from '@/lib/billing/types';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="bg-[#0a1a2f] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163254] disabled:opacity-50"
      data-testid="confirm-accept"
    >
      {pending ? 'One moment…' : 'Accept and continue'}
    </button>
  );
}

/** Customer side: one Accept button, then a pop-up with name and payment. */
export function AcceptEstimate({
  action,
  token,
  number,
  total,
  deposit,
  options,
}: {
  readonly action: (form: FormData) => Promise<void>;
  readonly token: string;
  readonly number: string;
  readonly total: number;
  /** Deposit still due; 0 when none is asked for. */
  readonly deposit: number;
  readonly options: readonly {
    readonly value: DepositOption;
    readonly label: string;
    readonly hint: string;
  }[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="bg-[#0a1a2f] px-6 py-3 text-base font-semibold text-white hover:bg-[#163254]"
        data-testid="accept-estimate"
      >
        Accept estimate
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="accept-title"
        className="m-auto max-h-[92vh] w-[min(30rem,calc(100vw-2rem))] overflow-auto border border-[#d7dde4] bg-white p-5 text-[#0a1a2f] backdrop:bg-[#0a1a2f]/60"
      >
        <form action={action} className="space-y-4">
          <input type="hidden" name="token" value={token} />
          <div>
            <h2 id="accept-title" className="text-lg font-semibold">
              Accept estimate {number}
            </h2>
            <p className="text-sm">
              Total {formatUsd(total)}
              {deposit > 0 ? (
                <>
                  {' '}
                  · Deposit to book the work{' '}
                  <strong data-testid="accept-deposit">
                    {formatUsd(deposit)}
                  </strong>
                </>
              ) : null}
            </p>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="name">
              Your full name
            </label>
            <input
              id="name"
              name="name"
              required
              minLength={2}
              autoComplete="name"
              className="w-full border border-[#cbd3dc] px-3 py-2 text-base"
            />
          </div>
          {deposit > 0 ? (
            <fieldset>
              <legend className="mb-1 text-sm font-medium">
                How will you pay the deposit?
              </legend>
              <div className="space-y-2">
                {options.map((o) => (
                  <label
                    key={o.value}
                    className="flex cursor-pointer items-start gap-3 border border-[#cbd3dc] px-3 py-2.5 has-checked:border-[#0066cc] has-checked:bg-[#f0f6fc]"
                  >
                    <input
                      type="radio"
                      name="method"
                      value={o.value}
                      required
                      className="mt-1"
                    />
                    <span>
                      <span className="block text-sm font-semibold">
                        {o.label}
                      </span>
                      <span className="block text-xs text-[#5b6675]">
                        {o.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="agree" required className="mt-1" />
            <span>
              I accept estimate {number} for {formatUsd(total)} and its terms.
            </span>
          </label>
          <div className="flex items-center gap-4">
            <SubmitButton />
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="text-sm text-[#5b6675] underline"
            >
              Not now
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
