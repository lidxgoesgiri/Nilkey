import type { Page } from '@playwright/test';
import sent from '../../evidence/testnet/other-workflow-sent.json' with { type: 'json' };
import attacks from '../data/attacks.json' with { type: 'json' };
import network from '../data/network.json' with { type: 'json' };
import { expect, fakeApi, problem, scrollInto, test, translate } from './kit';

const RUN = 'POST /attacks/other-environment/runs';
const RAN_AT = '2026-12-23T09:30:00.000Z';

/** The answer of the API to an attack, with the token that data/attacks.json has. */
function answer(id = 'other-environment', change = {}) {
  const attack = attacks.find((one) => one.id === id);
  if (!attack) throw new Error(id);
  const { input, expected } = attack;
  return {
    attack_id: id,
    outcome: 'rejected',
    error: { ...expected, message: `Reason of ${id}.` },
    matches_expected: true,
    verifier: network.contracts.verifier.id,
    ledger: 6386166,
    ran_at: RAN_AT,
    input: { ...input, identity: '01', token: { ...input.token, signature: 'c2lnbmF0dXJl' } },
    ...change,
  };
}

/** What a visitor sees of the answer. */
const seen = (page: Page) =>
  page.evaluate(() => {
    const holes = [...document.querySelectorAll('.stage .nk-hole')];
    const text = (selector: string) => document.querySelector(selector)?.textContent ?? null;
    return {
      passed: holes.filter((hole) => hole.matches('.is-passed')).length,
      ring: holes.findIndex((hole) => hole.matches('.is-refused')) + 1,
      title: text('.verdict h2'),
      code: text('.verdict h2 + p'),
      has: text('.cmp dd'),
      wants: text('.cmp dt:nth-of-type(2) + dd'),
      wrong: text('.stage .is-wrong dt'),
      words: [...document.querySelectorAll('.checks .s')].map((word) => word.textContent),
    };
  });

const go = (page: Page) => page.locator('.under .nk-btn');
const verdict = (page: Page) => page.locator('.verdict');

