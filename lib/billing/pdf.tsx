import 'server-only';
import path from 'node:path';
import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from '@react-pdf/renderer';
import { formatUsd } from '@/lib/billing/money';
import { depositDue, howToPay } from '@/lib/billing/payment-options';
import type {
  DocumentBundle,
  Estimate,
  Invoice,
  Payment,
} from '@/lib/billing/types';

/*
 * Layout follows the BCS paper template (brand header, document box, bill-to
 * and vessel boxes, line items, notes + totals, payment box, contact footer),
 * printed flat: navy ink, one blue accent, thin rules. The header is a black
 * band because the official logo is drawn for a black background.
 */

const NAVY = '#0a1a2f';
const ACCENT = '#0066cc';
const MUTED = '#5b6675';
const RULE = '#d7dde4';
/* On the black header band. */
const BAND_ACCENT = '#6db6ff';
const BAND_MUTED = '#c3ccd6';

const s = StyleSheet.create({
  page: { padding: 36, fontSize: 9.5, color: NAVY, fontFamily: 'Helvetica' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    // Full-bleed: cancels the page padding on the first page.
    marginTop: -36,
    marginHorizontal: -36,
    paddingVertical: 14,
    paddingHorizontal: 36,
    backgroundColor: '#000000',
    color: '#ffffff',
  },
  logo: { width: 212, height: 82, objectFit: 'contain' },
  company: { marginTop: 10, color: MUTED, fontSize: 8.5, lineHeight: 1.4 },
  docBox: { alignItems: 'flex-end' },
  docType: { fontSize: 22, fontFamily: 'Helvetica-Bold', letterSpacing: 2 },
  docNumber: {
    fontSize: 11,
    color: BAND_ACCENT,
    marginTop: 2,
    fontFamily: 'Helvetica-Bold',
  },
  metaRow: { flexDirection: 'row', marginTop: 3 },
  metaLabel: {
    color: BAND_MUTED,
    width: 70,
    textAlign: 'right',
    marginRight: 8,
  },
  metaValue: { fontFamily: 'Helvetica-Bold', width: 66, textAlign: 'right' },
  status: {
    marginTop: 6,
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: BAND_ACCENT,
    letterSpacing: 1,
  },
  titleBar: {
    marginTop: 12,
    paddingVertical: 6,
    borderTopWidth: 1.5,
    borderBottomWidth: 0.5,
    borderColor: NAVY,
  },
  titleText: { fontSize: 11, fontFamily: 'Helvetica-Bold' },
  boxes: { flexDirection: 'row', marginTop: 12 },
  box: { flex: 1, borderWidth: 0.5, borderColor: RULE, padding: 10 },
  boxGap: { width: 10 },
  boxTitle: {
    fontSize: 7.5,
    color: ACCENT,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 1,
    marginBottom: 5,
  },
  strong: { fontFamily: 'Helvetica-Bold', fontSize: 10.5, marginBottom: 2 },
  kv: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 1.5,
  },
  kvLabel: { color: MUTED },
  table: { marginTop: 14 },
  th: {
    flexDirection: 'row',
    backgroundColor: NAVY,
    color: '#ffffff',
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontSize: 7.5,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.5,
  },
  tr: {
    flexDirection: 'row',
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderBottomWidth: 0.5,
    borderColor: RULE,
  },
  cNum: { width: 18, color: MUTED },
  cDesc: { flex: 1, paddingRight: 8 },
  cQty: { width: 40, textAlign: 'right' },
  cUnit: { width: 36, textAlign: 'right' },
  cPrice: { width: 64, textAlign: 'right' },
  cTotal: { width: 70, textAlign: 'right', fontFamily: 'Helvetica-Bold' },
  details: { color: MUTED, fontSize: 8, marginTop: 1.5 },
  bottom: { flexDirection: 'row', marginTop: 14 },
  notes: { flex: 1, paddingRight: 16 },
  notesText: { lineHeight: 1.45 },
  totals: { width: 220 },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  grand: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    marginTop: 4,
    borderTopWidth: 1.5,
    borderColor: NAVY,
  },
  grandText: { fontFamily: 'Helvetica-Bold', fontSize: 12 },
  payBox: { marginTop: 16, borderWidth: 0.5, borderColor: RULE, padding: 10 },
  accept: {
    marginTop: 12,
    padding: 10,
    borderLeftWidth: 2,
    borderColor: ACCENT,
    backgroundColor: '#f4f6f8',
  },
  footer: {
    position: 'absolute',
    bottom: 24,
    left: 36,
    right: 36,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 0.5,
    borderColor: RULE,
    paddingTop: 6,
    color: MUTED,
    fontSize: 7.5,
  },
});

