import type { Page } from '@playwright/test';
import network from '../data/network.json' with { type: 'json' };
import recorded from '../data/recorded.json' with { type: 'json' };
import {
  expect,
  fakeApi,
  fakeGitHub,
  faults,
  problem,
  punched,
  running,
  sideways,
  test,
  translate,
} from './kit';

const { record, ...release } = recorded;
const { demo_app: app, demo_account: account } = network.contracts;
const RUNS = 'workflows/demo-release.yml/runs?per_page=1';
const JOBS = '**/actions/runs/520011/jobs';
const TICKET = '.nk-say .nk-ticket';

/** Release n comes from run 5200n and is in ledger 64000n. */
const releaseOf = (n: number) => ({
  ...release,
  id: `00${n}-01`,
  ledger: 6400000 + n,
  source: { ...release.source, run_id: `5200${n}`, commit: `${n}`.padEnd(40, 'a') },
  links: { ...release.links, transaction: `https://stellar.expert/explorer/testnet/tx/${n}` },
});
const job = (name: string, conclusion: string | null, status = 'completed') => ({
  name,
  status: conclusion ? status : 'in_progress',
  conclusion,
});

type GitHub = Awaited<ReturnType<typeof fakeGitHub>>;

/** The page with release 10 as the newest one. `server` and `github` can change later. */
async function open(page: Page, before: (github: GitHub) => unknown = () => {}) {
  await page.clock.install();
  /** `down` has the paths that fail. */
  const server = { newest: 10, stale: false, down: [] as string[] };
  const latest = () => [0, 1, 2].map((i) => releaseOf(server.newest - i));
  const answers = (path: string, body: () => unknown) => ({
    [`GET ${path}`]: () =>
      server.down.includes(path) ? problem('internal', 500) : { body: body() },
  });
  const calls = await fakeApi(page, {
    ...answers('/demo-contract', () => ({
      contract_id: app.id,
      admin: account.id,
      wasm_hash: `${server.newest}`.padEnd(64, 'b'),
      release: latest()[0]?.source,
      pings: 0,
      ledger: 6400999,
    })),
    ...answers('/releases', () => ({
      items: latest(),
      next_cursor: null,
      sync: { last_ledger: 6400999, stale: server.stale },
    })),
    ...Object.fromEntries(
      [10, 11, 12].map((n) => [
        `GET /releases/00${n}-01`,
        { body: { ...releaseOf(n), record }, wait: 200 },
      ]),
    ),
  });
  const github = await fakeGitHub(page);
  await before(github);
  // Nothing of a test reaches the real GitHub
  await page.context().route('https://github.com/**', (route) => route.fulfill({ body: 'GitHub' }));
  await page.goto('/demo');
  await running(page, '.say');
  return { server, github, calls };
}

const title = (page: Page) => page.locator('.say h2');
const start = (page: Page) => page.getByRole('link', { name: 'Start a release' });
const steps = (page: Page) => page.locator('.nk-track .s').allTextContents();
const told = (page: Page) => page.locator('p.nk-sr[role=status]');

/** Presses the button. GitHub opens in another tab. */
async function press(page: Page) {
  const [tab] = await Promise.all([page.waitForEvent('popup'), start(page).click()]);
  await tab.close();
}

/** Ten seconds later: the page asks GitHub again. */
const later = (page: Page) =>
  expect(() =>
    Promise.all([
      page.waitForRequest('https://api.github.com/**', { timeout: 1000 }),
      page.clock.fastForward(10_000),
    ]),
  ).toPass();

const begin = ({ github }: Awaited<ReturnType<typeof open>>, id = 520011) => {
  github.run = { ...github.run, id, status: 'queued', conclusion: null };
};

/** For `open`: the job `release` of run 520011 goes on. */
const releasing = (github: GitHub) => {
  github.run = { ...github.run, id: 520011, status: 'in_progress', conclusion: null };
  github.jobs = [job('build', 'success'), job('release', null)];
};

