import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/*
 * Phase 1 billing — full flow with the local Stripe stand-in (no keys needed):
 * customer → boat → estimate (50% deposit) → email (test mode) → customer pays
 * deposit (3% surcharge line on the estimate) → estimate accepted + work order → invoice crediting
 * the deposit → email → customer pays balance → paid → refund → PDF.
 */

const ACCESS_SECRET =
  process.env.MEDIA_INTELLIGENCE_ACCESS_SECRET ??
  'e2e-media-access-secret-32ch!!';
const PORT = Number(process.env.PORT ?? 3000);
const OUTBOX =
  process.env.BILLING_EMAIL_OUTBOX_DIR ??
  path.join(os.tmpdir(), `bcs-billing-outbox-e2e-${PORT}`);

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.goto('/media/login');
  await page.getByTestId('media-access-secret').fill(ACCESS_SECRET);
  await page.getByTestId('media-login-submit').click();
  await expect(page.getByTestId('media-dashboard-stats')).toBeVisible({
    timeout: 15_000,
  });
}

type OutboxMail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; bytes: number }[];
};

async function findMail(to: string, subjectStart: string): Promise<OutboxMail> {
  for (let i = 0; i < 20; i++) {
    const files = await readdir(OUTBOX).catch(() => [] as string[]);
    const mails: OutboxMail[] = [];
    for (const f of files.filter((x) => x.endsWith('.json'))) {
      mails.push(
        JSON.parse(await readFile(path.join(OUTBOX, f), 'utf8')) as OutboxMail,
      );
    }
    const hit = mails
      .filter((m) => m.to === to && m.subject.startsWith(subjectStart))
      .pop();
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `No test-mode email to ${to} with subject "${subjectStart}" in ${OUTBOX}`,
  );
}

function linkAfter(text: string, label: string): string {
  const line = text.split('\n').find((l) => l.startsWith(label));
  if (!line) throw new Error(`No "${label}" line in email:\n${text}`);
  return line.slice(label.length).trim();
}

