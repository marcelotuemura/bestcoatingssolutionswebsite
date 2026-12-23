/* eslint-disable @next/next/no-img-element -- static brand logo, printable */
import { formatUsd } from '@/lib/billing/money';
import { depositDue, howToPay } from '@/lib/billing/payment-options';
import type { DocumentBundle, Estimate, Invoice } from '@/lib/billing/types';

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

type Props =
  | { kind: 'estimate'; bundle: DocumentBundle<Estimate> }
  | { kind: 'invoice'; bundle: DocumentBundle<Invoice> };

/**
 * The printable document as HTML. Same layout as the PDF: brand header,
 * bill-to and vessel boxes, line items, totals, how-to-pay.
 */
export function PaperView(props: Props) {
  const { bundle } = props;
  const { doc, customer, craft, items, settings, payments } = bundle;
  const est = props.kind === 'estimate' ? (doc as Estimate) : null;
  const inv = props.kind === 'invoice' ? (doc as Invoice) : null;
  const deposit = inv ? depositDue(inv) : 0;
  const payLines = inv ? howToPay(settings, inv) : null;
  const paid = payments.reduce(
    (s, p) =>
      s +
      (p.refunded_amount >= p.amount + p.surcharge_amount
        ? 0
        : p.amount * (1 - p.refunded_amount / (p.amount + p.surcharge_amount))),
    0,
  );
  const cityLine = [customer.city, customer.state, customer.postal_code]
    .filter(Boolean)
    .join(', ');

  return (
    <article
      className="paper mx-auto max-w-[820px] border border-[#d7dde4] bg-white p-6 text-[13px] text-[#0a1a2f] sm:p-9 print:max-w-none print:border-0 print:p-0"
      data-testid="paper"
    >
      {/* Black band: the official logo is drawn for a black background.
          print-color-adjust keeps the band when the page is printed. */}
      <header className="-mx-6 -mt-6 flex flex-wrap items-center justify-between gap-4 bg-black px-6 py-4 text-white [print-color-adjust:exact] sm:-mx-9 sm:-mt-9 sm:flex-nowrap sm:px-9 print:mx-0 print:mt-0">
        <img
          src="/brand/bcs-logo-document.jpg"
          alt={settings.company_name}
          width={212}
          height={82}
          className="h-auto w-[180px] sm:w-[212px]"
        />
        <div className="w-full shrink-0 text-right sm:w-auto">
          <p className="text-[26px] leading-none font-bold tracking-[0.12em]">
            {props.kind === 'estimate' ? 'ESTIMATE' : 'INVOICE'}
          </p>
          <p
            className="mt-1 font-semibold text-[#6db6ff]"
            data-testid="doc-number"
          >
            {doc.number}
          </p>
          <table className="mt-2 ml-auto text-xs">
            <tbody>
              <tr>
                <td className="pr-3 text-[#c3ccd6]">Date</td>
                <td className="text-right font-semibold">
                  {fmtDate(doc.issue_date)}
                </td>
              </tr>
              <tr>
                <td className="pr-3 text-[#c3ccd6]">
                  {est ? 'Valid until' : 'Due date'}
                </td>
                <td className="text-right font-semibold">
                  {fmtDate(est ? est.valid_until : inv!.due_date)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </header>
      <p className="mt-3 text-xs text-[#5b6675]">
        {[
          settings.company_address,
          settings.company_phone,
          settings.company_email,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>

      <div className="mt-4 border-t-2 border-b border-[#0a1a2f] border-b-[#0a1a2f]/40 py-2">
        <p className="font-semibold">{doc.title || '\u00a0'}</p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <section className="border border-[#d7dde4] p-3">
          <h3 className="mb-1.5 text-[10px] font-bold tracking-[0.12em] text-[#0066cc]">
            BILL TO
          </h3>
          <p className="font-semibold">{customer.display_name}</p>
          {customer.company_name ? <p>{customer.company_name}</p> : null}
          {customer.address_line1 ? <p>{customer.address_line1}</p> : null}
          {customer.address_line2 ? <p>{customer.address_line2}</p> : null}
          {cityLine ? <p>{cityLine}</p> : null}
          {customer.email ? <p>{customer.email}</p> : null}
          {customer.phone ? <p>{customer.phone}</p> : null}
        </section>
        <section className="border border-[#d7dde4] p-3">
          <h3 className="mb-1.5 text-[10px] font-bold tracking-[0.12em] text-[#0066cc]">
            {craft?.kind === 'aviation' ? 'AIRCRAFT' : 'VESSEL'}
          </h3>
          {craft ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
              {craft.name ? (
                <>
                  <dt className="text-[#5b6675]">Name</dt>
                  <dd className="text-right">{craft.name}</dd>
                </>
              ) : null}
              <dt className="text-[#5b6675]">Make / model</dt>
              <dd className="text-right">
                {[craft.year, craft.make, craft.model]
                  .filter(Boolean)
                  .join(' ') || '—'}
              </dd>
              {craft.length_ft ? (
                <>
                  <dt className="text-[#5b6675]">Length</dt>
                  <dd className="text-right">{craft.length_ft} ft</dd>
                </>
              ) : null}
              {craft.identifier ? (
                <>
                  <dt className="text-[#5b6675]">
                    {craft.kind === 'aviation' ? 'Tail number' : 'Hull / reg.'}
                  </dt>
                  <dd className="text-right">{craft.identifier}</dd>
                </>
              ) : null}
              {craft.location ? (
                <>
                  <dt className="text-[#5b6675]">Work location</dt>
                  <dd className="text-right">{craft.location}</dd>
                </>
              ) : null}
            </dl>
          ) : (
            <p className="text-[#5b6675]">Not specified</p>
          )}
        </section>
      </div>

      <table className="mt-5 w-full border-collapse">
        <thead>
          <tr className="bg-[#0a1a2f] text-left text-[10px] font-bold tracking-wide text-white">
            <th className="w-7 px-2 py-1.5">#</th>
            <th className="px-2 py-1.5">DESCRIPTION</th>
            <th className="hidden w-14 px-2 py-1.5 text-right sm:table-cell">
              QTY
            </th>
            <th className="hidden w-12 px-2 py-1.5 text-right sm:table-cell">
              UNIT
            </th>
            <th className="hidden w-24 px-2 py-1.5 text-right sm:table-cell">
              PRICE
            </th>
            <th className="w-24 px-2 py-1.5 text-right">AMOUNT</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id} className="border-b border-[#e3e7ec] align-top">
              <td className="px-2 py-2 text-[#5b6675]">{idx + 1}</td>
              <td className="px-2 py-2">
                {item.description}
                {item.details ? (
                  <div className="text-xs text-[#5b6675]">{item.details}</div>
                ) : null}
                {/* Phones have no room for the quantity and price columns. */}
                {item.kind !== 'labor' ? (
                  <div className="text-xs text-[#5b6675] sm:hidden">
                    {item.quantity} {item.unit} × {formatUsd(item.unit_price)}
                  </div>
                ) : null}
              </td>
              {/* Labor: job total only — customers never see hours or rate. */}
              <td className="hidden px-2 py-2 text-right sm:table-cell">
                {item.kind === 'labor' ? '' : item.quantity}
              </td>
              <td className="hidden px-2 py-2 text-right sm:table-cell">
                {item.kind === 'labor' ? '' : item.unit}
              </td>
              <td className="hidden px-2 py-2 text-right sm:table-cell">
                {item.kind === 'labor' ? '' : formatUsd(item.unit_price)}
              </td>
              <td className="px-2 py-2 text-right font-semibold">
                {formatUsd(item.line_total)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 grid gap-6 sm:grid-cols-[1fr_260px]">
        <div className="space-y-3 whitespace-pre-line">
          {doc.notes ? (
            <div>
              <h3 className="mb-1 text-[10px] font-bold tracking-[0.12em] text-[#0066cc]">
                NOTES
              </h3>
              <p>{doc.notes}</p>
            </div>
          ) : null}
          {doc.terms ? (
            <div>
              <h3 className="mb-1 text-[10px] font-bold tracking-[0.12em] text-[#0066cc]">
                TERMS
              </h3>
              <p className="text-xs">{doc.terms}</p>
            </div>
          ) : null}
        </div>
        <dl className="space-y-1">
          <div className="flex justify-between">
            <dt>Labor</dt>
            <dd data-testid="paper-labor">{formatUsd(doc.labor_subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Supplies</dt>
            <dd data-testid="paper-supplies">
              {formatUsd(doc.supplies_subtotal)}
            </dd>
          </div>
          {doc.surcharge_percent > 0 ? (
            <div className="flex justify-between text-[#5b6675]">
              <dt>Surcharge ({doc.surcharge_percent}%)</dt>
              <dd data-testid="paper-surcharge">
                {formatUsd(doc.surcharge_amount)}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between text-[#5b6675]">
            <dt>Sales tax ({doc.tax_rate}%)</dt>
            <dd data-testid="paper-tax">{formatUsd(doc.tax_amount)}</dd>
          </div>
          {est ? (
            <>
              <div className="flex justify-between border-t-2 border-[#0a1a2f] pt-1.5 text-base font-bold">
                <dt>Total</dt>
                <dd data-testid="paper-total">{formatUsd(doc.total)}</dd>
              </div>
              {est.deposit_amount > 0 ? (
                <div className="flex justify-between">
                  <dt>
                    Deposit to book
                    {est.deposit_mode === 'percent'
                      ? ` (${est.deposit_percent}%)`
                      : ''}
                  </dt>
                  <dd data-testid="paper-deposit">
                    {formatUsd(est.deposit_amount)}
                  </dd>
                </div>
              ) : null}
              {est.deposit_paid > 0 ? (
                <div className="flex justify-between text-[#1f6f3f]">
                  <dt>Deposit received</dt>
                  <dd>−{formatUsd(est.deposit_paid)}</dd>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="flex justify-between font-semibold">
                <dt>Total</dt>
                <dd data-testid="paper-total">{formatUsd(doc.total)}</dd>
              </div>
              {payments.length > 0 ? (
                <div className="flex justify-between text-[#1f6f3f]">
                  <dt>Payments and deposits</dt>
                  <dd>−{formatUsd(paid)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between border-t-2 border-[#0a1a2f] pt-1.5 text-base font-bold">
                <dt>Balance due</dt>
                <dd data-testid="paper-balance">
                  {formatUsd(inv!.balance_due)}
                </dd>
              </div>
              {deposit > 0 ? (
                <div
                  className="space-y-1 bg-[#f4f6f8] px-2 py-1.5"
                  data-testid="paper-deposit-due"
                >
                  <div className="flex justify-between font-semibold">
                    <dt>
                      Deposit due{' '}
                      {inv!.deposit_due_date
                        ? `by ${fmtDate(inv!.deposit_due_date)}`
                        : 'now'}
                    </dt>
                    <dd>{formatUsd(deposit)}</dd>
                  </div>
                  <div className="flex justify-between text-[#5b6675]">
                    <dt>Rest by {fmtDate(inv!.due_date)}</dt>
                    <dd>{formatUsd(inv!.balance_due - deposit)}</dd>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </dl>
      </div>

      {est?.accepted_at ? (
        <p
          className="mt-4 border-l-2 border-[#0066cc] bg-[#f4f6f8] px-3 py-2"
          data-testid="accepted-line"
        >
          Accepted by {est.accepted_name} on {fmtDate(est.accepted_at)}
          {est.accepted_via === 'deposit_payment'
            ? ' (deposit paid online)'
            : ''}
        </p>
      ) : null}

      <section className="mt-5 border border-[#d7dde4] p-3">
        <h3 className="mb-1 text-[10px] font-bold tracking-[0.12em] text-[#0066cc]">
          HOW TO PAY
        </h3>
        {payLines ? (
          <ul className="space-y-1" data-testid="how-to-pay">
            {payLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <>
            <p className="whitespace-pre-line">
              {settings.payment_instructions}
            </p>
            <p className="mt-1 text-xs text-[#5b6675]">
              Card payments are taken through a secure Stripe page, for the
              amounts shown above.
            </p>
          </>
        )}
      </section>
      <footer className="mt-6 flex justify-between border-t border-[#d7dde4] pt-2 text-[11px] text-[#5b6675]">
        <span>{settings.company_name}</span>
        <span>{settings.company_website.replace(/^https?:\/\//, '')}</span>
      </footer>
    </article>
  );
}
