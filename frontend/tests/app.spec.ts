import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import network from '../data/network.json' with { type: 'json' };
import recorded from '../data/recorded.json' with { type: 'json' };
import { REPO_PUBLIC } from '../lib/site';
import { expect, fakeApi, problem, punched, sideways, test } from './kit';

const NO_DATABASE = problem('database-unavailable', 503);
const TICKET = '.nk-say .nk-ticket';
/** What the recorded run approved, read from its token by hand. */
const APPROVED = '484a5b60…86d53b';
/** Behind everything on GitHub that a visitor cannot open. */
const CLOSED = REPO_PUBLIC ? '' : ', in a private repository';

/** Releases that differ from the recording in their numbers. */
const releases = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const { record: _record, ...rest } = recorded;
    const n = from + i;
    return {
      ...rest,
      id: `00${n}-01`,
      ledger: 6400000 + n,
      source: { ...rest.source, run_id: `5200${n}`, commit: `${n}`.padEnd(40, 'a') },
    };
  });
const list = (items: unknown[], next: string | null = null, stale = false) => ({
  body: { items, next_cursor: next, sync: { last_ledger: 6400999, stale } },
});
const demo = (run_id = 'local', commit = 'local') => ({
  body: {
    contract_id: network.contracts.demo_app.id,
    admin: network.contracts.demo_account.id,
    wasm_hash: '01f8a454ca3c226dab6b5af6f1e49121a238744892c9fcc78831846080af33bb',
    release: { run_id, commit },
    pings: 0,
    ledger: 6388380,
  },
});
const fact = (page: Page, name: string) =>
  page.locator('.nk-facts > div', { has: page.getByText(name, { exact: true }) }).locator('dd');
/** The router of Next.js keeps an empty alert outside the page. */
const alert = (page: Page) => page.getByRole('main').getByRole('alert');
const approves = (page: Page) => page.locator(`${TICKET} dl > div:last-child dd`);