async function addCustomer(page: Page, name: string, email: string) {
  await page.goto('/media/billing/customers');
  await page.locator('#display_name').fill(name);
  await page.locator('#email').fill(email);
  await page.locator('#phone').fill('954-555-0142');
  await page.getByRole('button', { name: 'Add customer' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  return page.url().split('/').pop()!.split('?')[0]!;
}

async function draftEstimate(
  page: Page,
  customerId: string,
  title: string,
  boat?: string,
) {
  await page.goto(`/media/billing/estimates/new?customer=${customerId}`);
  const editor = page.getByTestId('estimate-editor');
  if (boat) {
    const value = await editor
      .locator('#craft option', { hasText: boat })
      .getAttribute('value');
    await editor.locator('#craft').selectOption(value!);
  }
  await editor.locator('#title').fill(title);
  await editor.getByLabel('Line 1 description').fill('Ceramic coating kit');
  await editor.getByLabel('Line 1 type').selectOption('materials');
  await editor.getByLabel('Line 1 quantity').fill('2');
  await editor.getByLabel('Line 1 price').fill('50');
  await editor.getByRole('button', { name: '+ Add labor' }).click();
  await editor
    .getByLabel('Line 2 description')
    .fill('Compound, polish and apply coating');
  await editor.getByLabel('Line 2 quantity').fill('4');
  await expect(editor.getByLabel('Line 2 unit')).toHaveValue('hr');
  await editor.getByLabel('Line 2 price').fill('50');
  // Owner sets the labor rate per line: 4 h × 50 = 200 labor, 2 × 50 = 100 supplies.
  // Tax starts at 0%; this document sets 7%.
  await expect(editor.locator('#tax')).toHaveValue('0');
  await editor.locator('#tax').fill('7');
  // 300 → surcharge 3% = 9.00 → tax 7% of 309 = 21.63 → total 330.63
  await expect(editor.locator('#surcharge')).toHaveValue('3');
  await expect(editor.getByTestId('editor-surcharge')).toHaveText('$9.00');
  await expect(editor.getByTestId('editor-total')).toHaveText('$330.63');
  // Deposit popup defaults to 50% of the total
  await expect(editor.locator('#deposit')).toHaveValue('50');
  await expect(editor.getByTestId('editor-deposit')).toHaveText('$165.32');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/media\/billing\/estimates\/[0-9a-f-]{36}/);
  return page.url().split('/').pop()!.split('?')[0]!;
}

test('billing: estimate → deposit by card → work order → invoice → paid → refund', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const email = `jane.harbor.${stamp}@example.test`;
  await login(page);

  const customerId = await addCustomer(page, `Jane Harbor ${stamp}`, email);
  // Boat on file
  await page.getByText('Add a boat or aircraft').click();
  await page.locator('#craft-name').fill('Blue Heron');
  await page.locator('#make').fill('Sea Ray');
  await page.locator('#model').fill('Sundancer 320');
  await page.locator('#year').fill('2019');
  await page.locator('#length_ft').fill('32');
  await page.locator('#location').fill('Bahia Mar, slip 14');
  await page.getByRole('button', { name: 'Save boat / aircraft' }).click();
  await expect(page.getByText('Blue Heron')).toBeVisible();

  const estimateId = await draftEstimate(
    page,
    customerId,
    'Hull compound, polish and ceramic coat',
    'Blue Heron',
  );

  // Deposit popup: 0 / 25 / 35 / 50 / 100 % or fixed
  await expect(page.locator('#deposit option')).toHaveText([
    'No deposit',
    '25%',
    '35%',
    '50%',
    '100%',
    'Fixed amount…',
  ]);

  // Send (owner) — email stays in test mode
  await page.getByTestId('send-estimate').click();
  await expect(page.getByTestId('flash-ok')).toContainText('test mode');
  await expect(page.getByTestId('status').first()).toHaveText('sent');

  const estMail = await findMail(email, 'Estimate EST-');
  expect(estMail.attachments[0]?.filename).toMatch(/^EST-\d+\.pdf$/);
  expect(estMail.attachments[0]!.bytes).toBeGreaterThan(2000);
  expect(estMail.html).toContain('Review and accept estimate');
  expect(estMail.text).not.toContain('Pay deposit now:');
  const estimateViewUrl = linkAfter(estMail.text, 'Review and accept:');
  // Links emailed before the accept pop-up existed still work.
  const payDepositUrl = estimateViewUrl.replace(
    '/c/estimate/',
    '/c/pay/estimate/',
  );

  // Customer page: the surcharge is a line on the estimate itself
  await page.goto(estimateViewUrl);
  await expect(page.getByTestId('paper-surcharge')).toHaveText('$9.00');
  await expect(page.getByTestId('paper')).toContainText('Surcharge (3%)');
  await expect(page.getByTestId('customer-actions')).not.toContainText(
    'surcharge',
  );
  await expect(page.getByTestId('customer-actions')).toContainText(
    'the $165.32 deposit',
  );

  // Pay the deposit (local Stripe stand-in)
  await page.goto(payDepositUrl);
  await expect(page.getByTestId('fake-checkout')).toBeVisible();
  // Charged once: no second surcharge at checkout
  await expect(page.getByTestId('fake-amount')).toHaveText('$165.32');
  await expect(page.getByTestId('fake-surcharge')).toHaveCount(0);
  await expect(page.getByTestId('fake-total')).toHaveText('$165.32');
  await page.getByTestId('fake-pay').click();
  await expect(page.getByTestId('customer-paid')).toBeVisible();
  // Paying the deposit counted as accepting
  await expect(page.getByTestId('accepted-line')).toContainText(
    'deposit paid online',
  );
  await findMail(email, 'Payment received — deposit');

  // Staff: estimate accepted, work order created
  await page.goto(`/media/billing/estimates/${estimateId}`);
  await expect(page.getByTestId('status').first()).toHaveText('accepted');
  await expect(page.getByTestId('payments-table')).toContainText(
    'Card (Stripe)',
  );
  await page.getByTestId('work-order-link').click();
  await expect(
    page.getByRole('heading', { name: /Work order WO-\d+/ }),
  ).toBeVisible();

  // Invoice from the work order, deposit credited
  await page.getByTestId('create-invoice').click();
  await expect(page.getByTestId('flash-ok')).toContainText(
    'Deposits are credited',
  );
  const invoiceId = page.url().split('/').pop()!.split('?')[0]!;
  await answerPayment(page, 'Credit card', 'Zelle');
  await page.goto(`/media/billing/invoices/${invoiceId}?view=paper`);
  await expect(page.getByTestId('paper-surcharge')).toHaveText('$9.00');
  await expect(page.getByTestId('paper-total')).toHaveText('$330.63');
  await expect(page.getByTestId('paper-balance')).toHaveText('$165.31');
  await expect(page.getByTestId('paper')).toContainText(
    '2019 Sea Ray Sundancer 320',
  );

  await page.getByTestId('send-invoice').click();
  await expect(page.getByTestId('flash-ok')).toContainText('test mode');
  await expect(page.getByTestId('status').first()).toHaveText('partially paid');
  const invMail = await findMail(email, 'Invoice INV-');
  expect(invMail.attachments[0]?.filename).toMatch(/^INV-\d+\.pdf$/);
  const payUrl = linkAfter(invMail.text, 'Pay by card:');

  // Customer pays the balance by link
  await page.goto(payUrl);
  await expect(page.getByTestId('fake-amount')).toHaveText('$165.31');
  await expect(page.getByTestId('fake-surcharge')).toHaveCount(0);
  await expect(page.getByTestId('fake-total')).toHaveText('$165.31');
  await page.getByTestId('fake-pay').click();
  await expect(page.getByTestId('invoice-paid-banner')).toBeVisible();

  await page.goto(`/media/billing/invoices/${invoiceId}`);
  await expect(page.getByTestId('status').first()).toHaveText('paid');
  await expect(page.getByTestId('paper-balance')).toHaveText('$0.00');

  // Staff PDF
  const pdf = await request.get(`/media/billing/invoices/${invoiceId}/pdf`, {
    headers: {
      cookie: (await page.context().cookies())
        .map((c) => `${c.name}=${c.value}`)
        .join('; '),
    },
  });
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');

  // Refund the first card payment (deposit) in full → balance reopens
  const firstRefund = page
    .getByTestId('payments-table')
    .getByText('Refund', { exact: true })
    .first();
  await firstRefund.click();
  await page.getByRole('button', { name: 'Refund to card' }).first().click();
  await expect(page.getByTestId('flash-ok')).toContainText(
    'Test refund completed',
  );
  await expect(page.getByTestId('status').first()).toHaveText('partially paid');
  await expect(page.getByTestId('paper-balance')).toHaveText('$165.32');
});

test('billing: surcharge line is editable per document, 0% removes it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  await login(page);
  const customerId = await addCustomer(
    page,
    `Surcharge Edit ${stamp}`,
    `surcharge.edit.${stamp}@example.test`,
  );
  const estimateId = await draftEstimate(page, customerId, 'Gelcoat repair');

  // Edit the draft: 0% removes the line and the amount
  await page.goto(`/media/billing/estimates/${estimateId}`);
  const editor = page.getByTestId('estimate-editor');
  await editor.locator('#surcharge').fill('0');
  await expect(editor.getByTestId('editor-surcharge')).toHaveText('$0.00');
  await expect(editor.getByTestId('editor-total')).toHaveText('$321.00');
  await expect(editor.getByTestId('editor-deposit')).toHaveText('$160.50');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/ok=Saved/);
  await page.goto(`/media/billing/estimates/${estimateId}?view=paper`);
  await expect(page.getByTestId('paper-total')).toHaveText('$321.00');
  await expect(page.getByTestId('paper-surcharge')).toHaveCount(0);

  // A different percentage: 2.5% of 300 = 7.50; tax 7% of 307.50 = 21.53 → 329.03
  await page.goto(`/media/billing/estimates/${estimateId}`);
  await editor.locator('#surcharge').fill('2.5');
  await expect(editor.getByTestId('editor-surcharge')).toHaveText('$7.50');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/ok=Saved/);
  await page.goto(`/media/billing/estimates/${estimateId}?view=paper`);
  await expect(page.getByTestId('paper-surcharge')).toHaveText('$7.50');
  await expect(page.getByTestId('paper-total')).toHaveText('$329.03');
});

