import network from '../data/network.json' with { type: 'json' };
import recorded from '../data/recorded.json' with { type: 'json' };
import { REPO_PUBLIC } from '../lib/site';
import {
  answer,
  covered,
  expect,
  fakeApi,
  faults,
  problem,
  scrollInto,
  sideways,
  test,
} from './kit';

const PAGES = [
  ...[
    '/',
    '/lab',
    '/demo',
    '/releases',
    '/releases/recorded',
    '/releases/12',
    '/check',
    '/install',
  ],
  '/nothing',
];
const SIZES = { wide: [1440, 900], narrow: [1024, 768], phone: [375, 812] } as const;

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

const { record: _record, ...release } = recorded;
const checks = recorded.checks.map((check) => ({ ...check, passed: false }));
const ANSWERS = {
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
  'POST /attacks/other-environment/runs': { body: answer() },
  'POST /attacks/rerun/runs': problem('upstream-failed', 502),
  'POST /setup-plans': problem('upstream-failed', 502),
};
for (const [path, press, there] of [
  ['/', '[data-id=other-environment] button', '.show .is-stopped'],
  ['/', '[data-id=rerun] button', '.show .word strong'],
  ['/demo', '', '.none, .last a.nk-rel'],
  ['/releases', '', 'a.nk-rel'],
  ['/releases/12', '', '.proofs'],
  ['/lab', '.desk .nk-btn:visible', '.verdict h2'],
  ['/check', '.nk-ask button', '.why'],
  ['/install', 'form button', '.why'],
] as const)
  test(`${path} has no fault either once ${there} is there`, async ({ page }) => {
    await fakeApi(page, ANSWERS);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [name, [width, height]] of Object.entries(SIZES)) {
      await page.setViewportSize({ width, height });
      await page.goto(path);
      if (press) await page.locator(press).click();
      await expect(page.locator(there).first()).toBeVisible();
      expect(await faults(page), name).toEqual([]);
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
  await expect(page.locator('footer ul').last().locator('li')).toHaveText(
    REPO_PUBLIC ? ['Source code', 'Docs', 'API', 'Security'] : ['API'],
  );
  for (const [path, text] of [
    ['/demo', 'Start a release'],
    ['/lab', 'npm run demo'],
    ['/releases/recorded', 'npm run demo'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('main').getByText(text), path).toHaveCount(REPO_PUBLIC ? 1 : 0);
  }
});

test('every page ends with what Nilkey is, its status, and the ways on', async ({ page }) => {
  await fakeApi(page);
  for (const path of PAGES) {
    await page.goto(path);
    const foot = page.getByRole('contentinfo');
    await expect(foot.getByRole('heading'), path).toHaveText('21 checks replace the stored key.');
    await expect(foot.getByText('Testnet only. Not audited.', { exact: true }), path).toBeVisible();
    await expect(foot.locator('ul').first().getByRole('link'), path).toHaveText([
      'Demo contract',
      'Lab',
      'Releases',
      'Check',
      'Install',
    ]);
    await expect(foot, path).toContainText('based on templates by 8B (MIT)');
  }
  await page.getByRole('contentinfo').getByRole('link', { name: 'Install' }).click();
  await expect(page).toHaveURL('/install');
});

test('the key in the footer is punched in the order of the checks, and whole at the end', async ({
  page,
}) => {
  await fakeApi(page);
  /** The size of each hole. 0: still closed. */
  const holes = () =>
    page.locator('.nk-key .nk-hole').evaluateAll((all) =>
      all.map((hole) => {
        const { opacity, scale } = getComputedStyle(hole, '::after');
        return Number(opacity) > 0.5 ? Number(scale) : 0;
      }),
    );
  const closed = Array(21).fill(0);
  const whole = Array(21).fill(1);

  await page.goto('/');
  for (const [width, height] of [...Object.values(SIZES), [320, 568], [1920, 1200]] as const) {
    await page.setViewportSize({ width, height });
    await scrollInto(page, '.close .nk-ticket', 1);
    expect(await holes(), `${width} px, before the footer`).toEqual(closed);
    await scrollInto(page, '.nk-key', 1);
    const some = await holes();
    expect(some.at(0), `${width} px, first hole`).toBe(1);
    expect(some.at(-1), `${width} px, last hole`).toBe(0);
    expect(some, `${width} px, in order`).toEqual([...some].sort((a, b) => b - a));
  }
  for (const path of PAGES) {
    await page.goto(path);
    for (const [width, height] of [...Object.values(SIZES), [320, 568], [1440, 2400]] as const) {
      await page.setViewportSize({ width, height });
      await scrollInto(page, 'footer', 1);
      expect(await holes(), `${path}, ${width} × ${height}`).toEqual(whole);
    }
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
