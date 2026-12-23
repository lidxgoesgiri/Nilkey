import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import attacks from '../data/attacks.json' with { type: 'json' };
import network from '../data/network.json' with { type: 'json' };
import recorded from '../data/recorded.json' with { type: 'json' };
import { REPO_PUBLIC } from '../lib/site';
import { covered, expect, fakeApi, problem, sideways, test } from './kit';

const PAGES = [
  ...['/', '/lab', '/demo', '/releases', '/releases/recorded', '/releases/12', '/install'],
  '/nothing',
];
const SIZES = { wide: [1440, 900], narrow: [1024, 768], phone: [375, 812] } as const;

/** The faults against WCAG 2.2 AA that a machine can find. */
const faults = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target).join(', ')}`);
};

for (const path of PAGES) {
  test.describe(path, () => {
    test.beforeEach(async ({ page }) => {
      await fakeApi(page);
    });

    for (const [name, [width, height]] of Object.entries(SIZES)) {
      test(`${name}: every link and button can be reached with a click`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto(path);
        expect(await covered(page)).toEqual([]);
      });

      test(`${name}: no fault against WCAG 2.2 AA that a machine can find`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(path);
        expect(await faults(page)).toEqual([]);
      });
    }
  });
}

test('no fault either once the answers are there', async ({ page }) => {
  const { record: _record, ...release } = recorded;
  const checks = recorded.checks.map((check) => ({ ...check, passed: false }));
  const attack = attacks.find(({ id }) => id === 'other-environment');
  await fakeApi(page, {
    'GET /demo-contract': {
      body: {
        contract_id: network.contracts.demo_app.id,
        admin: network.contracts.demo_account.id,
        wasm_hash: '01f8a454ca3c226dab6b5af6f1e49121a238744892c9fcc78831846080af33bb',
        release: { run_id: '1', commit: 'a'.repeat(40) },
        pings: 0,
        ledger: 6388380,
      },
    },
    'GET /releases': {
      body: { items: [release], next_cursor: 'x', sync: { last_ledger: 6400999, stale: true } },
    },
    'GET /releases/12': { body: { ...recorded, checks, verified: false } },
    'POST /attacks/other-environment/runs': {
      body: {
        attack_id: attack?.id,
        outcome: 'rejected',
        error: { ...attack?.expected, message: 'The run was in another environment.' },
        matches_expected: true,
        verifier: network.contracts.verifier.id,
        ledger: 6386166,
        ran_at: '2026-12-23T09:30:00.000Z',
        input: { ...attack?.input, identity: '01' },
      },
    },
    'POST /setup-plans': problem('upstream-failed', 502),
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [path, press, there] of [
    ['/demo', '', '.none, .last a.nk-rel'],
    ['/releases', '', 'a.nk-rel'],
    ['/releases/12', '', '.proofs'],
    ['/lab', '.desk .nk-btn:visible', '.verdict h2'],
    ['/install', 'form button', '.why'],
  ] as const)
    for (const [name, [width, height]] of Object.entries(SIZES)) {
      await page.setViewportSize({ width, height });
      await page.goto(path);
      if (press) await page.locator(press).click();
      await expect(page.locator(there).first()).toBeVisible();
      expect(await faults(page), `${path}, ${name}`).toEqual([]);
    }
});

test('the menu of a phone closes on the link of this page, and shows no fault', async ({
  page,
}) => {
  await fakeApi(page);
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/lab');
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  expect(await faults(page)).toEqual([]);
  await menu.getByRole('link', { name: 'Lab' }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL('/lab');
});

test('a value is short to look at, and whole to listen to and to copy by hand', async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: null }));
  await fakeApi(page);
  await page.goto('/releases/recorded');
  const value = page.locator('.nk-value').first();
  await expect(value.locator('[aria-hidden]').first()).toHaveText('b4dda414…418020');
  await expect(value.locator('.nk-sr')).toHaveText(recorded.tx_hash);
  await page.getByRole('button', { name: 'Copy the transaction hash' }).click();
  await expect(value.getByRole('status')).toHaveText(
    'Could not copy. Select the text and copy it yourself.',
  );
  await expect(value.locator('.nk-data')).toHaveText(recorded.tx_hash);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await sideways(page), `${width} px`).toBe(0);
  }
});

test('before the fonts come, no page is wider than a phone', async ({ page }) => {
  await fakeApi(page, { 'GET /releases': problem('database-unavailable', 503) });
  await page.route('**/*.woff2', (route) => route.abort());
  for (const path of PAGES) {
    await page.goto(path);
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await sideways(page), `${path}, ${width} px`).toBe(0);
    }
  }
});

test('the console says nothing but which request failed', async ({ context }) => {
  const said: string[] = [];
  context.on('console', (message) => {
    if (!message.text().startsWith('Failed to load resource')) said.push(message.text());
  });
  await Promise.all(
    PAGES.map(async (path) => {
      const page = await context.newPage();
      await fakeApi(page);
      await page.goto(path);
      // Chrome names a file that was fetched for nothing three seconds after the page has loaded
      await page.waitForTimeout(4000);
    }),
  );
  expect(said).toEqual([]);
});

for (const path of ['/demo', '/releases', '/releases/12'])
  test(`without a script ${path} says what is missing`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(path);
    await expect(page.locator('noscript p')).toContainText('Reading from testnet needs JavaScript');
    await page.locator('noscript a').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Release from run 51296768141',
    );
    await context.close();
  });

test('what needs our repository is there only when everyone can open it', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/');
  await expect(page.locator('footer li')).toHaveText(
    REPO_PUBLIC ? ['Source code', 'Docs', 'API', 'Security'] : ['API'],
  );
  for (const [path, text] of [
    ['/demo', 'See the workflow on GitHub'],
    ['/lab', 'npm run demo'],
    ['/releases/recorded', 'npm run demo'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('main').getByText(text), path).toHaveCount(REPO_PUBLIC ? 1 : 0);
  }
});

test('a shared link shows the picture, and the tab shows the icon', async ({ request }) => {
  for (const path of PAGES) {
    const html = await (await request.get(path)).text();
    const meta = (name: string) =>
      html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)"`))?.[1];
    expect(meta('og:image:width'), path).toBe('1200');
    expect(meta('og:image:alt'), path).toContain('Upgrade your contract without a stored key.');
    expect(meta('twitter:card'), path).toBe('summary_large_image');
    const icon = html.match(/<link rel="icon" href="([^"]+)"/)?.[1];
    for (const [address = '', type] of [
      [meta('og:image'), 'image/png'],
      [icon, 'image/x-icon'],
    ] as const) {
      const { pathname, search } = new URL(address, 'http://site');
      const file = await request.get(pathname + search);
      expect([file.status(), file.headers()['content-type']], address).toEqual([200, type]);
    }
  }
});