test('billing: customer accepts by typing their name', async ({ page }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const email = `click.accept.${stamp}@example.test`;
  await login(page);
  await page.goto('/media/billing/settings');
  await page.locator('#zelle_contact').fill('305-555-0100');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(page.getByTestId('flash-ok')).toBeVisible();
  const customerId = await addCustomer(page, `Click Accept ${stamp}`, email);
  const estimateId = await draftEstimate(page, customerId, 'Bottom paint');
  await page.getByTestId('send-estimate').click();
  await expect(page.getByTestId('flash-ok')).toBeVisible();
  const mail = await findMail(email, 'Estimate EST-');
  await page.goto(linkAfter(mail.text, 'Review and accept:'));
  await page.getByTestId('accept-estimate').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('accept-deposit')).toHaveText('$165.32');
  await dialog.locator('#name').fill('Click Accept Customer');
  await dialog.getByLabel(/I accept estimate/).check();
  // The browser will not submit until a way to pay is chosen.
  await dialog.getByTestId('confirm-accept').click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/^Zelle/).check();
  await shot(page, 'accept-1-dialog');
  await page.setViewportSize({ width: 375, height: 700 });
  await shot(page, 'accept-2-dialog-phone');
  await page.setViewportSize({ width: 1280, height: 720 });
  await dialog.getByTestId('confirm-accept').click();
  await expect(page.getByTestId('accepted-line')).toContainText(
    'Accepted by Click Accept Customer',
  );
  await expect(page.getByTestId('deposit-zelle')).toContainText('your choice');
  await expect(page.getByTestId('deposit-zelle')).toContainText('$165.32');
  await expect(page.getByTestId('deposit-zelle')).toContainText('305-555-0100');
  await shot(page, 'accept-3-customer-zelle');
  await page.goto(`/media/billing/estimates/${estimateId}`);
  await expect(page.getByTestId('status').first()).toHaveText('accepted');
  await expect(page.getByTestId('work-order-link')).toBeVisible();
  // Staff see the choice; nothing counts as paid until it is recorded.
  await expect(page.getByTestId('deposit-choice')).toContainText('Zelle');
  await expect(page.locator('#pay-method')).toHaveValue('zelle');
  await shot(page, 'accept-4-staff');
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByTestId('payments-table')).toContainText('$165.32');
  await expect(page.getByTestId('deposit-choice')).toHaveCount(0);

  // Card: accepting goes straight to the card page. Leaving it keeps the
  // estimate accepted, with every way to pay still on offer.
  await draftEstimate(page, customerId, 'Topside paint');
  await page.getByTestId('send-estimate').click();
  await expect(page.getByTestId('flash-ok')).toBeVisible();
  const view = await page
    .locator('input[readonly][value*="/c/estimate/"]')
    .first()
    .inputValue();
  await page.goto(new URL(view).pathname);
  await page.getByTestId('accept-estimate').click();
  await dialog.locator('#name').fill('Card Customer');
  await dialog.getByLabel(/^Credit card/).check();
  await dialog.getByLabel(/I accept estimate/).check();
  await dialog.getByTestId('confirm-accept').click();
  await expect(page.getByTestId('fake-total')).toHaveText('$165.32');
  await page.goto(new URL(view).pathname);
  await expect(page.getByTestId('accepted-line')).toContainText(
    'Card Customer',
  );
  await expect(page.getByTestId('deposit-wire')).toContainText('Call');
  await page.getByTestId('pay-deposit').click();
  await page.getByTestId('fake-pay').click();
  await expect(page.getByTestId('customer-paid')).toBeVisible();
  await expect(page.getByTestId('deposit-actions')).toHaveCount(0);
});

test('billing: customer links reject bad tokens', async ({ request }) => {
  const res = await request.get(`/c/estimate/${'0'.repeat(64)}`);
  expect(res.status()).toBe(404);
  const bad = await request.get('/c/invoice/not-a-token');
  expect(bad.status()).toBe(404);
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/Disallow:\s*\/c\//);
});

// ── Invoice staff: own documents only, per-operation access requests ──────

const SESSION_SECRET =
  process.env.MEDIA_INTELLIGENCE_SESSION_SECRET ??
  'e2e-media-session-secret-32ch!';
const SHOTS = process.env.BILLING_SHOTS_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS)
    await page.screenshot({
      path: path.join(SHOTS, `${name}.png`),
      fullPage: true,
    });
}

/** Signed session for a billing-only user (same format the app issues). */
async function staffToken(id: string): Promise<string> {
  const { createHmac, randomBytes } = await import('node:crypto');
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({
      id,
      role: 'invoice_staff',
      roles: ['invoice_staff'],
      iat: now,
      exp: now + 3600,
      nonce: randomBytes(12).toString('hex'),
    }),
    'utf8',
  ).toString('base64url');
  const sig = createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

async function findMailBySubject(
  subjectStart: string,
  after: number,
): Promise<OutboxMail> {
  for (let i = 0; i < 20; i++) {
    const files = await readdir(OUTBOX).catch(() => [] as string[]);
    for (const f of files
      .filter((x) => x.endsWith('.json'))
      .sort()
      .reverse()) {
      const full = path.join(OUTBOX, f);
      const { mtimeMs } = await import('node:fs/promises').then((m) =>
        m.stat(full),
      );
      if (mtimeMs < after) continue;
      const m = JSON.parse(await readFile(full, 'utf8')) as OutboxMail;
      if (m.subject.startsWith(subjectStart)) return m;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No test-mode email "${subjectStart}" in ${OUTBOX}`);
}

/** Answers the two questions an invoice needs before it can be sent. */
async function answerPayment(page: Page, ...methods: string[]) {
  const panel = page.getByTestId('invoice-payment');
  for (const m of methods) await panel.getByLabel(m, { exact: true }).check();
  await panel.getByLabel(/^No, the full amount/).check();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/ok=Saved/);
}

async function fillOneLine(
  page: Page,
  kind: 'estimate' | 'invoice',
  price: string,
) {
  const editor = page.getByTestId(`${kind}-editor`);
  await editor.locator('#title').fill(`Staff ${kind}`);
  await editor.getByLabel('Line 1 type').selectOption('other');
  await editor.getByLabel('Line 1 description').fill('Gelcoat repair');
  await editor.getByLabel('Line 1 quantity').fill('2');
  await editor.getByLabel('Line 1 price').fill(price);
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/media/billing/${kind}s/[0-9a-f-]{36}`),
  );
  return page.url().split('/').pop()!.split('?')[0]!;
}