test.describe('demo contract', () => {
  test('before the first release, on a server without a database', async ({ page }) => {
    await fakeApi(page, { 'GET /demo-contract': demo(), 'GET /releases': NO_DATABASE });
    await page.goto('/demo');
    await expect(page.locator('.say h2')).toHaveText('First version. No release yet.');
    await expect(approves(page)).toHaveText('Nothing yet');
    expect(await punched(page, TICKET)).toBe(0);
    await expect(page.locator('.say')).toContainText('Live releases are off on this server.');
    await expect(page.getByText('Start a release')).toHaveCount(0);
    await expect(fact(page, 'Wasm hash')).toContainText('01f8a454…af33bb');
    await expect(fact(page, 'Commit')).toHaveText('Not available');
    await expect(fact(page, 'Read at ledger')).toHaveText('6388380');
    await expect(page.locator('.last')).toContainText(
      'This server has no database, so it cannot list releases.',
    );
    await expect(page.locator('.last a.nk-rel')).toHaveAttribute('href', '/releases/recorded');
  });

  test('a release that the server knows', async ({ page }) => {
    const items = releases(10, 3);
    const [one] = items;
    await fakeApi(page, {
      'GET /demo-contract': demo('520010', '10'.padEnd(40, 'a')),
      'GET /releases': list(items),
      'GET /releases/0010-01': { body: { ...one, record: recorded.record }, wait: 700 },
    });
    await page.goto('/demo');
    await expect(page.locator('.say h2')).toHaveText('Running the build of run 520010.');
    await expect(approves(page).locator('.nk-wait')).toBeVisible();
    expect(await punched(page, TICKET), 'no hole before the approval is known').toBe(0);
    await expect(approves(page)).toHaveText(APPROVED);
    await expect.poll(() => punched(page, TICKET)).toBe(21);
    await expect(fact(page, 'Commit')).toHaveText(`10aaaaa${CLOSED}`);
    await expect(page.locator('.last a.nk-rel')).toHaveCount(3);
  });

  test('the approval of a release cannot be read', async ({ page }) => {
    await fakeApi(page, {
      'GET /demo-contract': demo('520010', 'a'.repeat(40)),
      'GET /releases': list(releases(10, 1)),
      'GET /releases/0010-01': problem('upstream-failed', 502),
    });
    await page.goto('/demo');
    await expect(approves(page)).toHaveText('Not available');
    await expect.poll(() => punched(page, TICKET)).toBe(21);
  });

  test('a run without a record gets no ticket', async ({ page }) => {
    await fakeApi(page, {
      'GET /demo-contract': demo('990', 'b'.repeat(40)),
      'GET /releases': list(releases(10, 3)),
    });
    await page.goto('/demo');
    await expect(page.locator('.none')).toHaveText('This server has no record of that release.');
    await expect(page.locator(TICKET)).toHaveCount(0);
  });

  test('a list that cannot be read, or is not complete, says nothing about a record', async ({
    page,
  }) => {
    for (const reply of [problem('upstream-failed', 502), list([], null, true)]) {
      await fakeApi(page, {
        'GET /demo-contract': demo('990', 'b'.repeat(40)),
        'GET /releases': reply,
      });
      await page.goto('/demo');
      await expect(page.locator('.say h2')).toHaveText('Running the build of run 990.');
      await expect(approves(page)).toHaveText('Not available');
      await expect(page.locator('.none')).toHaveCount(0);
      expect(await punched(page, TICKET)).toBe(0);
    }
  });

  test('without a database there is no record of a release', async ({ page }) => {
    await fakeApi(page, {
      'GET /demo-contract': demo('990', 'b'.repeat(40)),
      'GET /releases': NO_DATABASE,
    });
    await page.goto('/demo');
    await expect(page.locator('.none')).toHaveText('This server has no record of that release.');
  });

  test('the admin is the one that the contract has now', async ({ page }) => {
    const admin = 'GAZYBX2DOCKGHIRXAVBEEX5V623IZDGNVPVNNWYG63T6GUH2FI2IPDGT';
    const now = demo();
    await fakeApi(page, {
      'GET /demo-contract': { body: { ...now.body, admin } },
      'GET /releases': NO_DATABASE,
    });
    await page.goto('/demo');
    await expect(fact(page, 'Admin')).toContainText('GAZYBX2D…2IPDGT');
    await expect(
      page.getByRole('link', { name: 'Open the admin address in explorer' }),
    ).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/account/${admin}`);
  });

  test('the recorded run needs no other answer', async ({ page }) => {
    const calls = await fakeApi(page, {
      'GET /demo-contract': demo(recorded.source.run_id, recorded.source.commit),
      'GET /releases': NO_DATABASE,
    });
    await page.goto('/demo');
    await expect(approves(page)).toHaveText(APPROVED);
    await expect.poll(() => punched(page, TICKET)).toBe(21);
    expect(calls.map(({ key }) => key).sort()).toEqual([
      'GET /demo-contract',
      'GET /health',
      'GET /releases',
    ]);
  });

  test('one part fails, and only that part is read again', async ({ page }) => {
    const calls = await fakeApi(page, {
      'GET /demo-contract': (call) => (call === 1 ? problem('upstream-failed', 502) : demo()),
      'GET /releases': list(releases(10, 3)),
    });
    await page.goto('/demo');
    const notice = page.locator('.say').getByRole('alert');
    await expect(notice).toContainText('The Stellar node or GitHub did not answer.');
    for (const name of ['Wasm hash', 'Commit', 'Read at ledger'])
      await expect(fact(page, name)).toHaveText('Not available');
    await expect(approves(page)).toHaveText('Not available');
    await expect(fact(page, 'Contract')).toContainText('CCE2UYBY…3XILKT');
    await expect(page.locator('.last a.nk-rel')).toHaveCount(3);
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.say h2')).toHaveText('First version. No release yet.');
    expect(calls.map(({ key }) => key).sort()).toEqual([
      'GET /demo-contract',
      'GET /demo-contract',
      'GET /health',
      'GET /releases',
    ]);
  });

  test('it reads again by itself after a countdown', async ({ page }) => {
    await fakeApi(page, {
      'GET /demo-contract': (call) =>
        call === 1 ? problem('rate-limited', 429, { 'retry-after': '2' }) : demo(),
      'GET /releases': (call) =>
        call === 1 ? problem('rate-limited', 429) : list(releases(10, 3)),
    });
    await page.goto('/demo');
    await expect(page.locator('.say')).toContainText('Try again in 2 seconds.');
    await expect(page.locator('.last')).toContainText('Try again in 5 seconds.');
    await expect(page.locator('.say h2')).toHaveText('First version. No release yet.');
    await expect(page.locator('.last a.nk-rel')).toHaveCount(3, { timeout: 7000 });
  });

  test('a slow testnet is said once', async ({ page }) => {
    const slow = { wait: 6000 };
    await fakeApi(page, {
      'GET /demo-contract': { ...demo(), ...slow },
      'GET /releases': { ...list([]), ...slow },
    });
    await page.goto('/demo');
    const late = page.getByText('Still waiting. Testnet or your connection may be slow.');
    await expect(late.first()).toBeVisible({ timeout: 6000 });
    await expect(late).toHaveCount(1);
    await expect(page.locator('.last')).toContainText('No release in the last seven days.');
    await expect(late).toHaveCount(0);
  });
});

test.describe('releases', () => {
  const rows = (page: Page) => page.locator('a.nk-rel');

  test('a server without a database shows the recording', async ({ page }) => {
    await fakeApi(page, { 'GET /releases': NO_DATABASE });
    await page.goto('/releases');
    await expect(page.locator('main')).toContainText('This one is a recording from 22 Dec 2026.');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('5 of 5');
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
    await rows(page).click();
    await expect(page).toHaveURL('/releases/recorded');
  });

  test('the next page: the focus goes to the first new row', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (one) => one.url().includes('/api/v1/releases?') && calls.push(one.url()));
    await fakeApi(page, {
      'GET /releases': (call) =>
        [
          list(releases(100, 20), 'page/2'),
          problem('upstream-failed', 502),
          { ...list(releases(120, 5)), wait: 400 },
        ][call - 1] ?? list([]),
    });
    await page.goto('/releases');
    await expect(rows(page)).toHaveCount(20);
    const more = page.getByRole('button', { name: 'Load more' });
    await more.press('Enter');
    const notice = alert(page);
    await expect(notice).toContainText('did not answer');
    await expect(rows(page), 'what is there stays').toHaveCount(20);
    await expect(notice.getByRole('button', { name: 'Try again' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Loading…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(rows(page)).toHaveCount(25);
    await expect(rows(page).nth(20)).toBeFocused();
    await expect(more).toHaveCount(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain(`account=${network.contracts.demo_account.id}&limit=20`);
    expect(calls[2]).toContain('cursor=page%2F2');
  });

  test('no release: the node keeps seven days, so the server may not know older ones', async ({
    page,
  }) => {
    await fakeApi(page, { 'GET /releases': list([]) });
    await page.goto('/releases');
    await expect(page.locator('.nk-none')).toContainText(
      'No release in the last seven days.The next one appears here when a run succeeds.',
    );
    await expect(page.getByRole('link', { name: 'See the recorded release' })).toHaveAttribute(
      'href',
      '/releases/recorded',
    );
  });

  test('a list that is out of date says until when it goes', async ({ page }) => {
    await fakeApi(page, { 'GET /releases': list(releases(10, 2), null, true) });
    await page.goto('/releases');
    await expect(page.locator('main')).toContainText(
      'The newest releases may be missing. This list ends at ledger 6400999.',
    );
    await expect(rows(page)).toHaveCount(2);
  });

  test('a server that has read nothing does not say that there is no release', async ({ page }) => {
    const nothing = { items: [], next_cursor: null, sync: { last_ledger: null, stale: true } };
    await fakeApi(page, {
      'GET /releases': (call) => (call === 1 ? { body: nothing } : list(releases(10, 2))),
    });
    await page.goto('/releases');
    await expect(page.locator('main')).toContainText('This server has not read testnet yet.');
    await expect(page.getByRole('link', { name: 'See the recorded release' })).toBeVisible();
    await expect(page.getByText('No release in')).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(rows(page)).toHaveCount(2);
  });

  test('after Try again the keyboard goes on in the same part of the page', async ({ page }) => {
    const failed = { ...problem('upstream-failed', 502), wait: 200 };
    for (const [path, part, next] of [
      ['/demo', '.say', 'Run an attack'],
      ['/demo', '.last', 'See all releases'],
      ['/releases', 'main', 'See the recorded release'],
      ['/releases/12', 'main', 'Try again'],
    ] as const) {
      await fakeApi(page, {
        'GET /demo-contract': (call) => (call === 1 ? failed : demo()),
        'GET /releases': (call) => (call === 1 ? failed : list([])),
        'GET /releases/12': failed,
      });
      await page.goto(path);
      const button = page.locator(part).getByRole('button', { name: 'Try again' });
      await button.press('Enter');
      await expect(button).toHaveCount(0);
      await expect(page.locator(part), `${path} ${part}`).not.toContainText('Reading from');
      await page.keyboard.press('Tab');
      await expect(page.locator(part).getByText(next).first(), `${path} ${part}`).toBeVisible();
      const focused = await page.evaluate(() => document.activeElement?.textContent);
      expect(focused, `${path} ${part}`).toContain(next);
    }
  });

  test('a quick answer shows no placeholder, a slow one does', async ({ page }) => {
    await fakeApi(page, { 'GET /releases': { ...list(releases(10, 2)), wait: 1500 } });
    await page.goto('/releases');
    const waiting = page.locator('.nk-soon').first();
    // Not seen for 300 ms
    await expect(waiting).toHaveCSS('animation-delay', '0.3s');
    await expect(waiting).toHaveCSS('animation-fill-mode', 'backwards');
    await expect(waiting).toHaveCSS('opacity', '1');
    await expect(page.locator('main')).toContainText('Reading from testnet…');
    await expect(rows(page)).toHaveCount(2);
  });

  test('without a connection, and when it is back', async ({ page, context }) => {
    await fakeApi(page, { 'GET /releases': (call) => (call ? list(releases(10, 2)) : list([])) });
    await page.goto('/demo');
    await page.route('**/api/v1/releases**', (route) => route.abort());
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
    await page.getByRole('link', { name: 'Releases', exact: true }).first().click();
    await expect(page).toHaveURL('/releases');
    await expect(alert(page)).toContainText('You are offline.');
    await page.unroute('**/api/v1/releases**');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await expect(rows(page)).toHaveCount(2);
    await context.setOffline(false);
  });
});

test.describe('one release', () => {
  const failed = recorded.checks.map((check) => ({ ...check, passed: check.id !== 'time' }));

  test('the recording is complete without a server', async ({ page }) => {
    const calls = await fakeApi(page);
    await page.goto('/releases/recorded');
    await expect(page).toHaveTitle('Release from run 51001629575 · Nilkey');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Release from run 51001629575',
    );
    await expect(page.locator('.nk-lead')).toHaveText(
      'Upgraded in ledger 6380272 on 22 Dec 2026, 07:36:57 UTC.',
    );
    await expect(approves(page)).toHaveText(APPROVED);
    await expect.poll(() => punched(page, TICKET)).toBe(21);
    await expect(page.locator('.proofs .s')).toHaveText(Array(5).fill('Passed'));
    await expect(fact(page, 'Commit')).toHaveText(`a2aabaa${CLOSED}`);
    await expect(fact(page, 'Run')).toHaveText(`51001629575${CLOSED}`);
    await expect(page.locator('main dd a[href*="github.com"]')).toHaveCount(REPO_PUBLIC ? 2 : 0);
    await expect(page.getByRole('link', { name: 'Open in explorer' })).toHaveAttribute(
      'href',
      recorded.links.transaction,
    );
    expect(calls).toEqual([]);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByText('Download the record').click(),
    ]);
    expect(download.suggestedFilename()).toBe('nilkey-release-51001629575.json');
    expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toEqual(recorded.record);
  });

  test('the holes of a ticket below the screen wait, then punch', async ({ page }) => {
    await fakeApi(page);
    await page.setViewportSize({ width: 375, height: 500 });
    await page.goto('/releases/recorded');
    await expect(page.locator(TICKET)).toHaveClass(/is-awake/);
    expect(await punched(page, TICKET)).toBe(0);
    await page.locator(`${TICKET} .nk-hole`).last().scrollIntoViewIfNeeded();
    await expect.poll(() => punched(page, TICKET)).toBe(21);
  });

  test('without a script nothing is missing', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/releases/recorded');
    await expect(page.locator('.proofs .s').first()).toHaveCSS('opacity', '1');
    await expect(page.locator('.proofs .s')).toHaveText(Array(5).fill('Passed'));
    await context.close();
  });

  test('a release from the server, with one check that failed', async ({ page }) => {
    const [one] = releases(10, 1);
    await fakeApi(page, {
      'GET /releases/0010-01': {
        body: { ...one, record: recorded.record, checks: failed, verified: false },
        wait: 600,
      },
    });
    await page.goto('/releases/0010-01');
    await expect(page.locator('.nk-lead')).toHaveText('Reading from testnet…');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Release from run 520010');
    await expect(page).toHaveTitle('Release from run 520010 · Nilkey');
    await expect(alert(page)).toContainText('One check failed.Do not trust this release');
    await expect(page.locator('.proofs .is-failed')).toHaveText(
      'The token was valid when the ledger closedFailed',
    );
    await expect(page.locator('main')).not.toContainText('A recording from');
  });

  test('all checks failed, and the names are long', async ({ page }) => {
    const [one] = releases(10, 1);
    const repository = 'stellar/stellar-disbursement-platform-backend';
    const workflow = `${repository}/.github/workflows/release-contracts-to-testnet.yml`;
    const environment = 'testnet-release-approval';
    const claims = {
      repository,
      job_workflow_ref: `${workflow}@refs/heads/main`,
      environment,
      aud: 'x',
    };
    const token = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const source = { ...one?.source, repository, workflow, environment };
    const envelope = Buffer.from(`eyJh.${token}.x`).toString('base64');
    await fakeApi(page, {
      'GET /releases/0010-01': {
        body: {
          ...one,
          source,
          record: { ...recorded.record, envelope },
          checks: failed.map((check) => ({ ...check, passed: false })),
          verified: false,
        },
      },
    });
    await page.goto('/releases/0010-01');
    await expect(alert(page)).toContainText('5 checks failed.');
    await expect(fact(page, 'Repository')).toHaveText(repository);
    for (const width of [320, 640, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await sideways(page), `${width} px wide`).toBe(0);
      const onKey = await page.locator(TICKET).evaluate((ticket) => {
        const holes = [...ticket.querySelectorAll('.nk-hole')].map((h) =>
          h.getBoundingClientRect(),
        );
        return [...ticket.querySelectorAll('dd')]
          .filter((dd) => {
            const text = dd.getBoundingClientRect();
            return holes.some(
              (hole) => text.right > hole.left && text.top < hole.bottom && text.bottom > hole.top,
            );
          })
          .map((dd) => dd.textContent);
      });
      expect(onKey, `${width} px wide: names on the key`).toEqual([]);
    }
  });

  for (const [kind, status] of [
    ['not-found', 404],
    ['invalid-request', 400],
  ] as const)
    test(`${status}: there is no such release`, async ({ page }) => {
      await fakeApi(page, { 'GET /releases/12': problem(kind, status) });
      await page.goto('/releases/12');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'There is no release with this ID.',
      );
      await expect(page.getByRole('link', { name: 'Open the list of releases' })).toHaveAttribute(
        'href',
        '/releases',
      );
    });

  test('a server without a database leads to the recording', async ({ page }) => {
    await fakeApi(page, { 'GET /releases/12': NO_DATABASE });
    await page.goto('/releases/12');
    await expect(page.locator('main')).toContainText('Releases are not available on this server.');
    await page.getByRole('link', { name: 'See the recorded release' }).click();
    await expect(page).toHaveURL('/releases/recorded');
  });

  test('a server that fails can be asked again', async ({ page }) => {
    const [one] = releases(10, 1);
    await fakeApi(page, {
      'GET /releases/0010-01': (call) =>
        call === 1 ? problem('internal', 500) : { body: { ...one, record: recorded.record } },
    });
    await page.goto('/releases/0010-01');
    await expect(alert(page)).toContainText('Something went wrong on our server.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Release from run 520010');
  });
});

test.describe('nothing to show', () => {
  test('an address without a page', async ({ page }) => {
    const answer = await page.goto('/nothing/here');
    expect(answer?.status()).toBe(404);
    await expect(page).toHaveTitle('There is nothing at this address · Nilkey');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'There is nothing at this address.',
    );
    await expect(page.getByRole('link', { name: 'Go to the demo contract' })).toHaveAttribute(
      'href',
      '/demo',
    );
  });
});

test('a page that fails says so, and waits for the connection', async ({ page, context }) => {
  // An answer that breaks the page. The error is expected here.
  await fakeApi(page, {
    'GET /releases': (call) => (call === 1 ? list([{ id: 'broken' }]) : list(releases(10, 2))),
  });
  await page.goto('/releases');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page failed to load.');
  const reload = page.getByRole('button', { name: 'Reload the page' });
  await context.setOffline(true);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are offline.');
  await expect(reload).toHaveAttribute('aria-disabled', 'true');
  await context.setOffline(false);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page failed to load.');
  await reload.click();
  await expect(page.locator('a.nk-rel')).toHaveCount(2);
});