function logoPath(): string {
  return path.join(process.cwd(), 'public', 'brand', 'bcs-logo-document.jpg');
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function statusLabel(status: string): string {
  return status.replace('_', ' ').toUpperCase();
}

type Props =
  | { kind: 'estimate'; bundle: DocumentBundle<Estimate> }
  | { kind: 'invoice'; bundle: DocumentBundle<Invoice> };

function netPaid(payments: Payment[]): number {
  return payments.reduce(
    (sum, p) =>
      sum +
      (p.refunded_amount >= p.amount + p.surcharge_amount
        ? 0
        : p.amount * (1 - p.refunded_amount / (p.amount + p.surcharge_amount))),
    0,
  );
}

function BillingPdf(props: Props) {
  const { bundle } = props;
  const { doc, customer, craft, items, settings, payments } = bundle;
  const isEstimate = props.kind === 'estimate';
  const est = isEstimate ? (doc as Estimate) : null;
  const inv = !isEstimate ? (doc as Invoice) : null;
  const deposit = inv ? depositDue(inv) : 0;
  const payLines = inv ? howToPay(settings, inv) : null;

  const address = [
    customer.address_line1,
    customer.address_line2,
    [customer.city, customer.state, customer.postal_code]
      .filter(Boolean)
      .join(', '),
  ].filter(Boolean);

  return (
    <Document
      title={`${isEstimate ? 'Estimate' : 'Invoice'} ${doc.number}`}
      author={settings.company_name}
    >
      <Page size="LETTER" style={s.page}>
        <View style={s.header}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
          <Image src={logoPath()} style={s.logo} />
          <View style={s.docBox}>
            <Text style={s.docType}>{isEstimate ? 'ESTIMATE' : 'INVOICE'}</Text>
            <Text style={s.docNumber}>{doc.number}</Text>
            <View style={s.metaRow}>
              <Text style={s.metaLabel}>Date</Text>
              <Text style={s.metaValue}>{fmtDate(doc.issue_date)}</Text>
            </View>
            <View style={s.metaRow}>
              <Text style={s.metaLabel}>
                {isEstimate ? 'Valid until' : 'Due date'}
              </Text>
              <Text style={s.metaValue}>
                {fmtDate(isEstimate ? est!.valid_until : inv!.due_date)}
              </Text>
            </View>
            {doc.status !== 'draft' ? (
              <Text style={s.status}>{statusLabel(doc.status)}</Text>
            ) : (
              <Text style={s.status}>DRAFT</Text>
            )}
          </View>
        </View>
        <Text style={s.company}>
          {[
            settings.company_address,
            settings.company_phone,
            settings.company_email,
          ]
            .filter(Boolean)
            .join('  ·  ')}
        </Text>

        {doc.title ? (
          <View style={s.titleBar}>
            <Text style={s.titleText}>{doc.title}</Text>
          </View>
        ) : (
          <View style={[s.titleBar, { paddingVertical: 0 }]} />
        )}

        <View style={s.boxes}>
          <View style={s.box}>
            <Text style={s.boxTitle}>BILL TO</Text>
            <Text style={s.strong}>{customer.display_name}</Text>
            {customer.company_name ? (
              <Text>{customer.company_name}</Text>
            ) : null}
            {address.map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            {customer.email ? <Text>{customer.email}</Text> : null}
            {customer.phone ? <Text>{customer.phone}</Text> : null}
          </View>
          <View style={s.boxGap} />
          <View style={s.box}>
            <Text style={s.boxTitle}>
              {craft?.kind === 'aviation' ? 'AIRCRAFT' : 'VESSEL'}
            </Text>
            {craft ? (
              <>
                {craft.name ? (
                  <View style={s.kv}>
                    <Text style={s.kvLabel}>Name</Text>
                    <Text>{craft.name}</Text>
                  </View>
                ) : null}
                <View style={s.kv}>
                  <Text style={s.kvLabel}>Make / model</Text>
                  <Text>
                    {[craft.year, craft.make, craft.model]
                      .filter(Boolean)
                      .join(' ') || '-'}
                  </Text>
                </View>
                {craft.length_ft ? (
                  <View style={s.kv}>
                    <Text style={s.kvLabel}>Length</Text>
                    <Text>{craft.length_ft} ft</Text>
                  </View>
                ) : null}
                {craft.identifier ? (
                  <View style={s.kv}>
                    <Text style={s.kvLabel}>
                      {craft.kind === 'aviation'
                        ? 'Tail number'
                        : 'Hull / reg.'}
                    </Text>
                    <Text>{craft.identifier}</Text>
                  </View>
                ) : null}
                {craft.location ? (
                  <View style={s.kv}>
                    <Text style={s.kvLabel}>Work location</Text>
                    <Text>{craft.location}</Text>
                  </View>
                ) : null}
              </>
            ) : (
              <Text style={s.kvLabel}>Not specified</Text>
            )}
          </View>
        </View>

        <View style={s.table}>
          <View style={s.th} fixed>
            <Text style={s.cNum}>#</Text>
            <Text style={s.cDesc}>DESCRIPTION</Text>
            <Text style={s.cQty}>QTY</Text>
            <Text style={s.cUnit}>UNIT</Text>
            <Text style={s.cPrice}>PRICE</Text>
            <Text style={s.cTotal}>AMOUNT</Text>
          </View>
          {items.map((item, idx) => (
            <View style={s.tr} key={item.id} wrap={false}>
              <Text style={s.cNum}>{idx + 1}</Text>
              <View style={s.cDesc}>
                <Text>{item.description}</Text>
                {item.details ? (
                  <Text style={s.details}>{item.details}</Text>
                ) : null}
              </View>
              {/* Labor: job total only — never hours or rate. */}
              <Text style={s.cQty}>
                {item.kind === 'labor' ? '' : String(item.quantity)}
              </Text>
              <Text style={s.cUnit}>
                {item.kind === 'labor' ? '' : item.unit}
              </Text>
              <Text style={s.cPrice}>
                {item.kind === 'labor' ? '' : formatUsd(item.unit_price)}
              </Text>
              <Text style={s.cTotal}>{formatUsd(item.line_total)}</Text>
            </View>
          ))}
        </View>

        <View style={s.bottom} wrap={false}>
          <View style={s.notes}>
            {doc.notes ? (
              <>
                <Text style={s.boxTitle}>NOTES</Text>
                <Text style={s.notesText}>{doc.notes}</Text>
              </>
            ) : null}
            {doc.terms ? (
              <>
                <Text style={[s.boxTitle, { marginTop: 8 }]}>TERMS</Text>
                <Text style={s.notesText}>{doc.terms}</Text>
              </>
            ) : null}
          </View>
          <View style={s.totals}>
            <View style={s.totalRow}>
              <Text>Labor</Text>
              <Text>{formatUsd(doc.labor_subtotal)}</Text>
            </View>
            <View style={s.totalRow}>
              <Text>Supplies</Text>
              <Text>{formatUsd(doc.supplies_subtotal)}</Text>
            </View>
            {doc.surcharge_percent > 0 ? (
              <View style={s.totalRow}>
                <Text>Surcharge ({doc.surcharge_percent}%)</Text>
                <Text>{formatUsd(doc.surcharge_amount)}</Text>
              </View>
            ) : null}
            <View style={s.totalRow}>
              <Text>Sales tax ({doc.tax_rate}%)</Text>
              <Text>{formatUsd(doc.tax_amount)}</Text>
            </View>
            {isEstimate ? (
              <>
                <View style={s.grand}>
                  <Text style={s.grandText}>TOTAL</Text>
                  <Text style={s.grandText}>{formatUsd(doc.total)}</Text>
                </View>
                {est!.deposit_amount > 0 ? (
                  <View style={s.totalRow}>
                    <Text>
                      Deposit to book
                      {est!.deposit_mode === 'percent'
                        ? ` (${est!.deposit_percent}%)`
                        : ''}
                    </Text>
                    <Text>{formatUsd(est!.deposit_amount)}</Text>
                  </View>
                ) : null}
                {est!.deposit_paid > 0 ? (
                  <View style={s.totalRow}>
                    <Text>Deposit received</Text>
                    <Text>-{formatUsd(est!.deposit_paid)}</Text>
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <View style={[s.totalRow, { fontFamily: 'Helvetica-Bold' }]}>
                  <Text>Total</Text>
                  <Text>{formatUsd(doc.total)}</Text>
                </View>
                {payments.length > 0 ? (
                  <View style={s.totalRow}>
                    <Text>Payments and deposits</Text>
                    <Text>-{formatUsd(netPaid(payments))}</Text>
                  </View>
                ) : null}
                <View style={s.grand}>
                  <Text style={s.grandText}>BALANCE DUE</Text>
                  <Text style={s.grandText}>{formatUsd(inv!.balance_due)}</Text>
                </View>
                {deposit > 0 ? (
                  <>
                    <View
                      style={[s.totalRow, { fontFamily: 'Helvetica-Bold' }]}
                    >
                      <Text>
                        Deposit due{' '}
                        {inv!.deposit_due_date
                          ? `by ${fmtDate(inv!.deposit_due_date)}`
                          : 'now'}
                      </Text>
                      <Text>{formatUsd(deposit)}</Text>
                    </View>
                    <View style={s.totalRow}>
                      <Text>Rest by {fmtDate(inv!.due_date)}</Text>
                      <Text>{formatUsd(inv!.balance_due - deposit)}</Text>
                    </View>
                  </>
                ) : null}
              </>
            )}
          </View>
        </View>

        {isEstimate && est!.accepted_at ? (
          <View style={s.accept} wrap={false}>
            <Text>
              Accepted by {est!.accepted_name} on {fmtDate(est!.accepted_at)}
              {est!.accepted_via === 'deposit_payment'
                ? ' (deposit paid online)'
                : ''}
            </Text>
          </View>
        ) : null}

        <View style={s.payBox} wrap={false}>
          <Text style={s.boxTitle}>HOW TO PAY</Text>
          {payLines ? (
            payLines.map((line) => (
              <Text key={line} style={{ lineHeight: 1.3, marginBottom: 2 }}>
                {line}
              </Text>
            ))
          ) : (
            <>
              <Text style={{ lineHeight: 1.3 }}>
                {settings.payment_instructions}
              </Text>
              <Text style={{ color: MUTED, marginTop: 4, lineHeight: 1.3 }}>
                Card payments are accepted online through the secure payment
                link, for the amounts shown on this{' '}
                {isEstimate ? 'estimate' : 'invoice'}.
              </Text>
            </>
          )}
        </View>

        <View style={s.footer} fixed>
          <Text>{settings.company_name}</Text>
          <Text>{settings.company_website.replace(/^https?:\/\//, '')}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `${doc.number} · Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  );
}

export async function renderEstimatePdf(
  bundle: DocumentBundle<Estimate>,
): Promise<Buffer> {
  return renderToBuffer(<BillingPdf kind="estimate" bundle={bundle} />);
}

export async function renderInvoicePdf(
  bundle: DocumentBundle<Invoice>,
): Promise<Buffer> {
  return renderToBuffer(<BillingPdf kind="invoice" bundle={bundle} />);
}