test('billing: invoice staff sees own work only, asks for access, approver approves by email link', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  const ownerCustomer = `Marina Owner ${stamp}`;

  // Owner adds a customer and an invoice the staff member must not see.
  await login(page);
  const ownerCustomerId = await addCustomer(
    page,
    ownerCustomer,
    `marina.${stamp}@example.test`,
  );
  await page.goto(`/media/billing/invoices/new?customer=${ownerCustomerId}`);
  const ownerInvoiceId = await fillOneLine(page, 'invoice', '75');

  // Staff session (billing only).
  const staff = await browser.newContext({ baseURL });
  const url = new URL(baseURL!);
  await staff.addCookies([
    {
      name: 'bcs_media_session',
      value: await staffToken(`staff-e2e-${stamp}`),
      domain: url.hostname,
      path: '/media',
    },
  ]);
  const sp = await staff.newPage();

  // Media pages send billing-only users to billing.
  await sp.goto('/media');
  await expect(sp).toHaveURL(/\/media\/billing$/);
  // Direct URL to someone else's invoice: not found.
  const res = await sp.goto(`/media/billing/invoices/${ownerInvoiceId}`);
  expect(res?.status()).toBe(404);
  const pdf = await sp.request.get(
    `/media/billing/invoices/${ownerInvoiceId}/pdf`,
  );
  expect(pdf.status()).toBe(404);
  await sp.goto('/media/billing/invoices');
  await expect(sp.locator('body')).not.toContainText(ownerCustomer);
  await sp.goto('/media/billing/customers');
  await expect(sp.locator('body')).not.toContainText(ownerCustomer);

  // Search shows the other customer's name only, with "Request access".
  await sp.goto('/media/billing/invoices/new');
  await sp.getByTestId('customer-search').fill(`Marina Owner ${stamp}`);
  const results = sp.getByTestId('customer-results');
  await expect(results).toContainText(ownerCustomer);
  await expect(results).not.toContainText(`marina.${stamp}@example.test`);
  await expect(results).not.toContainText('954-555-0142');
  // Searching by the phone number finds nothing for a customer they do not own.
  await shot(sp, 'access-1-staff-search-limited');
  await results.getByRole('button', { name: 'Request access' }).click();
  await sp
    .locator('#access-note')
    .fill('Customer called, needs bottom paint quote');
  const before = Date.now() - 1000;
  await sp.getByTestId('send-access-request').click();
  await expect(sp.getByTestId('access-request-sent')).toContainText('Request');
  await shot(sp, 'access-2-staff-request-sent');

  // Email to approvers with Approve / Deny links.
  const mail = await findMailBySubject(
    `Access request: ${ownerCustomer}`,
    before,
  );
  expect(mail.text).toContain('Customer called, needs bottom paint quote');
  const approveUrl = linkAfter(mail.text, 'Approve:');
  expect(linkAfter(mail.text, 'Deny:')).toContain('a=deny');

  // Staff cannot use the approval link.
  await sp.goto(approveUrl);
  await expect(sp.getByTestId('decide-forbidden')).toBeVisible();

  // Owner sees it in Pending requests, opens the email link, confirms.
  await page.goto('/media/billing');
  await expect(page.getByTestId('access-requests')).toContainText(
    ownerCustomer,
  );
  await shot(page, 'access-3-owner-pending-requests');
  await page.goto(approveUrl);
  await expect(page.getByTestId('decide-summary')).toContainText(ownerCustomer);
  await shot(page, 'access-4-owner-confirm-from-email');
  await page.getByTestId('confirm-decision').click();
  await expect(page.getByTestId('flash-ok')).toContainText('approved');
  // The same link cannot be used again.
  await page.goto(approveUrl);
  await expect(page.getByTestId('decide-closed')).toBeVisible();

  // Staff: one invoice for that customer, then the approval is used up.
  await sp.goto('/media/billing');
  await expect(sp.getByTestId('request-status').first()).toHaveText('approved');
  await shot(sp, 'access-5-staff-approved');
  await sp.goto('/media/billing/invoices/new');
  await sp.getByTestId('customer-search').fill(`Marina Owner ${stamp}`);
  await sp
    .getByTestId('customer-results')
    .getByRole('button', { name: new RegExp(`^${ownerCustomer}`) })
    .click();
  await expect(sp.getByTestId('customer-card-name')).toHaveText(ownerCustomer);
  const staffInvoiceId = await fillOneLine(sp, 'invoice', '60');
  await expect(sp.getByTestId('invoice-editor')).toBeVisible();
  await sp.goto('/media/billing/invoices/new');
  await sp.getByTestId('customer-search').fill(`Marina Owner ${stamp}`);
  await expect(
    sp
      .getByTestId('customer-results')
      .getByRole('button', { name: 'Request access' }),
  ).toBeVisible();
  await sp.goto('/media/billing');
  await expect(sp.getByTestId('request-status').first()).toHaveText('used');

  // Staff: send own invoice, record a Zelle payment; no refund control.
  await sp.goto(`/media/billing/invoices/${staffInvoiceId}`);
  await answerPayment(sp, 'Zelle');
  await sp.getByTestId('send-invoice').click();
  await expect(sp.getByTestId('status').first()).toHaveText('sent');
  await expect(sp.locator('#pay-method option')).toHaveText([
    'Check',
    'Zelle',
    'Bank wire',
    'Cash',
  ]);
  await sp.locator('#pay-method').selectOption('zelle');
  await sp.locator('#pay-amount').fill('20');
  await sp.getByRole('button', { name: /Record payment/ }).click();
  await expect(sp.getByTestId('payments-table')).toContainText('Zelle');
  await expect(sp.getByRole('button', { name: /refund/i })).toHaveCount(0);
  await expect(sp.getByRole('button', { name: 'Void invoice' })).toHaveCount(0);

  // Staff: new customer typed into the editor is saved; estimate → invoice.
  await sp.goto('/media/billing/estimates/new');
  await sp.getByTestId('customer-search').fill(`Staff Walk-in ${stamp}`);
  await sp.getByRole('button', { name: /New customer/ }).click();
  await sp.locator('#new-phone').fill('786-555-0199');
  await sp.getByRole('button', { name: 'Save customer' }).click();
  await expect(sp.getByTestId('customer-card-name')).toHaveText(
    `Staff Walk-in ${stamp}`,
  );
  const estId = await fillOneLine(sp, 'estimate', '100');
  await sp.goto(`/media/billing/estimates/${estId}?view=paper`);
  await sp.getByTestId('convert-to-invoice').click();
  // The customer never accepted, so the form asks who agreed.
  await expect(sp.getByTestId('convert-confirm')).toContainText(
    'never emailed',
  );
  await sp.getByTestId('convert-confirmed').click();
  await expect(sp).toHaveURL(/\/media\/billing\/invoices\/[0-9a-f-]{36}/);
  await expect(sp.getByTestId('flash-ok')).toContainText(
    'created from the estimate',
  );
  await shot(sp, 'access-6-staff-converted-invoice');
  await sp.goto(`/media/billing/estimates/${estId}`);
  await expect(sp.getByTestId('open-invoice')).toBeVisible();
  await expect(sp.getByTestId('convert-to-invoice')).toHaveCount(0);

  // Owner sees the staff member's documents.
  await page.goto(`/media/billing/invoices/${staffInvoiceId}`);
  await expect(page.getByTestId('status').first()).toHaveText('partially paid');
  await staff.close();
});