/** The visitor goes to another tab, or comes back. */
const hide = (page: Page, hidden: boolean) =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('a visitor starts a release, and sees it until it is in a ledger', async ({ page }) => {
  const now = await open(page);
  const { server, github, calls } = now;
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  await expect.poll(() => punched(page, TICKET)).toBe(21);
  await expect(page.locator('.say')).toContainText(
    'GitHub opens with an issue that is filled in. Submit it, and this contract gets a new build in about two minutes. You need a GitHub account, and no key. The issue is public.',
  );
  await expect(start(page)).toHaveAttribute(
    'href',
    'https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md',
  );
  await expect(page.locator('.nk-track')).toHaveCount(0);
  await expect(told(page)).toBeEmpty();

  await press(page);
  await expect(title(page)).toHaveText('Waiting for your issue.');
  await expect(page.locator('.say')).toContainText(
    'Submit it in the other tab. The run appears here within a minute.',
  );
  await expect(page.getByRole('link', { name: 'Open the issue again' })).toBeVisible();
  await expect(start(page)).toHaveCount(0);
  await later(page);
  await expect(title(page), 'the run of before is not the one').toHaveText(
    'Waiting for your issue.',
  );
  expect(await punched(page, TICKET), 'the contract still runs the release of before').toBe(21);

  begin(now);
  await later(page);
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
  await expect(page.locator('.say')).toContainText('Run 520011 is on its way.');
  await expect(page.getByRole('link', { name: 'Watch it on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/lidxgoesgiri/Nilkey/actions/runs/520011',
  );
  expect(await steps(page)).toEqual(['Queued', 'Queued', 'Queued', 'Queued']);
  const approves = page.locator(`${TICKET} dl > div:last-child dd`);
  await expect(approves).toHaveText('Not signed yet');
  expect(await punched(page, TICKET), 'nothing has checked this run yet').toBe(0);

  github.jobs = [job('build', null)];
  await later(page);
  await expect(title(page)).toHaveText('Building the contract.');
  await expect(page.locator('.say')).toContainText(
    'From the newest commit of main, with no key in reach.',
  );
  expect(await steps(page)).toEqual(['Passed', 'Running', 'Queued', 'Queued']);
  await expect(page.locator('.nk-beam')).toHaveCount(0);

  github.jobs = [job('build', 'success'), job('release', null)];
  await later(page);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  await expect(page.locator('.say')).toContainText(
    'The run asks GitHub for a token for this one call and sends it to testnet.',
  );
  await expect(page.locator('.nk-beam')).toHaveText('GitHubrun 520011StellarCCE2UYBY…3XILKT');
  expect(await steps(page)).toEqual(['Passed', 'Passed', 'Running', 'Queued']);
  await expect(approves, 'GitHub signs in this job, and does not say when').toBeEmpty();

  // GitHub is done first. The page says "upgraded" only when our server has read it from testnet.
  github.jobs = [job('build', 'success'), job('release', 'success')];
  const read = () => calls.filter(({ key }) => key === 'GET /releases').length;
  expect(read()).toBe(1);
  await later(page);
  await expect.poll(read).toBe(2);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  await expect.poll(() => steps(page)).toEqual(['Passed', 'Passed', 'Passed', 'Running']);
  expect(await punched(page, TICKET)).toBe(0);
  server.newest = 11;
  await page.clock.fastForward(5000);
  await expect(title(page)).toHaveText('Upgraded in ledger 6400011.');
  await expect(page.locator('.say')).toContainText(
    "The contract accepted GitHub's signature after 21 checks.",
  );
  expect(await steps(page)).toEqual(['Passed', 'Passed', 'Passed', 'Passed']);
  await expect.poll(() => punched(page, TICKET)).toBe(21);
  await expect(approves).toHaveText('d9f70018…5aa19f');
  await expect(page.getByRole('link', { name: 'See this release' })).toHaveAttribute(
    'href',
    '/releases/0011-01',
  );
  await expect(page.getByRole('link', { name: 'Transaction' })).toHaveAttribute(
    'href',
    'https://stellar.expert/explorer/testnet/tx/11',
  );
  const rows = page.locator('.last a.nk-rel');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('520011');
  await expect(page.locator('.nk-facts')).toContainText('11aaaaa');

  const asked = github.calls.length;
  expect(asked, 'far from the 60 that GitHub answers in an hour').toBeLessThan(12);
  await page.clock.fastForward(60_000);
  await hide(page, true);
  await hide(page, false);
  await page.waitForTimeout(300);
  expect(github.calls.length, 'it is over').toBe(asked);
  await press(page);
  await expect(title(page)).toHaveText('Waiting for your issue.');
});

test('a run that ended long ago changes nothing, and is asked for once', async ({ page }) => {
  const { github } = await open(page);
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  await page.clock.fastForward(60_000);
  await page.waitForTimeout(300);
  expect(github.calls).toEqual([RUNS]);
  await expect(start(page)).toBeVisible();
});

test('a run that goes on when the page opens is there without a click', async ({ page }) => {
  const now = await open(page, (github) => {
    github.run = { ...github.run, id: 520011, status: 'queued', conclusion: null };
  });
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
  await expect(page.locator('.say')).toContainText('Run 520011 is on its way.');
  await expect(start(page)).toHaveCount(0);
  now.github.jobs = [job('build', null)];
  await later(page);
  await expect(title(page)).toHaveText('Building the contract.');
  expect(now.github.calls).toEqual([RUNS, 'runs/520011/jobs', 'runs/520011/jobs']);
});

test('a run that fails says in which job, and the button is back', async ({ page }) => {
  const now = await open(page, (github) => {
    github.run = { ...github.run, id: 520011, status: 'in_progress', conclusion: null };
    github.jobs = [job('build', null)];
  });
  await expect(title(page)).toHaveText('Building the contract.');
  now.github.jobs = [job('release', 'skipped'), job('build', 'failure')];
  await later(page);
  await expect(title(page)).toHaveText('The run failed in the job build.');
  await expect(page.locator('.say')).toContainText(
    'Open the run on GitHub to see the reason. The contract still runs the build of run 520010.',
  );
  await expect(page.getByRole('link', { name: 'Open the run', exact: true })).toHaveAttribute(
    'href',
    'https://github.com/lidxgoesgiri/Nilkey/actions/runs/520011',
  );
  expect(await steps(page)).toEqual(['Passed', 'Failed', 'Queued', 'Queued']);
  await expect.poll(() => punched(page, TICKET), 'the release of before').toBe(21);

  const asked = now.github.calls.length;
  await page.clock.fastForward(60_000);
  await page.waitForTimeout(300);
  expect(now.github.calls.length, 'it is over').toBe(asked);
  now.github.run = { ...now.github.run, status: 'completed', conclusion: 'failure' };
  await press(page);
  await expect(title(page)).toHaveText('Waiting for your issue.');
  begin(now, 520012);
  now.github.jobs = [];
  await later(page);
  await expect(page.locator('.say')).toContainText('Run 520012 is on its way.');
});

test('a run that fails after the upgrade: the contract has the new build, and the page says so', async ({
  page,
}) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.server.newest = 11;
  now.github.jobs = [job('build', 'success'), job('release', 'failure')];
  await later(page);
  await expect(title(page)).toHaveText('Upgraded in ledger 6400011.');
});

// The list of GitHub is late: for a while it calls a run unfinished that is over
for (const [list, status, conclusion] of [
  ['', 'completed', 'success'],
  [', also while the list of GitHub is late', 'in_progress', null],
] as const)
  test(`visitors within five minutes share a release, and the page says so${list}`, async ({
    page,
  }) => {
    const now = await open(page, (github) => {
      const created_at = new Date(Date.now() - 180_000).toISOString();
      github.run = { ...github.run, status, conclusion, created_at };
      github.jobs = [job('build', 'success'), job('release', 'success')];
    });
    await page.waitForTimeout(300);
    await expect(title(page), 'nothing before the click').toHaveText(
      'Running the build of run 520010.',
    );
    await press(page);
    await expect(title(page)).toHaveText('Upgraded in ledger 6400010.');
    await expect(page.locator('.say')).toContainText(
      'Visitors within five minutes share a release, so your issue gets this one.',
    );
    // The issue came a moment later than that
    begin(now);
    now.github.jobs = [];
    await later(page);
    await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
    await expect(page.locator('.say')).toContainText('Run 520011 is on its way.');
  });

test('GitHub answers no more questions: the page is as before, and the button works', async ({
  page,
}) => {
  for (const status of [403, 429]) {
    const { github } = await open(page, (one) => {
      one.status = status;
    });
    await expect(title(page)).toHaveText('Running the build of run 520010.');
    await press(page);
    await expect.poll(() => github.calls.length).toBe(2);
    await expect(title(page)).toHaveText('Running the build of run 520010.');
    await expect(start(page)).toBeVisible();
    await page.clock.fastForward(60_000);
    await page.waitForTimeout(300);
    expect(github.calls, `${status}`).toEqual([RUNS, RUNS]);
  }
});

test('one question without an answer is no end', async ({ page }) => {
  const now = await open(page, (github) => {
    github.run = { ...github.run, id: 520011, status: 'in_progress', conclusion: null };
    github.jobs = [job('build', null)];
  });
  await expect(title(page)).toHaveText('Building the contract.');
  now.github.status = 502;
  await later(page);
  await expect(title(page)).toHaveText('Building the contract.');
  const headers = { 'access-control-allow-origin': '*' };
  await page.route(JOBS, (route) => route.fulfill({ headers, body: '{"jobs":[' }), { times: 1 });
  await later(page);
  await expect(title(page)).toHaveText('Building the contract.');
  now.github.status = 200;
  now.github.jobs = [job('build', 'success'), job('release', null)];
  await later(page);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
});

test('no answer about a run that has just started: the page waits on', async ({ page }) => {
  const now = await open(page);
  await press(page);
  await expect(title(page)).toHaveText('Waiting for your issue.');
  await page.route(JOBS, (route) => route.fulfill({ status: 502 }), { times: 1 });
  begin(now);
  await Promise.all([page.waitForResponse(JOBS), later(page)]);
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText('Waiting for your issue.');
  await later(page);
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
});

test('no answer about a run that goes on when the page opens: the page asks again', async ({
  page,
}) => {
  await open(page, (github) => {
    releasing(github);
    return page.route(JOBS, (route) => route.fulfill({ status: 502 }), { times: 1 });
  });
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  await later(page);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
});

test('GitHub leaves the newest run out once: an older one is not taken for it', async ({
  page,
}) => {
  const now = await open(page);
  await press(page);
  await expect.poll(() => now.github.calls.length).toBe(2);
  now.github.run = { ...now.github.run, id: 520009 };
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  await later(page);
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText('Waiting for your issue.');
});

test('GitHub stops answering during a run: the page reads what the contract runs now', async ({
  page,
}) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.github.status = 403;
  now.server.newest = 11;
  await later(page);
  await expect(title(page)).toHaveText('Running the build of run 520011.');
  await expect(start(page)).toBeVisible();
});

