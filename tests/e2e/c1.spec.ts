import { test, expect, type Page } from '../../apps/web/tests/playwright.js';

async function createGroup(page: Page) {
  await page.goto('/');
  await page.getByLabel('Group name', { exact: true }).fill('Friends');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  for (const name of ['You', 'Karthik', 'Divya', 'Arun']) {
    await page.getByLabel('Member name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Add member', exact: true }).click();
    await expect(page.locator('.members li').filter({ hasText: name })).toBeVisible();
  }
}
async function fillDinner(page: Page) {
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Dinner');
  await page.getByLabel('Total (₹)', { exact: true }).fill('2400');
  await page.getByLabel('Paid by You (₹)', { exact: true }).fill('1500');
  await page.getByLabel('Paid by Karthik (₹)', { exact: true }).fill('900');
  await page.getByLabel('Exclude Arun', { exact: true }).check();
}
async function reviewDinner(page: Page) {
  await fillDinner(page);
  await page.getByRole('button', { name: 'Review expense', exact: true }).click();
  await expect(page.getByTestId('readback')).toHaveText('You paid ₹1,500, Karthik paid ₹900. 4 in the group, Arun left out. 3 share ₹2,400, ₹800 each. Save?');
}
async function saveDinner(page: Page) {
  await reviewDinner(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Group ledger', exact: true })).toBeVisible();
}
async function balancesAre(page: Page, values: string[]) {
  for (const [index, name] of ['You', 'Karthik', 'Divya', 'Arun'].entries()) {
    const row = page.getByTestId('balance-row').filter({ hasText: name });
    await expect(row.locator('.money')).toHaveText(values[index]!);
  }
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => void dialog.accept());
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persist', { value: async () => true, configurable: true });
    Object.defineProperty(window.speechSynthesis, 'getVoices', { value: () => [], configurable: true });
  });
});