test('billing: supplies catalog, hourly labor, staff sets rates, customer sees no hours/rate/cost', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  const sku = `CER-${stamp}`;

  // Owner: supplier + catalog item (cost 10, default markup 30% → sell 13.00).
  await login(page);
  await page.goto('/media/billing/supplies');
  await page.getByLabel('Supplier name').fill(`West Marine ${stamp}`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('flash-ok')).toContainText('Supplier added');
  await page.locator('#sku').fill(sku);
  await page.getByLabel('Other unit').check();
  await page.locator('#unit').fill('kit');
  await page
    .locator('#supply-description')
    .fill(`Ceramic coating kit ${stamp}`);
  await page
    .locator('#supplier_id')
    .selectOption({ label: `West Marine ${stamp}` });
  await page.locator('#unit_cost').fill('10');
  await page.getByRole('button', { name: 'Add supply' }).click();
  await expect(page.getByTestId('supplies-table')).toContainText(sku);
  await expect(page.getByTestId('supplies-table')).toContainText('$13.00');
  await shot(page, 'supplies-1-owner-catalog');

  // Staff session.
  const staff = await browser.newContext({ baseURL });
  const url = new URL(baseURL!);
  await staff.addCookies([
    {
      name: 'bcs_media_session',
      value: await staffToken(`staff-sup-${stamp}`),
      domain: url.hostname,
      path: '/media',
    },
  ]);
  const sp = await staff.newPage();
  expect((await sp.goto('/media/billing/supplies'))?.status()).toBe(404);
  expect((await sp.goto('/media/billing/settings'))?.status()).toBe(404);
  await sp.goto('/media/billing/estimates/new');
  await expect(
    sp.getByRole('navigation', { name: 'Billing' }),
  ).not.toContainText('Supplies');

  await sp.getByTestId('customer-search').fill(`Labor Customer ${stamp}`);
  await sp.getByRole('button', { name: /New customer/ }).click();
  await sp.locator('#new-email').fill(`labor.${stamp}@example.test`);
  await sp.getByRole('button', { name: 'Save customer' }).click();
  const editor = sp.getByTestId('estimate-editor');
  await expect(sp.getByTestId('customer-card-name')).toHaveText(
    `Labor Customer ${stamp}`,
  );
  // Defaults: $130/hour and 0% tax. Staff can change both on this document.
  await expect(editor.locator('#labor-rate')).toHaveValue('130');
  await expect(editor.locator('#tax')).toHaveValue('0');
  await editor.locator('#tax').fill('7');
  await editor.locator('#title').fill('Hull compound and ceramic');
  await editor
    .getByLabel('Line 1 description')
    .fill('Compound and polish hull');
  await editor.getByLabel('Line 1 quantity').fill('6.5');
  // The line follows the document rate, and can also be priced on its own.
  await editor.locator('#labor-rate').fill('150');
  await expect(editor.getByLabel('Line 1 price')).toHaveValue('150');
  await editor.getByLabel('Line 1 price').fill('130');
  // Add a supply from the catalog: cost and markup show, supplier does not.
  await editor.getByTestId('add-supply').click();
  await editor.getByLabel('Search supplies').fill(sku);
  await editor
    .getByTestId('supply-picker')
    .getByRole('button', { name: new RegExp(`Ceramic coating kit ${stamp}`) })
    .click();
  await expect(editor.getByLabel('Line 2 price')).toHaveValue('13.00');
  await expect(editor.getByTestId('supply-cost')).toContainText('$10.00');
  await editor.getByLabel('Line 2 markup').fill('100');
  await expect(editor.getByLabel('Line 2 price')).toHaveValue('20.00');
  await editor.getByLabel('Line 2 markup').fill('30');
  await expect(editor).not.toContainText('West Marine');
  // 845 labor + 13 supplies = 858; surcharge 25.74; tax 7% of 883.74 = 61.86; total 945.60
  await expect(editor.getByTestId('editor-labor')).toHaveText('$845.00');
  await expect(editor.getByTestId('editor-supplies')).toHaveText('$13.00');
  await expect(editor.getByTestId('editor-surcharge')).toHaveText('$25.74');
  await expect(editor.getByTestId('editor-tax')).toHaveText('$61.86');
  await expect(editor.getByTestId('editor-total')).toHaveText('$945.60');
  await shot(sp, 'supplies-2-staff-estimate-editor');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(sp).toHaveURL(/\/media\/billing\/estimates\/[0-9a-f-]{36}/);
  const estId = sp.url().split('/').pop()!.split('?')[0]!;
  await expect(sp.getByTestId('editor-total')).toHaveText('$945.60');
  // Rates survive the save; clearing the tax field means 0%.
  await expect(editor.locator('#labor-rate')).toHaveValue('150');
  await expect(editor.getByLabel('Line 1 price')).toHaveValue('130');
  await expect(editor.getByLabel('Line 2 markup')).toHaveValue('30');
  await editor.locator('#tax').fill('');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(sp).toHaveURL(/ok=Saved/);
  await sp.goto(`/media/billing/estimates/${estId}`);
  await expect(editor.locator('#tax')).toHaveValue('0');
  await expect(editor.getByTestId('editor-total')).toHaveText('$883.74');
  await editor.locator('#tax').fill('7');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(sp).toHaveURL(/ok=Saved/);
  // A returning customer taxed at 7% before still starts at 0%.
  await sp.goto('/media/billing/invoices/new');
  await sp.getByTestId('customer-search').fill(`Labor Customer ${stamp}`);
  await sp
    .getByRole('button', { name: new RegExp(`Labor Customer ${stamp}`) })
    .first()
    .click();
  await expect(sp.getByTestId('reuse-note')).toContainText('Surcharge 3%');
  const invEditor = sp.getByTestId('invoice-editor');
  await expect(invEditor.locator('#tax')).toHaveValue('0');
  // Removing the only line starts a new one at the document's labor rate.
  await invEditor.getByLabel('Remove line 1').click();
  await expect(invEditor.getByLabel('Line 1 price')).toHaveValue('130');
  await invEditor.getByLabel('Line 1 description').fill('Wash');
  // Numbers the server would read differently are refused, not saved as $0.
  await invEditor.getByLabel('Line 1 price').fill('1,200');
  await invEditor.getByRole('button', { name: 'Save draft' }).click();
  await expect(invEditor).toContainText('Line 1: price must be a plain number');
  await invEditor.getByLabel('Line 1 price').fill('1200');
  await invEditor.getByLabel('Line 1 quantity').fill('');
  await invEditor.getByRole('button', { name: 'Save draft' }).click();
  await expect(invEditor).toContainText('Line 1: enter a quantity above 0');
  await expect(sp).toHaveURL(/invoices\/new/);

  // Staff sends; the customer page shows job totals, never hours/rate/cost.
  await sp.goto(`/media/billing/estimates/${estId}?view=paper`);
  await sp.getByTestId('send-estimate').click();
  await expect(sp.getByTestId('status').first()).toHaveText('sent');
  await expect(sp.getByTestId('margin-panel')).toHaveCount(0);
  const publicUrl = await sp.getByTestId('estimate-public-url').inputValue();
  await staff.close();

  await page.goto(publicUrl);
  const paper = page.getByTestId('paper');
  await expect(paper).toContainText('Compound and polish hull');
  await expect(paper).toContainText('$845.00');
  await expect(page.getByTestId('paper-total')).toHaveText('$945.60');
  await expect(page.getByTestId('paper-tax')).toHaveText('$61.86');
  const visible = await page.locator('body').innerText();
  for (const leak of [
    '6.5',
    '$130',
    '130.00',
    'West Marine',
    '$10.00',
    'markup',
    sku,
  ]) {
    expect(visible, `customer page shows "${leak}"`).not.toContain(leak);
  }
  const html = await (await page.request.get(publicUrl)).text();
  expect(html).not.toMatch(/quantity\\?":\s*6\.5/);
  expect(html).not.toMatch(/unit_price\\?":\s*130/);
  expect(html).not.toMatch(/labor_rate\\?":\s*[1-9]/);
  expect(html).not.toMatch(/unit_cost|markup_percent|West Marine/);
  await shot(page, 'supplies-3-customer-page');
  // The header band and the line amounts fit a phone screen.
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await page.evaluate(() => {
      const paper = document.querySelector('[data-testid="paper"]')!;
      const band = paper.querySelector('header')!;
      return (
        document.documentElement.scrollWidth <= window.innerWidth &&
        band.scrollWidth <= band.clientWidth &&
        band.getBoundingClientRect().right <=
          paper.getBoundingClientRect().right
      );
    }),
  ).toBe(true);
  await shot(page, 'supplies-3-customer-phone');
  await page.setViewportSize({ width: 1280, height: 720 });
  if (SHOTS) {
    await page.pdf({
      path: path.join(SHOTS, 'supplies-3-customer-print.pdf'),
      format: 'Letter',
    });
  }
  const pdf = await page.request.get(`${publicUrl}/pdf`);
  expect(pdf.status()).toBe(200);
  if (SHOTS) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      path.join(SHOTS, 'supplies-4-customer.pdf'),
      await pdf.body(),
    );
  }

  // A catalog cost change never reaches a draft, even when it is saved twice
  // without reloading the page.
  await page.goto('/media/billing/estimates/new');
  await page.getByTestId('customer-search').fill(`Labor Customer ${stamp}`);
  await page
    .getByRole('button', { name: new RegExp(`Labor Customer ${stamp}`) })
    .first()
    .click();
  const own = page.getByTestId('estimate-editor');
  await own.getByTestId('add-supply').click();
  await own.getByLabel('Search supplies').fill(sku);
  await own
    .getByTestId('supply-picker')
    .getByRole('button', { name: new RegExp(`Ceramic coating kit ${stamp}`) })
    .click();
  await expect(own.getByLabel('Line 1 price')).toHaveValue('13.00');
  await own.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/estimates\/[0-9a-f-]{36}/);
  const draftUrl = page.url().split('?')[0]!;
  await page.goto('/media/billing/supplies');
  await page
    .getByTestId('supplies-table')
    .getByRole('row', { name: new RegExp(sku) })
    .getByRole('link', { name: 'Edit' })
    .click();
  await expect(page.locator('#unit_cost')).toHaveValue(/^10/);
  await page.locator('#unit_cost').fill('12');
  await page.getByRole('button', { name: /Save/ }).click();
  await expect(page.getByTestId('supplies-table')).toContainText('$15.60');
  await page.goto(draftUrl);
  for (const title of ['First save', 'Second save']) {
    const saved = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().includes('/estimates/'),
    );
    await own.locator('#title').fill(title);
    await own.getByRole('button', { name: 'Save draft' }).click();
    await saved;
    await expect(page).toHaveURL(/ok=Saved/);
    await page.waitForLoadState('networkidle');
  }
  await page.goto(draftUrl);
  await expect(own.locator('#title')).toHaveValue('Second save');
  await expect(own.getByLabel('Line 1 price')).toHaveValue('13.00');

  // Owner sees the margin (cost 10 vs sell 13).
  await page.goto(`/media/billing/estimates/${estId}`);
  await expect(page.getByTestId('margin-amount')).toContainText('$3.00');
  await shot(page, 'supplies-5-owner-margin');
});