test('somebody who comes back to the tab sees what happened meanwhile', async ({ page }) => {
  const now = await open(page);
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  await hide(page, true);
  now.server.newest = 11;
  now.github.run = { ...now.github.run, id: 520011 };
  await hide(page, false);
  await expect(title(page)).toHaveText('Running the build of run 520011.');
  await expect.poll(() => now.github.calls).toEqual([RUNS, RUNS]);
  // An issue that was opened from the README
  await hide(page, true);
  begin(now, 520012);
  await hide(page, false);
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
  await expect(page.locator('.say')).toContainText('Run 520012 is on its way.');
});

test('a tab in the background asks nothing, and asks at once when it is back', async ({ page }) => {
  const now = await open(page);
  await press(page);
  await expect.poll(() => now.github.calls.length).toBe(2);
  await hide(page, true);
  await page.clock.fastForward(60_000);
  await page.waitForTimeout(300);
  expect(now.github.calls.length).toBe(2);
  begin(now);
  await hide(page, false);
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
});

test('nobody submits the issue: the page stops asking before GitHub does', async ({ page }) => {
  test.setTimeout(60_000);
  const now = await open(page);
  await press(page);
  await expect(title(page)).toHaveText('Waiting for your issue.');
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(start(page)).toBeVisible({ timeout: 20 });
  }).toPass({ intervals: [20], timeout: 50_000 });
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  expect(now.github.calls.length).toBeGreaterThan(30);
  expect(now.github.calls.length).toBeLessThan(50);
});

