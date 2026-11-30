import { executeConfirmed } from '../../apps/proxy/src/prototype.js';
import { test, expect, type Page } from '../../apps/web/tests/playwright.js';

const initial = {
  intent: { provider: 'groq', model: '', format: 'json', timeoutMs: 20000 },
  fallback: null,
  stt: { enabled: false, model: 'saaras:v4', language: 'en-IN', autoDetect: true, mode: 'codemix' },
  previewFirst: true,
  instantLimit: '1000',
  selfName: 'You',
  groupAliases: {},
};

const plan = (actions: unknown[]) => ({
  schemaVersion: 1,
  actions,
  missingFields: [],
  requiresClarification: false,
  clarification: null,
});

const step = (a: string, p: unknown, id = 'action-1', extra = {}) => ({
  id,
  dependsOn: [],
  action: { action: a, params: p },
  ...extra,
});

async function mockProxy(page: Page) {
  let config = structuredClone(initial);
  let keys: Record<string, boolean> = {};
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON?.bind(route.request());
    if (path === '/api/execute') return route.fulfill({ json: executeConfirmed(route.request().postDataJSON()) });
    if (path === '/api/health') return route.fulfill({ json: { ok: true, service: 'splitvoice-local-proxy', protocolVersion: 1 } });
    if (path === '/api/session') return route.fulfill({ json: { csrf: 'test-csrf', config, credentials: keys } });
    if (path === '/api/config') {
      const input = body!() as { config: typeof config; keys: Record<string, string> };
      config = input.config;
      keys = Object.fromEntries(Object.keys(input.keys ?? {}).map(k => [k, true]));
      return route.fulfill({ json: { credentials: keys } });
    }
    if (path === '/api/intent' || path === '/api/interpret') {
      const input = body!() as { transcript: string };
      const raw = plan([
        step('CREATE_EXPENSE', {
          title: 'Dinner',
          payers: [{ member: 'SELF', amount: '900' }],
          sharedBy: ['SELF', { spoken: 'Karthik' }, { spoken: 'Sanjay' }],
          split: 'equal',
        }),
      ]);
      return route.fulfill({
        json: {
          raw,
          normalizedInstruction: input.transcript,
          provider: 'groq',
          model: 'mock-browser-provider',
          latencyMs: 12,
        },
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'not-found' } } });
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persist', { value: async () => true, configurable: true });
  });
  page.on('dialog', dialog => dialog.accept());
});

test('unknown person in utterance highlights name, offers options, and commits new member + expense atomically', async ({ page }) => {
  await mockProxy(page);
  await page.goto('/');

  // Configure AI settings
  await page.getByRole('button', { name: 'AI and Voice settings', exact: true }).click();
  await page.getByLabel('Model ID', { exact: true }).fill('mock-browser-provider');
  await page.getByLabel('groq API key (session only)', { exact: true }).fill('fake-browser-secret');
  await page.getByRole('button', { name: 'Save AI settings', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Settings saved.' })).toBeVisible();

  // Create group with You and Karthik (Sanjay does not exist yet)
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await page.getByLabel('Group name', { exact: true }).fill('Dinner group');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  for (const name of ['You', 'Karthik']) {
    await page.getByLabel('Member name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Add member', exact: true }).click();
    await expect(page.locator('.members li').filter({ hasText: name })).toBeVisible();
  }

  // Type command mentioning unknown person Sanjay
  await page.getByTestId('command-input').fill('I paid Dinner 900 with Karthik and Sanjay');
  await page.getByRole('button', { name: 'Review command', exact: true }).click();

  // Highlighted unknown name + options shown
  await expect(page.locator('.unknown-name-highlight').first()).toContainText('Sanjay');
  await expect(page.locator('.unknown-name-highlight').first()).toContainText('new');
  const addBtn = page.getByRole('button', { name: 'Add Sanjay to Dinner group and continue', exact: true });
  await expect(addBtn).toBeVisible();
  await addBtn.click();

  // Confirmation Slip shows New person chip and balance changes
  await expect(page.locator('.new-person-chip')).toContainText('Sanjay');
  await expect(page.locator('.new-person-chip')).toContainText('New person');
  await page.getByRole('button', { name: 'Confirm action', exact: true }).click();

  // Ledger shows both the new member and the expense with conserved balances
  await expect(page.locator('.members li').filter({ hasText: 'Sanjay' })).toBeVisible();
  await expect(page.locator('.ledger-tape')).toContainText('Dinner');
  await expect(page.getByTestId('balance-row').filter({ hasText: 'You' })).toContainText('+600.00');
  await expect(page.getByTestId('balance-row').filter({ hasText: 'Karthik' })).toContainText('300.00');
  await expect(page.getByTestId('balance-row').filter({ hasText: 'Sanjay' })).toContainText('300.00');
});