test('billing: new supply and supplier inside the form, box or per unit, copy, accepted estimate still sends', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const email = `box.${stamp}@example.test`;
  await login(page);
  const staff = await browser.newContext({ baseURL });
  await staff.addCookies([
    {
      name: 'bcs_media_session',
      value: await staffToken(`staff-box-${stamp}`),
      domain: new URL(baseURL!).hostname,
      path: '/media',
    },
  ]);
  const sp = await staff.newPage();
  await sp.goto('/media/billing/estimates/new');
  await sp.getByTestId('customer-search').fill(`Box Customer ${stamp}`);
  await sp.getByRole('button', { name: /New customer/ }).click();
  await sp.locator('#new-email').fill(email);
  await sp.getByRole('button', { name: 'Save customer' }).click();
  const est = sp.getByTestId('estimate-editor');
  await est.locator('#title').fill('Box job');

  // Crew member adds a boxed supply and its supplier without leaving the form.
  await est.getByTestId('add-supply').click();
  await est.getByTestId('open-new-supply').click();
  const form = est.getByTestId('new-supply');
  await form.locator('#supply-description').fill(`Nitrile gloves ${stamp}`);
  await form.locator('#supplier_id').selectOption('new');
  await form.locator('#new_supplier').fill(`Glove Depot ${stamp}`);
  await form.getByLabel('Box', { exact: true }).check();
  await form.locator('#unit_cost').fill('80');
  await form.locator('#units_per_box').fill('2.5');
  await form.getByRole('button', { name: 'Save and add' }).click();
  await expect(form.getByRole('alert')).toContainText('whole number');
  await form.locator('#units_per_box').fill('50');
  await expect(form.getByTestId('supply-preview')).toContainText(
    '$104.00 per box, or $2.08 per unit',
  );
  await shot(sp, 'box-1-new-supply');
  await form.getByRole('button', { name: 'Save and add' }).click();
  await expect(est.locator('#title')).toHaveValue('Box job');
  await expect(est.getByLabel('Line 1 price')).toHaveValue('104.00');
  await est.getByLabel('Line 1 charge by').selectOption('unit');
  await expect(est.getByLabel('Line 1 price')).toHaveValue('2.08');
  await expect(est.getByLabel('Line 1 unit', { exact: true })).toHaveValue(
    'ea',
  );
  await est.getByLabel('Line 1 quantity').fill('10');
  await est.locator('#surcharge').fill('0');
  await expect(est.getByTestId('editor-total')).toHaveText('$20.80');
  await shot(sp, 'box-2-per-unit');
  await est.getByRole('button', { name: 'Save draft' }).click();
  await expect(sp).toHaveURL(/estimates\/[0-9a-f-]{36}/);
  const estId = sp.url().split('/').pop()!.split('?')[0]!;
  await expect(est.getByLabel('Line 1 charge by')).toHaveValue('unit');
  await expect(est.getByLabel('Line 1 units per box')).toHaveValue('50');

  // Not agreed yet: nothing changes. Agreed: invoice, and it can still be sent.
  await sp.getByTestId('convert-to-invoice').click();
  await sp.getByRole('link', { name: 'Not yet' }).click();
  await expect(sp.getByTestId('status').first()).toHaveText('draft');
  await sp.getByTestId('convert-to-invoice').click();
  await shot(sp, 'box-3-confirm');
  await sp.getByTestId('convert-confirmed').click();
  await expect(sp).toHaveURL(/invoices\/[0-9a-f-]{36}/);
  const invId = sp.url().split('/').pop()!.split('?')[0]!;
  await sp.goto(`/media/billing/estimates/${estId}`);
  await expect(sp.getByTestId('send-estimate')).toHaveText(
    'Email a copy to customer',
  );
  await sp.getByTestId('send-estimate').click();
  await expect(sp.getByTestId('flash-ok')).toBeVisible();
  await expect(sp.getByTestId('status').first()).toHaveText('accepted');
  const mail = await findMail(email, 'Estimate');
  expect(mail.text).toContain('already accepted');
  expect(mail.text).not.toContain('Pay deposit');
  const customerUrl = linkAfter(mail.text, 'View: ');
  await sp.goto(new URL(customerUrl).pathname);
  await expect(sp.getByTestId('pay-deposit')).toHaveCount(0);
  await expect(sp.locator('body')).not.toContainText('Glove Depot');

  // Owner raises the cost; a copy of the old invoice uses today's cost.
  await page.goto('/media/billing/supplies');
  await page
    .getByRole('row', { name: new RegExp(`Nitrile gloves ${stamp}`) })
    .getByRole('link', { name: 'Edit' })
    .click();
  await page.locator('#unit_cost').fill('100');
  await page.getByRole('button', { name: 'Save supply' }).click();
  await expect(page.getByTestId('flash-ok')).toBeVisible();
  await sp.goto('/media/billing/estimates/new');
  await sp.locator('#from').selectOption(`invoice:${invId}`);
  await sp.getByRole('button', { name: 'Fill in the form' }).click();
  await expect(sp.getByTestId('copy-note')).toContainText(
    "1 supply cost updated to today's",
  );
  await expect(est.locator('#title')).toHaveValue('Box job');
  await expect(sp.getByTestId('customer-card-name')).toHaveText(
    `Box Customer ${stamp}`,
  );
  await expect(est.getByLabel('Line 1 quantity')).toHaveValue('10');
  await expect(est.getByLabel('Line 1 price')).toHaveValue('2.60');
  await expect(est.locator('#tax')).toHaveValue('0');
  await shot(sp, 'box-4-copy');
  await est.getByLabel('Line 1 quantity').fill('5');
  await est.getByRole('button', { name: 'Save draft' }).click();
  await expect(sp).toHaveURL(/estimates\/[0-9a-f-]{36}/);
  expect(sp.url()).not.toContain(estId);
  await expect(est.getByTestId('editor-total')).toHaveText('$13.00');

  // Copy menu on a saved document; someone else's document cannot be copied.
  await sp.getByTestId('copy-menu').locator('summary').click();
  await sp.getByRole('link', { name: 'New invoice' }).click();
  await expect(
    sp.getByTestId('invoice-editor').getByLabel('Line 1 quantity'),
  ).toHaveValue('5');
  const other = await browser.newContext({ baseURL });
  await other.addCookies([
    {
      name: 'bcs_media_session',
      value: await staffToken(`staff-other-${stamp}`),
      domain: new URL(baseURL!).hostname,
      path: '/media',
    },
  ]);
  const op = await other.newPage();
  await op.goto(`/media/billing/invoices/new?from=invoice:${invId}`);
  await expect(op.getByTestId('invoice-editor')).toBeVisible();
  await expect(op.locator('body')).not.toContainText('Box job');
  await other.close();
  await staff.close();
});