test('a release that our server does not find is not called upgraded', async ({ page }) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  await later(page);
  const seen = new Set<string | null>();
  await expect(async () => {
    seen.add(await title(page).textContent());
    await page.clock.fastForward(5000);
    await expect(start(page)).toBeVisible({ timeout: 50 });
  }).toPass({ intervals: [50], timeout: 20_000 });
  expect([...seen]).toEqual(['GitHub signs, Stellar checks.']);
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  expect(now.calls.filter(({ key }) => key === 'GET /releases')).toHaveLength(8);
});

test('our server is away when the run ends: the page says so, and not what it read before', async ({
  page,
}) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  now.server.down = ['/demo-contract', '/releases'];
  await later(page);
  const again = page.locator('.say').getByRole('button', { name: 'Try again' });
  await expect(async () => {
    await page.clock.fastForward(5000);
    await expect(again).toBeVisible({ timeout: 50 });
  }).toPass({ intervals: [50], timeout: 20_000 });
  await expect(page.locator('.say')).not.toContainText('520010');
  now.server.down = [];
  now.server.newest = 11;
  await again.click();
  await expect(title(page)).toHaveText('Running the build of run 520011.');
});

test('the list has the release, but the contract does not answer: the page waits for both', async ({
  page,
}) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  now.server.newest = 11;
  now.server.down = ['/demo-contract'];
  await later(page);
  await expect.poll(() => steps(page)).toEqual(['Passed', 'Passed', 'Passed', 'Running']);
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.server.down = [];
  await page.clock.fastForward(5000);
  await expect(title(page)).toHaveText('Upgraded in ledger 6400011.');
  await expect(page.locator('.nk-facts')).toContainText('11aaaaa');
});

