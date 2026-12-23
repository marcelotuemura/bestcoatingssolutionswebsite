import { depositDue, howToPay } from '@/lib/billing/payment-options';
import { escapeHtml } from '@/lib/billing/email';
import { formatUsd } from '@/lib/billing/money';
import type {
  BillingSettings,
  Craft,
  Customer,
  Estimate,
  Invoice,
} from '@/lib/billing/types';
import { localDate } from '@/lib/billing/dates';

/*
 * Plain, table-based emails that render in every mail client. Written in the
 * voice of the shop, not marketing copy.
 */

function craftLine(craft: Craft | null): string {
  if (!craft) return '';
  const parts = [
    craft.name,
    [craft.year, craft.make, craft.model].filter(Boolean).join(' '),
    craft.length_ft ? `${craft.length_ft} ft` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function button(href: string, label: string, primary: boolean): string {
  const bg = primary ? '#0a1a2f' : '#ffffff';
  const fg = primary ? '#ffffff' : '#0a1a2f';
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;margin:0 8px 8px 0;background:${bg};color:${fg};border:1px solid #0a1a2f;border-radius:4px;font-weight:600;text-decoration:none;font-family:Arial,sans-serif;font-size:15px">${escapeHtml(label)}</a>`;
}

function shell(settings: BillingSettings, body: string): string {
  const contact = [settings.company_phone, settings.company_email]
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f6f8">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:24px 0">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-top:4px solid #0a1a2f">
<tr><td style="padding:24px 28px 8px;font-family:Arial,sans-serif;color:#0a1a2f">
<div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;font-weight:700">${escapeHtml(settings.company_name)}</div>
</td></tr>
<tr><td style="padding:8px 28px 24px;font-family:Arial,sans-serif;color:#1a2433;font-size:15px;line-height:1.55">${body}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e3e7ec;font-family:Arial,sans-serif;color:#5b6675;font-size:12px">${contact}${settings.company_address ? `<br>${escapeHtml(settings.company_address)}` : ''}</td></tr>
</table></td></tr></table></body></html>`;
}

export type RenderedEmail = { subject: string; html: string; text: string };

export function estimateEmail(input: {
  settings: BillingSettings;
  estimate: Estimate;
  /** Already invoiced: no deposit to pay here any more. */
  invoiced?: boolean;
  customer: Customer;
  craft: Craft | null;
  viewUrl: string;
  payDepositUrl: string | null;
}): RenderedEmail {
  const { settings, estimate: e, customer, craft } = input;
  const name = customer.display_name.split(' ')[0] || customer.display_name;
  const what = e.title || 'the work we discussed';
  const boat = craftLine(craft);
  const accepted = e.status === 'accepted';
  const depositDue = !input.invoiced && e.deposit_amount - e.deposit_paid > 0;
  const deposit =
    (accepted
      ? '<p>This estimate is already accepted. This copy is for your records.</p>'
      : '') +
    (depositDue
      ? `<p>A deposit of <strong>${formatUsd(e.deposit_amount)}</strong> books the work.${accepted ? '' : ' When you accept, you can choose credit card, Zelle or bank wire.'}</p>`
      : '');
  const reviewLabel = accepted ? 'View estimate' : 'Review and accept estimate';
  const buttons =
    button(input.viewUrl, reviewLabel, !input.payDepositUrl) +
    (input.payDepositUrl
      ? button(
          input.payDepositUrl,
          `Pay ${formatUsd(e.deposit_amount - e.deposit_paid)} deposit now`,
          true,
        )
      : '');
  const html = shell(
    settings,
    `<p>Hi ${escapeHtml(name)},</p>
<p>Here is estimate <strong>${escapeHtml(e.number)}</strong> for ${escapeHtml(what)}${boat ? ` on ${escapeHtml(boat)}` : ''}.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px 0;font-size:15px">
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Estimate total</td><td style="font-weight:700">${formatUsd(e.total)}</td></tr>
${e.surcharge_percent > 0 ? `<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Includes surcharge (${e.surcharge_percent}%)</td><td>${formatUsd(e.surcharge_amount)}</td></tr>` : ''}
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Valid until</td><td>${escapeHtml(e.valid_until)}</td></tr>
</table>
${deposit}
<p style="margin:20px 0 8px">${buttons}</p>
<p style="color:#5b6675;font-size:13px">A PDF copy is attached. Questions? Reply to this email or call ${escapeHtml(settings.company_phone)}.</p>`,
  );
  const text = [
    `Hi ${name},`,
    '',
    `Estimate ${e.number} for ${what}${boat ? ` on ${boat}` : ''}.`,
    `Total: ${formatUsd(e.total)}${e.surcharge_percent > 0 ? ` (includes ${e.surcharge_percent}% surcharge, ${formatUsd(e.surcharge_amount)})` : ''} · Valid until ${e.valid_until}`,
    accepted
      ? 'This estimate is already accepted. This copy is for your records.'
      : '',
    depositDue
      ? `Deposit to book the work: ${formatUsd(e.deposit_amount)}${accepted ? '' : ' (choose how to pay it when you accept)'}.`
      : '',
    '',
    `${accepted ? 'View' : 'Review and accept'}: ${input.viewUrl}`,
    input.payDepositUrl ? `Pay deposit now: ${input.payDepositUrl}` : '',
    '',
    `${settings.company_name} · ${settings.company_phone}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
  return {
    subject: `Estimate ${e.number} from ${settings.company_name}`,
    html,
    text,
  };
}

export function invoiceEmail(input: {
  settings: BillingSettings;
  invoice: Invoice;
  customer: Customer;
  craft: Craft | null;
  viewUrl: string;
  payUrl: string | null;
}): RenderedEmail {
  const { settings, invoice: i, customer, craft } = input;
  const deposit = depositDue(i);
  const depositBy = i.deposit_due_date ? `by ${i.deposit_due_date}` : 'now';
  const payAmount = deposit > 0 ? deposit : i.balance_due;
  const payLabel = `Pay ${formatUsd(payAmount)}${deposit > 0 ? ' deposit' : ''} by card`;
  const instructions =
    howToPay(settings, i)?.join('\n') ?? settings.payment_instructions;
  const name = customer.display_name.split(' ')[0] || customer.display_name;
  const boat = craftLine(craft);
  const credited =
    i.amount_paid > 0
      ? `<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Paid / deposits</td><td>−${formatUsd(i.amount_paid)}</td></tr>`
      : '';
  const html = shell(
    settings,
    `<p>Hi ${escapeHtml(name)},</p>
<p>Invoice <strong>${escapeHtml(i.number)}</strong>${i.title ? ` for ${escapeHtml(i.title)}` : ''}${boat ? ` on ${escapeHtml(boat)}` : ''} is attached.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px 0;font-size:15px">
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Invoice total</td><td>${formatUsd(i.total)}</td></tr>
${i.surcharge_percent > 0 ? `<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Includes surcharge (${i.surcharge_percent}%)</td><td>${formatUsd(i.surcharge_amount)}</td></tr>` : ''}
${credited}
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Balance due</td><td style="font-weight:700">${formatUsd(i.balance_due)}</td></tr>
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Due date</td><td>${escapeHtml(i.due_date)}</td></tr>
${deposit > 0 ? `<tr><td style="padding:2px 16px 2px 0;font-weight:700">Deposit due ${escapeHtml(depositBy)}</td><td style="font-weight:700">${formatUsd(deposit)}</td></tr>` : ''}
</table>
<p style="margin:20px 0 8px">${input.payUrl ? button(input.payUrl, payLabel, true) : ''}${button(input.viewUrl, 'View invoice', !input.payUrl)}</p>
<p style="white-space:pre-line;font-size:14px">${escapeHtml(instructions)}</p>
<p style="color:#5b6675;font-size:13px">Questions? Reply to this email or call ${escapeHtml(settings.company_phone)}.</p>`,
  );
  const text = [
    `Hi ${name},`,
    '',
    `Invoice ${i.number}${i.title ? ` for ${i.title}` : ''}${boat ? ` on ${boat}` : ''}.`,
    `Total ${formatUsd(i.total)}${i.surcharge_percent > 0 ? ` (includes ${i.surcharge_percent}% surcharge, ${formatUsd(i.surcharge_amount)})` : ''}${i.amount_paid > 0 ? ` · Paid ${formatUsd(i.amount_paid)}` : ''} · Balance due ${formatUsd(i.balance_due)} by ${i.due_date}`,
    deposit > 0 ? `Deposit due ${depositBy}: ${formatUsd(deposit)}` : '',
    '',
    input.payUrl
      ? `${deposit > 0 ? 'Pay deposit by card' : 'Pay by card'}: ${input.payUrl}`
      : '',
    `View invoice: ${input.viewUrl}`,
    '',
    instructions,
    '',
    `${settings.company_name} · ${settings.company_phone}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
  return {
    subject: `Invoice ${i.number} from ${settings.company_name}`,
    html,
    text,
  };
}

export function receiptEmail(input: {
  settings: BillingSettings;
  customer: Customer;
  documentLabel: string;
  amount: number;
  surcharge: number;
  surchargePercent: number;
  paidAt: string;
  reference: string;
  balanceAfter: number | null;
  viewUrl: string;
}): RenderedEmail {
  const { settings } = input;
  const name =
    input.customer.display_name.split(' ')[0] || input.customer.display_name;
  const total = input.amount + input.surcharge;
  const html = shell(
    settings,
    `<p>Hi ${escapeHtml(name)},</p>
<p>Thank you — we received your payment for ${escapeHtml(input.documentLabel)}.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px 0;font-size:15px">
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Applied to ${escapeHtml(input.documentLabel)}</td><td>${formatUsd(input.amount)}</td></tr>
${input.surcharge > 0 ? `<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Card surcharge (${input.surchargePercent}%)</td><td>${formatUsd(input.surcharge)}</td></tr>` : ''}
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Total charged</td><td style="font-weight:700">${formatUsd(total)}</td></tr>
${input.balanceAfter !== null ? `<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Remaining balance</td><td>${formatUsd(input.balanceAfter)}</td></tr>` : ''}
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Date</td><td>${escapeHtml(localDate(input.paidAt))}</td></tr>
<tr><td style="padding:2px 16px 2px 0;color:#5b6675">Reference</td><td>${escapeHtml(input.reference)}</td></tr>
</table>
<p>${button(input.viewUrl, 'View document', false)}</p>`,
  );
  const text = [
    `Hi ${name},`,
    `We received your payment for ${input.documentLabel}.`,
    `Applied: ${formatUsd(input.amount)}`,
    input.surcharge > 0
      ? `Card surcharge (${input.surchargePercent}%): ${formatUsd(input.surcharge)}`
      : '',
    `Total charged: ${formatUsd(total)}`,
    input.balanceAfter !== null
      ? `Remaining balance: ${formatUsd(input.balanceAfter)}`
      : '',
    `Reference: ${input.reference}`,
    input.viewUrl,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    subject: `Payment received — ${input.documentLabel}`,
    html,
    text,
  };
}

// ── Customer-access requests (staff → owner/administrators) ───────────────

export const ACCESS_OPERATION_LABEL: Record<string, string> = {
  create_estimate: 'create one estimate',
  create_invoice: 'create one invoice',
  record_payment: 'record one payment',
};

export function accessRequestEmail(input: {
  settings: BillingSettings;
  requesterName: string;
  customerName: string;
  customerCity: string;
  operation: string;
  note: string;
  decideUrl: string;
}): RenderedEmail {
  const op = ACCESS_OPERATION_LABEL[input.operation] ?? input.operation;
  const who = `${input.customerName}${input.customerCity ? ` (${input.customerCity})` : ''}`;
  const html = shell(
    input.settings,
    `<p><strong>${escapeHtml(input.requesterName)}</strong> asks for access to customer <strong>${escapeHtml(who)}</strong> to ${escapeHtml(op)}.</p>
${input.note ? `<p style="border-left:3px solid #cbd3dc;padding-left:10px;color:#5b6675">${escapeHtml(input.note)}</p>` : ''}
<p style="margin:20px 0 8px">${button(`${input.decideUrl}&a=approve`, 'Approve', true)}${button(`${input.decideUrl}&a=deny`, 'Deny', false)}</p>
<p style="color:#5b6675;font-size:13px">You will be asked to sign in and confirm. An approval covers this single operation and expires after 24 hours if unused. The link works once and expires in 72 hours. You can also decide under Billing → Pending requests.</p>`,
  );
  const text = [
    `${input.requesterName} asks for access to customer ${who} to ${op}.`,
    input.note ? `Note: ${input.note}` : '',
    '',
    `Approve: ${input.decideUrl}&a=approve`,
    `Deny: ${input.decideUrl}&a=deny`,
    '',
    'You will be asked to sign in and confirm. One approval = one operation, valid 24 hours.',
  ]
    .filter((l) => l !== '')
    .join('\n');
  return {
    subject: `Access request: ${input.customerName} — ${op}`,
    html,
    text,
  };
}

export function accessDecisionEmail(input: {
  settings: BillingSettings;
  customerName: string;
  operation: string;
  approved: boolean;
  useUrl: string;
}): RenderedEmail {
  const op = ACCESS_OPERATION_LABEL[input.operation] ?? input.operation;
  const verdict = input.approved ? 'approved' : 'denied';
  const html = shell(
    input.settings,
    `<p>Your request to ${escapeHtml(op)} for <strong>${escapeHtml(input.customerName)}</strong> was <strong>${verdict}</strong>.</p>
${input.approved ? `<p>It covers one ${escapeHtml(op.replace(/^(create|record) one /, ''))} and expires in 24 hours if unused.</p><p style="margin:20px 0 8px">${button(input.useUrl, 'Open billing', true)}</p>` : ''}`,
  );
  return {
    subject: `Access ${verdict}: ${input.customerName}`,
    html,
    text: `Your request to ${op} for ${input.customerName} was ${verdict}.${input.approved ? ` It expires in 24 hours if unused. ${input.useUrl}` : ''}`,
  };
}