test('billing: an invoice asks how it is paid and whether a deposit is due', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const email = `wire.${stamp}@example.test`;
  await login(page);
  const customerId = await addCustomer(page, `Wire Customer ${stamp}`, email);
  await page.goto(`/media/billing/invoices/new?customer=${customerId}`);
  const editor = page.getByTestId('invoice-editor');
  const panel = page.getByTestId('invoice-payment');
  const invoiceId = await fillOneLine(page, 'invoice', '500');
  await editor.locator('#tax').fill('0');

  // A draft saves without answers, but cannot be sent.
  await expect(page.getByTestId('payment-needed')).toBeVisible();
  await page.getByTestId('send-invoice').click();
  await expect(page.getByRole('alert').first()).toContainText(
    /choose how the customer can pay/i,
  );
  await expect(page.getByTestId('status').first()).toHaveText('draft');

  // The 3% surcharge follows the card choice.
  await editor.locator('#tax').fill('0');
  await expect(editor.locator('#surcharge')).toHaveValue('3');
  await panel.getByLabel('Bank wire').check();
  await expect(editor.locator('#surcharge')).toHaveValue('0');
  await panel.getByLabel('Credit card').check();
  await expect(editor.locator('#surcharge')).toHaveValue('3');
  await panel.getByLabel('Credit card').uncheck();
  await expect(editor.locator('#surcharge')).toHaveValue('0');

  // Deposit: 50% by a date before the invoice is due.
  await panel.getByLabel(/^Yes, ask for a deposit/).check();
  await expect(page.getByTestId('payment-needed')).toHaveCount(0);
  await panel.getByLabel('Deposit due by').fill('2099-01-01');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByTestId('editor-error')).toContainText(
    'cannot be due after',
  );
  await panel
    .getByLabel('Deposit due by')
    .fill(await editor.locator('#date').inputValue());
  await panel.locator('#inv-deposit').selectOption('50');
  await expect(page.getByTestId('invoice-deposit')).toHaveText('$500.00');
  await expect(page.getByTestId('invoice-rest')).toHaveText('$500.00');
  await shot(page, 'pay-1-editor');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/ok=Saved/);
  await page.getByTestId('send-invoice').click();
  await expect(page.getByTestId('status').first()).toHaveText('sent');
  await expect(page.getByTestId('paper-deposit-due')).toContainText('$500.00');

  // Customer: deposit and wire instructions, no card button or card link.
  const mail = await findMail(email, 'Invoice INV-');
  expect(mail.text).toContain('Bank wire: call');
  expect(mail.text).not.toContain('by card');
  const staffUrl = page.url();
  const view = linkAfter(mail.text, 'View invoice:');
  await page.goto(view);
  await expect(page.getByTestId('how-to-pay')).toContainText('Bank wire: call');
  await expect(page.getByTestId('customer-actions')).toHaveCount(0);
  await shot(page, 'pay-2-customer-wire');
  await page.goto(view.replace('/c/invoice/', '/c/pay/invoice/'));
  await expect(page.getByRole('alert').first()).toContainText(
    /does not take card payments/i,
  );

  // The wire arrives: the deposit is suggested, and the balance is left.
  await page.goto(staffUrl);
  await expect(page.locator('#pay-method')).toHaveValue('wire');
  await expect(page.locator('#pay-amount')).toHaveValue('500.00');
  await page.getByRole('button', { name: /Record payment/ }).click();
  await expect(page.getByTestId('payments-table')).toContainText('Bank wire');
  await expect(page.getByTestId('paper-deposit-due')).toHaveCount(0);
  await expect(page.getByTestId('paper-balance')).toHaveText('$500.00');

  // Copy it: same ways to pay, deposit asked again. This one takes a card.
  await page.goto(`/media/billing/invoices/new?from=invoice:${invoiceId}`);
  await expect(panel.getByLabel('Bank wire')).toBeChecked();
  await expect(panel.getByLabel(/^Yes, ask for a deposit/)).not.toBeChecked();
  await panel.getByLabel('Credit card').check();
  await panel.getByLabel(/^Yes, ask for a deposit/).check();
  await panel.locator('#inv-deposit').selectOption('fixed');
  await panel.getByLabel('Deposit amount').fill('200');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/invoices\/[0-9a-f-]{36}/);
  await page.getByTestId('send-invoice').click();
  await expect(page.getByTestId('status').first()).toHaveText('sent');
  const cardView = await page.getByTestId('invoice-public-url').inputValue();
  await page.goto(new URL(cardView).pathname);
  await shot(page, 'pay-3-customer-card');
  const depositLink = await page
    .getByTestId('pay-invoice-deposit')
    .getAttribute('href');
  await page.getByTestId('pay-invoice-deposit').click();
  await expect(page.getByTestId('fake-total')).toHaveText('$200.00');
  await page.getByTestId('fake-pay').click();
  await expect(page.getByTestId('customer-paid')).toBeVisible();
  await expect(page.getByTestId('paper-balance')).toHaveText('$830.00');
  // The emailed deposit link cannot charge the deposit twice.
  await page.goto(depositLink!);
  await expect(page.getByRole('alert').first()).toContainText(
    'already been received',
  );
});