test('the list can fail after the end: the release above it stays', async ({ page }) => {
  const now = await open(page, releasing);
  await expect(title(page)).toHaveText('GitHub signs, Stellar checks.');
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  now.server.newest = 11;
  now.server.stale = true;
  await later(page);
  await expect(title(page)).toHaveText('Upgraded in ledger 6400011.');
  now.server.down = ['/releases'];
  const list = page.locator('.last');
  await list.getByRole('button', { name: 'Try again' }).click();
  await expect(list.getByRole('alert')).toBeVisible();
  await expect(title(page)).toHaveText('Upgraded in ledger 6400011.');
  await expect(page.getByRole('link', { name: 'See this release' })).toHaveAttribute(
    'href',
    '/releases/0011-01',
  );
});

test('the browser translates the page: the title and the steps still follow the run', async ({
  page,
}) => {
  const now = await open(page);
  await translate(page);
  await press(page);
  await expect(title(page)).toHaveText('WAITING FOR YOUR ISSUE.');
  begin(now);
  now.github.jobs = [job('build', null)];
  await later(page);
  await expect(title(page)).toHaveText('BUILDING THE CONTRACT.');
  await expect.poll(() => steps(page)).toEqual(['PASSED', 'RUNNING', 'QUEUED', 'QUEUED']);
  now.github.jobs = [job('build', 'success'), job('release', 'success')];
  now.server.newest = 11;
  await later(page);
  await expect(title(page)).toHaveText('UPGRADED IN LEDGER 6400011.');
  await expect.poll(() => steps(page)).toEqual(['PASSED', 'PASSED', 'PASSED', 'PASSED']);
  await expect(told(page)).toHaveText('UPGRADED IN LEDGER 6400011.');
});

