import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

/*
 * Screenshot walkthrough of the billing screens for review. Skipped unless
 * BILLING_SCREENS_DIR is set, e.g.
 *   BILLING_SCREENS_DIR=/tmp/screens pnpm exec playwright test billing-screens
 */

const OUT = process.env.BILLING_SCREENS_DIR;
const ACCESS_SECRET =
  process.env.MEDIA_INTELLIGENCE_ACCESS_SECRET ??
  'e2e-media-access-secret-32ch!!';
const PORT = Number(process.env.PORT ?? 3000);
const OUTBOX =
  process.env.BILLING_EMAIL_OUTBOX_DIR ??
  path.join(os.tmpdir(), `bcs-billing-outbox-e2e-${PORT}`);

test.skip(!OUT, 'set BILLING_SCREENS_DIR to capture screenshots');

test('billing screens walkthrough', async ({ page, request }) => {
  test.setTimeout(120_000);
  await mkdir(OUT!, { recursive: true });
  await page.setViewportSize({ width: 1360, height: 900 });
  let n = 0;
  const shot = async (name: string) => {
    n += 1;
    await page.screenshot({
      path: path.join(OUT!, `${String(n).padStart(2, '0')}-${name}.png`),
      fullPage: true,
    });
  };

  await page.goto('/media/login');
  await page.getByTestId('media-access-secret').fill(ACCESS_SECRET);
  await page.getByTestId('media-login-submit').click();
  await expect(page.getByTestId('media-dashboard-stats')).toBeVisible({
    timeout: 15_000,
  });

  const stamp = Date.now();
  const email = `marina.lopez.${stamp}@example.test`;
  await page.goto('/media/billing/customers');
  await page.locator('#display_name').fill('Marina Lopez');
  await page.locator('#email').fill(email);
  await page.locator('#phone').fill('954-555-0177');
  await page.locator('#address_line1').fill('1500 Seabreeze Blvd');
  await page.locator('#city').fill('Fort Lauderdale');
  await page.locator('#state').fill('FL');
  await page.locator('#postal_code').fill('33316');
  await page.getByRole('button', { name: 'Add customer' }).click();
  await page.getByText('Add a boat or aircraft').click();
  await page.locator('#craft-name').fill('Second Wind');
  await page.locator('#make').fill('Boston Whaler');
  await page.locator('#model').fill('330 Outrage');
  await page.locator('#year').fill('2021');
  await page.locator('#length_ft').fill('33');
  await page.locator('#identifier').fill('BWCE1234K021');
  await page.locator('#location').fill('Pier 66 Marina');
  await page.getByRole('button', { name: 'Save boat / aircraft' }).click();
  await shot('customer');
  const customerId = page.url().split('/').pop()!.split('?')[0]!;

  await page.goto(`/media/billing/estimates/new?customer=${customerId}`);
  const editor = page.getByTestId('estimate-editor');
  const boat = await editor
    .locator('#craft option', { hasText: 'Second Wind' })
    .getAttribute('value');
  await editor.locator('#craft').selectOption(boat!);
  await editor
    .locator('#title')
    .fill('Hull and topsides: compound, polish, ceramic coat');
  const lines: [string, string, string, string, string, boolean][] = [
    ['Hull and topsides compound and polish', 'labor', '12', 'hr', '95', false],
    ['Ceramic coating, 2 layers', 'labor', '8', 'hr', '95', false],
    ['Ceramic coating kit (50 ml x 3)', 'materials', '3', 'ea', '140', true],
    ['Compounds, pads and masking', 'materials', '1', 'lot', '180', true],
  ];
  for (const [i, [d, k, q, u, p, tax]] of lines.entries()) {
    if (i > 0) await editor.getByRole('button', { name: '+ Add line' }).click();
    await editor.getByLabel(`Line ${i + 1} description`).fill(d);
    await editor.getByLabel(`Line ${i + 1} type`).selectOption(k);
    await editor.getByLabel(`Line ${i + 1} quantity`).fill(q);
    await editor.getByLabel(`Line ${i + 1} unit`).fill(u);
    await editor.getByLabel(`Line ${i + 1} price`).fill(p);
    if (!tax) await editor.getByLabel(`Line ${i + 1} taxable`).uncheck();
  }
  await editor
    .locator('#notes')
    .fill('Boat stays in the water at Pier 66. About 3 working days.');
  await shot('estimate-editor');
  await editor.locator('#deposit').focus();
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/estimates\/[0-9a-f-]{36}/);
  const estimateId = page.url().split('/').pop()!.split('?')[0]!;

  await page.getByTestId('send-estimate').click();
  await expect(page.getByTestId('flash-ok')).toContainText('marked sent');
  await shot('estimate-sent-staff');

  const files = await readdir(OUTBOX);
  const mails = await Promise.all(
    files
      .filter((f) => f.endsWith('.json'))
      .map(async (f) =>
        JSON.parse(await readFile(path.join(OUTBOX, f), 'utf8')),
      ),
  );
  const mail = mails.find(
    (m) => m.to === email && m.subject.startsWith('Estimate'),
  );
  await page.setContent(mail.html);
  await shot('estimate-email');
  const view = (mail.text as string)
    .split('\n')
    .find((l) => l.startsWith('Review and accept:'))!
    .slice(18)
    .trim();
  const pay = view.replace('/c/estimate/', '/c/pay/estimate/');

  await page.goto(view);
  await shot('customer-estimate');
  await page.goto(pay);
  await shot('checkout-test-standin');
  await page.getByTestId('fake-pay').click();
  await expect(page.getByTestId('customer-paid')).toBeVisible();
  await shot('customer-estimate-deposit-paid');

  await page.goto(`/media/billing/estimates/${estimateId}`);
  await page.getByTestId('work-order-link').click();
  await shot('work-order');
  await page.getByTestId('create-invoice').click();
  const invoiceId = page.url().split('/').pop()!.split('?')[0]!;
  await page.getByLabel('Credit card', { exact: true }).check();
  await page.getByLabel(/^No, the full amount/).check();
  await shot('invoice-draft-editor');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/ok=Saved/);
  await page.getByTestId('send-invoice').click();
  await expect(page.getByTestId('flash-ok')).toContainText('marked sent');
  await shot('invoice-sent-staff');

  const pdf = await request.get(`/media/billing/invoices/${invoiceId}/pdf`, {
    headers: {
      cookie: (await page.context().cookies())
        .map((c) => `${c.name}=${c.value}`)
        .join('; '),
    },
  });
  await writeFile(path.join(OUT!, 'invoice.pdf'), await pdf.body());
  const epdf = await request.get(`/media/billing/estimates/${estimateId}/pdf`, {
    headers: {
      cookie: (await page.context().cookies())
        .map((c) => `${c.name}=${c.value}`)
        .join('; '),
    },
  });
  await writeFile(path.join(OUT!, 'estimate.pdf'), await epdf.body());

  const invMails = (await readdir(OUTBOX)).filter((f) => f.endsWith('.json'));
  const all = await Promise.all(
    invMails.map(async (f) =>
      JSON.parse(await readFile(path.join(OUTBOX, f), 'utf8')),
    ),
  );
  const inv = all.find(
    (m) => m.to === email && m.subject.startsWith('Invoice'),
  );
  await page.setContent(inv.html);
  await shot('invoice-email');
  const invView = (inv.text as string)
    .split('\n')
    .find((l) => l.startsWith('View invoice:'))!
    .slice(13)
    .trim();
  await page.goto(invView);
  await shot('customer-invoice');

  await page.goto('/media/billing');
  await shot('overview');
  await page.goto('/media/billing/settings');
  await shot('settings');
});
