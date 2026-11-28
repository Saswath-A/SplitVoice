import { test, expect, type Page } from '../../apps/web/tests/playwright.js';
import { readFile } from 'node:fs/promises';
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persist', { value: async () => true, configurable: true });
    Object.defineProperty(window.speechSynthesis, 'getVoices', { value: () => [], configurable: true });
  });
});
test('missing active group asks for context without creating records', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('command-input').fill('Show expenses');
  await page.getByRole('button', { name:'Review command', exact:true }).click();
  await expect(page.getByTestId('command-result')).toContainText('Open a group first.');
  await expect(page.getByRole('button', { name:'Confirm action', exact:true })).toHaveCount(0);
  await expect(page.locator('.group-row')).toHaveCount(0);
});
async function command(page: Page, input: string, confirm = false) {
  await page.getByTestId('command-input').fill(input);
  await page.getByRole('button', { name: 'Review command', exact: true }).click();
  if (confirm) { await expect(page.getByRole('button', { name: 'Confirm action', exact: true })).toBeVisible(); await page.getByRole('button', { name: 'Confirm action', exact: true }).click(); }
}
async function setup(page: Page) {
  await page.goto('/');
  await page.getByLabel('Group name', { exact: true }).fill('Command friends');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  for (const name of ['You','Rahul','Arun']) {
    await page.getByLabel('Member name', { exact: true }).fill(name); await page.getByRole('button', { name:'Add member', exact:true }).click();
    await expect(page.locator('.members li').filter({ hasText:name })).toBeVisible();
  }
}
async function net(page: Page, values: string[]) {
  for (const [i, name] of ['You','Rahul','Arun'].entries()) await expect(page.getByTestId('balance-row').filter({ hasText:name }).locator('.money')).toHaveText(values[i]!);
}
test('command acceptance, cancellation, ambiguity, reload and backup', async ({ page }, info) => {
  test.setTimeout(600000); // Includes cold Firefox startup, screenshots and filesystem-backed downloads.
  await setup(page);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await command(page, 'I paid 1200 for dinner, split equally among everyone.');
  await expect(page.getByTestId('command-result')).toContainText('400');
  await page.getByRole('button', { name:'Read aloud', exact:true }).click();
  await expect(page.getByRole('status')).toContainText('No English voice');
  await expect(page.getByTestId('command-result')).toContainText('₹400 each. Save?');
  await net(page, ['0.00','0.00','0.00']);
  await page.getByRole('button', { name:'Confirm action', exact:true }).click();
  await net(page, ['+800.00','-400.00','-400.00']);
  await command(page, 'Actually change dinner to 1500.');
  await expect(page.getByTestId('command-result')).toContainText('Before'); await expect(page.getByTestId('command-result')).toContainText('After');
  await page.screenshot({ path:info.outputPath('expense-change-preview.png'), fullPage:true });
  await page.getByRole('button', { name:'Confirm action', exact:true }).click();
  await net(page, ['+1,000.00','-500.00','-500.00']);
  await command(page, 'Rahul paid me back 200.', true); await net(page, ['+800.00','-300.00','-500.00']);
  await command(page, 'How much do I owe or receive?'); await expect(page.getByTestId('command-result')).toContainText('owed to You: ₹800.00');
  await command(page, 'Undo the settlement.', true); await net(page, ['+1,000.00','-500.00','-500.00']);
  await command(page, 'I paid 100 for taxi.'); await page.getByRole('button', { name:'Cancel action', exact:true }).click(); await net(page, ['+1,000.00','-500.00','-500.00']);
  await command(page, 'reduce Rahul\'s balance by 200'); await expect(page.getByTestId('command-result')).toContainText('settlement or correct an expense'); await net(page, ['+1,000.00','-500.00','-500.00']);
  await page.reload(); await page.getByRole('button', { name:'Open Command friends', exact:true }).click(); await net(page, ['+1,000.00','-500.00','-500.00']);
  await page.getByRole('button', { name:'Backup', exact:true }).click();
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name:'Export backup', exact:true }).click(); const backup = info.outputPath('command-backup.json'); await (await downloaded).saveAs(backup);
  await page.getByLabel('Choose backup JSON', { exact:true }).setInputFiles({ name:'empty.json', mimeType:'application/json', buffer:Buffer.from('[]') });
  await expect(page.getByText('Ready to import: empty.json', { exact:true })).toBeVisible();
  await page.getByLabel('I understand this will replace all current data.', { exact:true }).check(); await page.getByRole('button', { name:'Replace with backup', exact:true }).click();
  await expect(page.getByText('Backup imported and balances verified.', { exact:true })).toBeVisible();
  await page.getByLabel('Choose backup JSON', { exact:true }).setInputFiles({ name:'command-backup.json', mimeType:'application/json', buffer:await readFile(backup) });
  await expect(page.getByText('Ready to import: command-backup.json', { exact:true })).toBeVisible();
  await page.getByLabel('I understand this will replace all current data.', { exact:true }).check(); await page.getByRole('button', { name:'Replace with backup', exact:true }).click();
  await expect(page.getByText('Backup imported and balances verified.', { exact:true })).toBeVisible();
  await page.getByRole('button', { name:'Groups', exact:true }).click(); await page.getByRole('button', { name:'Open Command friends', exact:true }).click(); await net(page, ['+1,000.00','-500.00','-500.00']);
  await command(page, 'Add Rahul'); await command(page, 'Rahul paid 800 for petrol.');
  await expect(page.getByTestId('command-result')).toContainText('Which member');
  await expect(page.getByTestId('command-result').getByRole('button', { name:'Rahul', exact:true })).toHaveCount(2);
  await page.screenshot({ path:info.outputPath('member-clarification.png'), fullPage:true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
test('developer mock is clearly labelled and cannot save a dry run', async ({ page }) => {
  await setup(page); await page.goto('/?dev=1'); await page.getByRole('button', { name:'Open Command friends', exact:true }).click();
  await page.getByText('Developer diagnostics', { exact:true }).click();
  await page.getByLabel('Parser adapter', { exact:true }).selectOption('mock');
  await page.getByLabel('Structured action JSON', { exact:true }).fill(JSON.stringify({ action:'CREATE_EXPENSE', params:{ title:'Dry dinner', total:90000, payers:[{ member:'me', amount:90000 }], split:'equal' } }));
  await page.getByRole('button', { name:'Inspect without saving', exact:true }).click();
  await expect(page.locator('.diagnostics pre').first()).toContainText('dry-run'); await net(page, ['0.00','0.00','0.00']);
  await page.getByLabel('Structured action JSON', { exact:true }).fill('{malformed'); await page.getByRole('button', { name:'Inspect without saving', exact:true }).click();
  await expect(page.locator('.diagnostics pre').first()).toContainText('unsupported'); await net(page, ['0.00','0.00','0.00']);
});

test('partial command edits keep tax and excluded members', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name:'Add expense', exact:true }).click();
  await page.getByLabel('Title', { exact:true }).fill('Dinner');
  await page.getByLabel('Total (₹)', { exact:true }).fill('1200');
  await page.getByLabel('Tax included in total (₹)', { exact:true }).fill('120');
  await page.getByLabel('Paid by You (₹)', { exact:true }).fill('1200');
  await page.getByLabel('Exclude Arun', { exact:true }).check();
  await page.getByRole('button', { name:'Review expense', exact:true }).click();
  await page.getByRole('button', { name:'Save', exact:true }).click();
  await net(page, ['+600.00','-600.00','0.00']);
  await command(page, 'Actually change Dinner to 1500.', true);
  await net(page, ['+750.00','-750.00','0.00']);
});