test('a screen reader hears each new title once', async ({ page }) => {
  const now = await open(page);
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const region = document.querySelector('p.nk-sr[role=status]');
    if (!region) throw new Error('no region');
    new MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
  });
  await press(page);
  begin(now);
  await later(page);
  await expect(title(page)).toHaveText('Waiting for a GitHub runner.');
  await later(page);
  now.github.jobs = [job('build', null)];
  await later(page);
  await expect(title(page)).toHaveText('Building the contract.');
  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
    'Waiting for your issue.',
    'Waiting for a GitHub runner.',
    'Building the contract.',
  ]);
});

test('after the press the keyboard goes on in the same part of the page', async ({ page }) => {
  await open(page);
  await expect(title(page)).toHaveText('Running the build of run 520010.');
  const [tab] = await Promise.all([page.waitForEvent('popup'), start(page).press('Enter')]);
  await tab.close();
  await expect(title(page)).toHaveText('Waiting for your issue.');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Open the issue again' })).toBeFocused();
});

/** The states with more on screen than before. */
const STATES = {
  release: { jobs: [job('build', 'success'), job('release', null)], newest: 10, there: '.nk-beam' },
  failed: { jobs: [job('build', 'failure')], newest: 10, there: '.nk-track .is-failed' },
  done: {
    jobs: [job('build', 'success'), job('release', 'success')],
    newest: 11,
    there: '.nk-track li:nth-child(4).is-passed',
  },
};
for (const [name, { jobs, newest, there }] of Object.entries(STATES))
  test(`${name}: every size, no fault, nothing too wide`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { server, github } = await open(page, (one) => {
      one.run = { ...one.run, id: 520011, status: 'in_progress', conclusion: null };
      one.jobs = [job('build', null)];
    });
    await expect(title(page)).toHaveText('Building the contract.');
    server.newest = newest;
    github.jobs = jobs;
    await later(page);
    await expect(page.locator(there)).toBeVisible();
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await sideways(page), `${width} px`).toBe(0);
      expect(await faults(page), `${width} px`).toEqual([]);
      const top = (selector: string) =>
        page.locator(selector).evaluate((one) => one.getBoundingClientRect().top);
      const [words, track, ticket] = await Promise.all(['.say', '.nk-track', TICKET].map(top));
      expect(track, 'the steps come after the words').toBeGreaterThan(words ?? Number.NaN);
      if (width < 900)
        expect(ticket, 'nobody scrolls past the ticket to see the steps').toBeGreaterThan(
          track ?? Number.NaN,
        );
    }
    const moving = await page.evaluate(() => document.getAnimations().length);
    expect(moving, 'reduced motion').toBe(0);
  });

test('the light between GitHub and Stellar rests after less than five seconds', async ({
  page,
}) => {
  await open(page, releasing);
  await expect(page.locator('.nk-beam')).toBeVisible();
  const ends = await page.evaluate(() =>
    document
      .getAnimations()
      .filter(({ effect }) => (effect as KeyframeEffect).target?.closest('.nk-say'))
      .map(({ effect }) => Number(effect?.getComputedTiming().endTime)),
  );
  expect(ends, 'the light').toContain(2900);
  expect(Math.max(...ends)).toBeLessThan(5000);
});