test('golden form, undo, exact UPI settlement, and backup round trip', async ({ page }, info) => {
  test.skip(info.project.name !== '390x844', 'The full interaction flow is specified at 390x844.');
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await createGroup(page);
  await expect(page.locator('footer')).toContainText('Persistent storage granted.');
  await saveDinner(page);
  await balancesAre(page, ['+700.00', '+100.00', '-800.00', '0.00']);
  await page.getByRole('button', { name: 'Undo last expense', exact: true }).click();
  await balancesAre(page, ['0.00', '0.00', '0.00', '0.00']);
  await expect(page.locator('.ledger-entry')).toHaveCount(2);
  await saveDinner(page);
  await page.getByRole('button', { name: 'Who owes whom', exact: true }).click();
  await expect(page.getByText(/greedy heuristic/)).toBeVisible();
  await page.getByRole('button', { name: 'Settle Divya to You', exact: true }).click();
  await page.getByLabel('Payee UPI ID', { exact: true }).fill('you@upi');
  const href = await page.getByRole('link', { name: 'Pay with UPI', exact: true }).getAttribute('href');
  const uri = new URL(href!);
  expect(uri.protocol).toBe('upi:'); expect(uri.hostname).toBe('pay');
  expect(uri.searchParams.get('pa')).toBe('you@upi');
  expect(uri.searchParams.get('pn')).toBe('You');
  expect(uri.searchParams.get('am')).toBe('700.00');
  expect(uri.searchParams.get('cu')).toBe('INR');
  await expect(page.getByRole('img', { name: 'UPI payment QR', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mark paid', exact: true }).click();
  await balancesAre(page, ['0.00', '+100.00', '-100.00', '0.00']);
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup', exact: true }).click();
  const download = await downloadReady;
  const backupPath = info.outputPath('backup.json');
  await download.saveAs(backupPath);
  await page.getByLabel('Choose backup JSON', { exact: true }).setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from('[]') });
  await expect(page.getByText('Ready to import: empty.json', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replace with backup', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Export current data first', exact: true })).toBeVisible();
  await page.getByLabel('I understand this will replace all current data.', { exact: true }).check();
  await page.getByRole('button', { name: 'Replace with backup', exact: true }).click();
  await expect(page.getByText('Backup imported and balances verified.', { exact: true })).toBeVisible();
  await page.getByLabel('Choose backup JSON', { exact: true }).setInputFiles(backupPath);
  await expect(page.getByText('Ready to import: backup.json', { exact: true })).toBeVisible();
  await page.getByLabel('I understand this will replace all current data.', { exact: true }).check();
  await page.getByRole('button', { name: 'Replace with backup', exact: true }).click();
  await expect(page.getByText('Backup imported and balances verified.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await page.getByRole('button', { name: 'Open Friends', exact: true }).click();
  await balancesAre(page, ['0.00', '+100.00', '-100.00', '0.00']);
  await page.reload();
  await page.getByRole('button', { name: 'Open Friends', exact: true }).click();
  await balancesAre(page, ['0.00', '+100.00', '-100.00', '0.00']);
  expect(pageErrors).toEqual([]);
});

test('invalid backup changes no data and missing English voice shows text', async ({ page }) => {
  await createGroup(page); await reviewDinner(page);
  await page.getByRole('button', { name: 'Read aloud', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('No English voice is installed. The read-back text is shown below.');
  await expect(page.getByTestId('readback')).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Total (₹)', { exact: true })).toHaveValue('2400');
  await page.getByRole('button', { name: 'Review expense', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  await page.getByLabel('Choose backup JSON', { exact: true }).setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByText('Ready to import: bad.json', { exact: true })).toBeVisible();
  await page.getByLabel('I understand this will replace all current data.', { exact: true }).check();
  await page.getByRole('button', { name: 'Replace with backup', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This backup is invalid. Your current data has not changed.');
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await page.getByRole('button', { name: 'Open Friends', exact: true }).click();
  await balancesAre(page, ['+700.00', '+100.00', '-800.00', '0.00']);
});

test('screenshots of every C1 screen and design-rule checks', async ({ page }, info) => {
  async function shot(name: string) {
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('main')).not.toHaveAttribute('aria-busy', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const problems = await page.evaluate(() => Array.from(document.querySelectorAll('body *')).flatMap(node => {
      const css = getComputedStyle(node), failures: string[] = [];
      if (css.backgroundImage.includes('gradient')) failures.push('gradient');
      if (css.backdropFilter !== 'none' && css.backdropFilter !== '') failures.push('blur');
      if (css.boxShadow !== 'none' && !node.classList.contains('confirm-slip')) failures.push('shadow');
      if (node instanceof HTMLElement && node.matches('button, input:not([type=checkbox]), select, .button') && node.getBoundingClientRect().height < 48) failures.push('touch-target');
      return failures;
    }));
    expect(problems).toEqual([]);
    const path = info.outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    await info.attach(name, { path, contentType: 'image/png' });
  }
  await page.goto('/'); await expect(page.getByRole('heading', { name: 'Groups', exact: true })).toBeVisible(); await shot('groups');
  await createGroup(page); await shot('ledger-empty');
  await fillDinner(page); await shot('add-expense');
  await page.getByRole('button', { name: 'Review expense', exact: true }).click();
  await expect(page.getByTestId('readback')).toBeVisible(); await shot('confirm-slip');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Group ledger', exact: true })).toBeVisible(); await shot('ledger');
  await page.getByRole('button', { name: 'Who owes whom', exact: true }).click(); await shot('who-owes-whom');
  await page.getByRole('button', { name: 'Settle Divya to You', exact: true }).click();
  await page.getByLabel('Payee UPI ID', { exact: true }).fill('you@upi');
  await expect(page.getByRole('img', { name: 'UPI payment QR', exact: true })).toBeVisible(); await shot('settle');
  await page.getByRole('button', { name: 'Back to ledger', exact: true }).click();
  await page.getByRole('combobox', { name: 'Me', exact: true }).selectOption({ label: 'Divya' });
  await page.getByRole('button', { name: 'Why do I owe', exact: true }).click(); await shot('why-do-i-owe');
  await page.getByRole('button', { name: 'Personal tape', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Coffee'); await page.getByLabel('Amount (₹)', { exact: true }).fill('50');
  await page.getByRole('button', { name: 'Log personal expense', exact: true }).click();
  await expect(page.locator('.ruled-row').filter({ hasText: 'Coffee' })).toBeVisible(); await shot('personal-tape');
  await page.getByRole('button', { name: 'Backup', exact: true }).click(); await shot('backup');
});

test('production PWA reloads offline with saved balances', async ({ page, context }) => {
  await createGroup(page); await saveDinner(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Open Friends', exact: true }).click();
  await balancesAre(page, ['+700.00', '+100.00', '-800.00', '0.00']);
});