// Written by hand from docs/protocol.md and the rule of the demo, not taken from the code of the page
const HASH = '[0-9a-f]{8}…[0-9a-f]{6}';
const WANT: Record<string, [number, string, RegExp, RegExp, string | null]> = {
  'forged-signature': [
    7,
    '4007 SignatureInvalid',
    /^A signature, one bit changed$/,
    /^GitHub's own signature$/,
    null,
  ],
  'edited-claims': [
    7,
    '4007 SignatureInvalid',
    /^Repository ID \d+$/,
    /^The ID that GitHub signed$/,
    null,
  ],
  'borrowed-key-id': [
    7,
    '4007 SignatureInvalid',
    /^A signature by another key$/,
    /^A signature by GitHub's key$/,
    null,
  ],
  'unknown-key': [6, '4006 UnknownKey', /^A key named \S+$/, /^One of GitHub's keys$/, null],
  'alg-none': [5, '4005 UnsupportedAlgorithm', /^Algorithm none$/, /^Algorithm RS256$/, null],
  'other-repository': [
    11,
    '4010 RepositoryMismatch',
    /^Repository lidxgoesgiri\/nilkey-example$/,
    /^Repository lidxgoesgiri\/Nilkey$/,
    'Repository',
  ],
  'other-environment': [
    13,
    '4012 EnvironmentMismatch',
    /^Environment Probe-Case$/,
    /^Environment testnet-release$/,
    'Environment',
  ],
  'other-workflow': [
    14,
    '4013 WorkflowMismatch',
    /^Workflow e2e\.yml$/,
    /^Workflow demo-release\.yml$/,
    'Workflow',
  ],
  'other-branch': [16, '4015 RefMismatch', /^Branch chore\/other-branch$/, /^Branch main$/, null],
  rerun: [18, '4017 RerunNotAllowed', /^Attempt 2$/, /^Attempt 1$/, null],
  retarget: [
    10,
    '4009 AudienceMismatch',
    new RegExp(`^Approval for ${HASH}$`),
    new RegExp(`^Approval for ${HASH}$`),
    'Approves',
  ],
  replay: [
    21,
    '4020 TokenExpired',
    /^Expiry 23 Dec, 09:28 UTC$/,
    /^Expiry after 23 Dec, 09:30 UTC$/,
    null,
  ],
};

test('every attack stops at its own check, and the page says what differs', async ({ page }) => {
  const replies = attacks.map(({ id }) => [`POST /attacks/${id}/runs`, { body: answer(id) }]);
  const calls = await fakeApi(page, Object.fromEntries(replies));
  await page.goto('/lab');
  expect(attacks.map(({ id }) => id).sort()).toEqual(Object.keys(WANT).sort());
  const place = () => page.locator('.more').evaluate((more) => more.getBoundingClientRect().top);
  const before = await place();

  for (const [id, [check, code, has, wants, wrong]] of Object.entries(WANT)) {
    await page.locator(`[value="${id}"]`).first().check();
    expect((await seen(page)).passed, `${id}: no hole before the answer`).toBe(0);
    await go(page).click();
    await expect(verdict(page).locator('h2')).toHaveText(`Refused at check ${check} of 21.`);
    const got = await seen(page);
    expect(got, id).toMatchObject({ ring: check, passed: check - 1, code, wrong });
    expect(got.has, id).toMatch(has);
    expect(got.wants, id).toMatch(wants);
    expect(got.has, id).not.toBe(got.wants);
    expect(got.words, id).toEqual(
      Array.from({ length: 21 }, (_, i) =>
        i < check - 1 ? 'Passed' : i === check - 1 ? 'Refused' : 'Not checked',
      ),
    );
    expect(await place(), `${id}: the page below must not move`).toBe(before);
    const released = page.locator('.answer').getByText('It is the token of our recorded release.');
    await expect(released, id).toHaveCount(['retarget', 'replay'].includes(id) ? 1 : 0);
  }
  expect(calls.filter(({ key }) => key === 'GET /health')).toHaveLength(1);
});

test('the facts of an answer, and an answer that the server used again', async ({ page }) => {
  await fakeApi(page, {
    [RUN]: (call) => ({
      body: answer(undefined, call === 3 ? { ran_at: '2026-12-23T09:31:00Z' } : {}),
    }),
  });
  await page.goto('/lab');
  const facts = page.locator('.answer');
  await expect(facts).toHaveCount(0);
  await go(page).click();
  await expect(facts).toContainText('Reason of other-environment.');
  await expect(facts).toContainText('GitHub issued this token as it is.');
  await expect(facts).toContainText('6386166');
  await expect(facts).toContainText('23 Dec 2026, 09:30:00 UTC');
  await expect(
    facts.getByRole('link', { name: 'Open the contract address in explorer' }),
  ).toHaveAttribute('href', network.contracts.verifier.url);
  const again = facts.getByText('The server reuses an answer for 30 seconds.');
  await expect(again).toHaveCount(0);
  await go(page).click();
  await expect(again).toBeVisible();
  await go(page).click();
  await expect(facts).toContainText('09:31:00 UTC');
  await expect(again).toHaveCount(0);
});

test('one press sends one request', async ({ page }) => {
  const calls = await fakeApi(page, { [RUN]: { body: answer(), wait: 600 } });
  const runs = () => calls.filter(({ key }) => key === RUN).length;
  await page.goto('/lab');
  await go(page).dblclick();
  await expect(go(page)).toHaveAccessibleName('Asking the contract…');
  await expect(page.getByRole('radio', { name: /^Replay/ })).toBeDisabled();
  await expect(verdict(page)).toContainText('Refused');
  expect(runs(), 'double click').toBe(1);
  await go(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(verdict(page)).toContainText('Refused');
  expect(runs(), 'Enter, Enter, Space').toBe(2);
  await expect(go(page)).toBeFocused();
  await expect(go(page)).toHaveAccessibleName('Run again');
});

test('the keyboard is enough', async ({ page }) => {
  await fakeApi(page, { 'POST /attacks/other-workflow/runs': { body: answer('other-workflow') } });
  await page.goto('/lab');
  await page.getByRole('radio', { name: /^Another environment/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: /^Another workflow/ })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(go(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(verdict(page)).toContainText('Refused at check 14 of 21.');
});

test('a link can pick the attack', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/lab?attack=replay');
  await expect(page.getByRole('radio', { name: /^Replay/ })).toBeChecked();
  await page.goto('/lab?attack=something');
  await expect(page.getByRole('radio', { name: /^Another environment/ })).toBeChecked();
});

test('a new attack brings in only the values that differ', async ({ page }) => {
  await fakeApi(page, { [RUN]: { body: answer() } });
  await page.goto('/lab');
  const moving = () =>
    page.evaluate(() => ({
      home: document.querySelectorAll('.stage .is-home').length,
      rows: [...document.querySelectorAll('.stage .is-new dt')].map((name) => name.textContent),
    }));
  await go(page).click();
  await expect(verdict(page)).toContainText('Refused');
  await page.locator('[value="replay"]').first().check();
  await expect(verdict(page)).toContainText('Not checked yet.');
  expect(await moving()).toEqual({ home: 1, rows: ['Workflow', 'Environment', 'Approves'] });
  await page.locator('[value="alg-none"]').first().check();
  expect(await moving()).toEqual({ home: 0, rows: [] });
});

test('a slow answer: the ticket rests and the page says so', async ({ page }) => {
  await fakeApi(page, { [RUN]: { body: answer(), wait: 6500 } });
  await page.goto('/lab');
  await go(page).click();
  const beats = () =>
    page.evaluate(
      () =>
        document.getAnimations().filter((one) => (one as CSSAnimation).animationName === 'nk-pulse')
          .length,
    );
  await expect.poll(beats).toBe(1);
  await expect(verdict(page)).toHaveText('Still waiting. Testnet or your connection may be slow.', {
    timeout: 6000,
  });
  expect(await beats()).toBe(0);
  await expect(verdict(page)).toContainText('Refused at check 13 of 21.');
});

test('too many requests: it counts down, then the button works again', async ({ page }) => {
  await fakeApi(page, {
    [RUN]: (call) =>
      call === 1 ? problem('rate-limited', 429, { 'retry-after': '2' }) : { body: answer() },
  });
  await page.goto('/lab');
  await go(page).click();
  await expect(verdict(page)).toContainText('Too many requests from your network.');
  await expect(verdict(page)).toContainText('Try again in 2 seconds.');
  await expect(go(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('radio', { name: /^Replay/ })).toBeEnabled();
  await expect(verdict(page)).toContainText('Try again in 1 second.');
  await expect(go(page)).toHaveAttribute('aria-disabled', 'false');
  await expect(go(page)).toHaveAccessibleName('Try again');
  await go(page).click();
  await expect(verdict(page)).toContainText('Refused at check 13 of 21.');
});

test('the server or the node fails: cause, next step, number of the request', async ({ page }) => {
  const kinds: [string, number, string][] = [
    ['internal', 500, 'Something went wrong on our server.'],
    ['upstream-failed', 502, 'The Stellar node or GitHub did not answer.'],
    ['upstream-timeout', 504, 'Testnet or GitHub took too long to answer.'],
    ['new-kind', 503, 'Something went wrong on our server.'],
  ];
  await fakeApi(page, {
    [RUN]: (call) => {
      const [kind, status] = kinds[call - 1] ?? ['internal', 500];
      return problem(kind, status);
    },
  });
  await page.goto('/lab');
  for (const [kind, , cause] of kinds) {
    await go(page).click();
    await expect(verdict(page), kind).toContainText(`${cause}Try again in a moment.`);
    await expect(verdict(page)).toContainText('Request ID req-test-1');
    await expect(verdict(page).getByRole('alert')).toBeVisible();
    expect((await seen(page)).passed, kind).toBe(0);
    await page.locator('[value="replay"]').first().check();
    await page.locator('[value="other-environment"]').first().check();
  }
});

test('our server does not answer: not in time, not as our server, not at all', async ({ page }) => {
  // Twenty seconds become one
  await page.addInitScript(() => {
    const { timeout } = AbortSignal;
    AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms / 20);
  });
  await fakeApi(page, {
    [RUN]: (call) => (call === 1 ? { body: answer(), wait: 3000 } : { body: '<h1>Busy</h1>' }),
  });
  await page.goto('/lab');
  for (const how of ['late', 'another answer', 'no connection']) {
    if (how === 'no connection') await page.route('**/api/v1/**', (route) => route.abort());
    await go(page).click();
    await expect(verdict(page), how).toContainText(
      'Our server did not answer.Try again in a moment.',
    );
    await page.locator('[value="replay"]').first().check();
    await page.locator('[value="other-environment"]').first().check();
  }
});

test('the countdown ends while the browser translates the page', async ({ page }) => {
  await fakeApi(page, { [RUN]: () => problem('rate-limited', 429, { 'retry-after': '2' }) });
  await page.goto('/lab');
  await translate(page);
  await go(page).click();
  await expect(verdict(page)).toContainText('TRY AGAIN IN 1');
  await expect(verdict(page)).toContainText('TRY AGAIN IN A MOMENT.');
  await expect(go(page)).toHaveAttribute('aria-disabled', 'false');
});

test('without a connection, and when it is back', async ({ page, context }) => {
  await page.goto('/lab');
  await context.setOffline(true);
  await go(page).click();
  await expect(verdict(page)).toContainText('You are offline.');
  await context.setOffline(false);
  await expect(verdict(page)).toContainText('Not checked yet.');
});

test('an answer that we do not expect is a failure', async ({ page }) => {
  const other = { code: 4010, name: 'RepositoryMismatch', message: 'The run was elsewhere.' };
  await fakeApi(page, {
    [RUN]: (call) => ({
      body: answer(
        undefined,
        call === 1
          ? { outcome: 'accepted', error: null, matches_expected: false }
          : { error: other, matches_expected: false },
      ),
    }),
  });
  await page.goto('/lab');
  await go(page).click();
  await expect(verdict(page)).toContainText('The contract accepted this token.');
  expect((await seen(page)).passed).toBe(21);
  await go(page).click();
  await expect(verdict(page)).toContainText('Refused, but not where we expected.');
  await expect(verdict(page)).toContainText('Expected 4012, got 4010.');
  expect(await seen(page)).toMatchObject({ ring: 11, passed: 10, wrong: null });
});

test('with less motion the answer stands at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, { [RUN]: { body: answer() } });
  await page.goto('/lab');
  await go(page).click();
  await expect(verdict(page)).toContainText('Refused');
  const moving = await page.evaluate(
    () => document.getAnimations().filter((one) => 'animationName' in one).length,
  );
  expect(moving).toBe(0);
});

test('on a phone the page goes to the answer, and all of it fits', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 630 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await fakeApi(page, { [RUN]: { body: answer() } });
  await page.goto('/lab');
  await page.getByLabel('Attack', { exact: true }).last().selectOption('Another environment');
  await page.locator('.nk-pick-s .nk-btn').tap();
  await expect(verdict(page)).toContainText('Refused');
  const box = await page.evaluate(() => {
    const at = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    return {
      bar: at('.nk-bar')?.bottom ?? 0,
      paper: at('.stage .nk-paper')?.top ?? 0,
      end: at('.cmp')?.bottom ?? 0,
      wide: document.documentElement.scrollWidth,
    };
  });
  expect(box.paper).toBeGreaterThanOrEqual(box.bar);
  expect(box.end).toBeLessThanOrEqual(630);
  expect(box.wide).toBe(375);
  await context.close();
});

test('a choice from before the script stays', async ({ page }) => {
  await fakeApi(page);
  await page.setViewportSize({ width: 375, height: 812 });
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/_next/static/**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/lab', { waitUntil: 'commit' });
  await page.locator('#attack').selectOption('Replay');
  release();
  await expect(page.locator('.checks details')).toBeVisible(); // the script runs
  const shown = await page.locator('#attack').inputValue();
  const about = attacks.find(({ id }) => id === shown)?.description ?? '';
  await expect(page.locator('.nk-pick-s p')).toHaveText(about);
});

test('nothing is wider than the screen', async ({ page }) => {
  await fakeApi(page, { [RUN]: { body: answer() } });
  for (const width of [320, 375, 640, 768, 1024, 1100, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/lab');
    await page.locator('.nk-btn:visible', { hasText: 'Run attack' }).click();
    await expect(verdict(page)).toContainText('Refused');
    await page.evaluate(() => {
      for (const fold of document.querySelectorAll('details')) fold.open = true;
    });
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, `${width} px`).toBeLessThanOrEqual(0);
  }
});

test('the refused attack on the chain is the one of the evidence', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/lab');
  await expect(
    page.getByRole('link', { name: 'See a refused attack on the chain' }),
  ).toHaveAttribute('href', `https://stellar.expert/explorer/testnet/tx/${sent.tx_hash}`);
});

test('back from the Lab: the landing page is where it was', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/');
  await scrollInto(page, '.track', 0.95);
  const place = await page.evaluate(() => scrollY);
  await page.locator('.scene .try:visible').click();
  await expect(page).toHaveURL('/lab?attack=other-environment');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Run an attack');
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(place, -1);
  await expect(page.locator('.scene .try:visible')).toBeInViewport();
});
