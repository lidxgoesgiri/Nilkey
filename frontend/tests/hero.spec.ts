import type { Page } from '@playwright/test';
import { CHECKS } from '../lib/checks';
import {
  answer,
  expect,
  fakeApi,
  passing,
  problem,
  punched,
  type Reply,
  reportTogether,
  running,
  scrollInto,
  sideways,
  test,
  translate,
} from './kit';

// Written by hand from docs/protocol.md: the attacks in the order of the checks that stop them
const ORDER: [id: string, check: number][] = [
  ['alg-none', 5],
  ['unknown-key', 6],
  ['forged-signature', 7],
  ['edited-claims', 7],
  ['borrowed-key-id', 7],
  ['retarget', 10],
  ['other-repository', 11],
  ['other-environment', 13],
  ['other-workflow', 14],
  ['other-branch', 16],
  ['rerun', 18],
  ['replay', 21],
];
const IDS = ORDER.map(([id]) => id);
const RELEASE = 'Upgraded Ledger 6398825';

const path = (id: string) => `POST /attacks/${id}/runs`;
/** The server answers every attack. `change` is for all of them. */
const all = (change: Partial<Reply> = {}) =>
  Object.fromEntries(IDS.map((id) => [path(id), { body: answer(id), ...change }]));
const sent = (calls: { key: string }[]) =>
  calls.flatMap(({ key }) => key.match(/^POST .attacks.([\w-]+)/)?.[1] ?? []);

/** Animations run this many times as fast. Everything that waits for them does too. */
async function fast(page: Page, times = 8) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Animation.enable');
  await devtools.send('Animation.setPlaybackRate', { playbackRate: times });
}

const line = (page: Page) => page.locator('.hero .line');
const small = (page: Page, id: string) => page.locator(`.deck [data-id="${id}"] button`);
const button = (page: Page, name: string) =>
  page.locator('.hero').getByRole('button', { name, exact: true });
/** The words on the ticket in the big place, after the one that leaves has left. */
const word = (page: Page) => page.locator('.show > .nk-ticket:only-child .word');
const said = (page: Page) => page.locator('.hero').getByRole('status');
/** For each small ticket the check whose hole has the red ring, or 0. */
const rings = (page: Page) =>
  page.locator('.deck svg').evaluateAll(
    (tickets, checks) =>
      tickets.map((ticket) => {
        const ring = ticket.querySelector('.ring')?.getBoundingClientRect();
        if (!ring) return 0;
        const { x, y, width } = ticket.getBoundingClientRect();
        const left = ((ring.x + ring.width / 2 - x) / width) * 100;
        const top = ((ring.y + ring.height / 2 - y) / width) * 100;
        const [line, column] = [(top - 6.4) / 6.8 + 1, (left - 16) / 6.8 + 1].map(Math.round);
        return checks.findIndex(([l, c]) => l === line && c === column) + 1;
      }),
    CHECKS,
  );
/** For each small ticket the number of its open holes. */
const open = (page: Page) =>
  page
    .locator('.deck .open')
    .evaluateAll((all) => all.map((one) => (one.getAttribute('d')?.match(/M/g) ?? []).length));
const empty = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.deck .is-away')].map((one) => one.dataset.id),
  );
/** Not the scenes further down, which follow the scroll. */
const moving = (page: Page) =>
  page
    .locator('.hero')
    .evaluate(
      (hero) =>
        hero.getAnimations({ subtree: true }).filter((one) => one.playState === 'running').length,
    );

test('the 12 attacks run by themselves, one at a time, then the release is back', async ({
  page,
}) => {
  const calls = await fakeApi(page, all({ wait: 60 }));
  await fast(page);
  await page.goto('/');
  await passing(
    page,
    'Sending 12 attacks to the contract on testnet. 1 refused so far.Ledger 6386166, 09:30:00 UTC',
  );
  await expect(button(page, 'Stop')).toBeVisible();
  await expect(said(page)).toHaveText('');
  await expect(line(page)).toContainText('All 12 attacks were refused.', { timeout: 20_000 });
  await expect(word(page)).toHaveText(RELEASE);
  expect(sent(calls)).toEqual(IDS);
  expect(await rings(page)).toEqual([...ORDER.map(([, check]) => check), 0]);
  expect(await open(page)).toEqual([...ORDER.map(([, check]) => check - 1), 21]);
  expect(await punched(page, '.show')).toBe(21);
  expect(await empty(page)).toEqual(['recorded']);
  await expect(button(page, 'Run them again')).toBeVisible();
  await expect(said(page)).toHaveText(
    'Upgraded. Ledger 6398825. All 12 attacks were refused. This real release passed all 21 checks. Pick an attack to see why.',
  );
  expect(await moving(page)).toBe(0);

  const times = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter(({ name }) => name.includes('/attacks/'))
      .map((one) => [one.startTime, (one as PerformanceResourceTiming).responseEnd]),
  );
  expect(times).toHaveLength(12);
  for (const [i, [start = 0]] of times.entries())
    expect(start, `request ${i + 1}`).toBeGreaterThanOrEqual(times[i - 1]?.[1] ?? 0);
});

test('Stop ends the run, also while an answer is on its way', async ({ page }) => {
  const slow = { body: answer('forged-signature'), wait: 2500 };
  const calls = await fakeApi(page, { ...all(), [path('forged-signature')]: slow });
  await fast(page);
  await page.goto('/');
  await expect(line(page)).toContainText('2 refused so far.', { timeout: 15_000 });
  await button(page, 'Stop').click();
  await expect(button(page, 'Run 12 attacks')).toBeFocused();
  await page.waitForTimeout(3000); // the third answer comes, and changes nothing
  await expect(word(page)).toHaveText('Refused 4006 UnknownKey');
  await expect(line(page)).toContainText('This token has a key named attacker.');
  expect(sent(calls)).toEqual(IDS.slice(0, 3));

  // In a run that somebody asked for, the ticket is there before its answer
  await button(page, 'Run 12 attacks').click();
  await expect(line(page)).toContainText('2 refused so far.');
  await expect(word(page)).toHaveText('Asking the contract…');
  await button(page, 'Stop').click();
  await expect(word(page)).toHaveText('Refused 4007 SignatureInvalid');
  await page.waitForTimeout(1000);
  expect(sent(calls)).toEqual([...IDS.slice(0, 3), ...IDS.slice(0, 3)]);
});

test('a press on an attack takes over from the run, and the page says what differs', async ({
  page,
}) => {
  const calls = await fakeApi(page, all({ wait: 60 }));
  await fast(page);
  await page.goto('/');
  await passing(page, '1 refused so far.');
  await small(page, 'other-environment').focus();
  await page.keyboard.press('Enter');
  await expect(word(page)).toHaveText('Refused 4012 EnvironmentMismatch');
  await expect(small(page, 'other-environment')).toBeFocused();
  await expect(small(page, 'other-environment')).toHaveAttribute('aria-current', 'true');
  await expect(line(page)).toContainText(
    'This token has environment Probe-Case. The contract wants environment testnet-release.',
  );
  await expect(line(page)).toContainText('Ledger 6386166, 09:30:00 UTC');
  await expect(said(page)).toHaveText(
    'Refused. 4012 EnvironmentMismatch. This token has environment Probe-Case. The contract wants environment testnet-release.',
  );
  await expect(line(page).getByRole('link', { name: 'See all 21 checks' })).toHaveAttribute(
    'href',
    '/lab?attack=other-environment',
  );
  await expect(page.locator('.show .is-wrong dt')).toHaveText('Environment');
  await expect(button(page, 'Run 12 attacks')).toBeVisible();
  expect(await empty(page)).toEqual(['other-environment']);
  const before = sent(calls).length;
  await page.waitForTimeout(1200);
  expect(sent(calls)).toHaveLength(before);

  // The release answers a press too, and asks nobody
  await small(page, 'recorded').click();
  await expect(word(page)).toHaveText(RELEASE);
  await expect(line(page)).toContainText('This approval passed all 21 checks');
  await expect(said(page)).toHaveText(
    'Upgraded. Ledger 6398825. This approval passed all 21 checks, so the contract changed.',
  );
  expect(sent(calls)).toHaveLength(before);
});

test('an answer that the server had already is not called a new one', async ({ page }) => {
  // Again: the first one from memory, the second one new. The one after each is slow, so it can be read
  const again = (id: string, change: Partial<Reply>) => (call: number) => ({
    body: answer(id),
    ...(call > 1 && change),
  });
  const fresh = answer('unknown-key', { ran_at: '2026-12-23T09:31:00.000Z' });
  await fakeApi(page, {
    ...all(),
    [path('unknown-key')]: again('unknown-key', { body: fresh, wait: 1200 }),
    [path('forged-signature')]: again('forged-signature', { wait: 1200 }),
  });
  await fast(page);
  await page.goto('/');
  await expect(line(page)).toContainText('All 12 attacks were refused.', { timeout: 20_000 });
  await button(page, 'Run them again').click();
  await passing(page, 'The server reuses an answer for 30 seconds. 1 refused so far.');
  await passing(page, 'Sending 12 attacks to the contract on testnet. 2 refused so far.');
});

test('every attack stops at its own check, with its own words', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, all());
  await page.goto('/');
  const HASH = '[0-9a-f]{8}…[0-9a-f]{6}';
  const WORDS: Record<string, [code: string, words: RegExp]> = {
    'alg-none': ['4005 UnsupportedAlgorithm', /^has algorithm none\. .* wants algorithm RS256\.$/],
    'unknown-key': [
      '4006 UnknownKey',
      /^has a key named attacker\. .* wants one of GitHub's keys\.$/,
    ],
    'forged-signature': [
      '4007 SignatureInvalid',
      /^has a signature with one bit changed\. .* wants GitHub's own signature\.$/,
    ],
    'edited-claims': [
      '4007 SignatureInvalid',
      /^has repository ID \d+\. .* wants the ID that GitHub signed\.$/,
    ],
    'borrowed-key-id': [
      '4007 SignatureInvalid',
      /^has a signature by another key\. .* wants a signature by GitHub's key\.$/,
    ],
    retarget: [
      '4009 AudienceMismatch',
      new RegExp(`^has approval for ${HASH}\\. .* wants approval for ${HASH}\\.$`),
    ],
    'other-repository': [
      '4010 RepositoryMismatch',
      /^is from lidxgoesgiri\/nilkey-example\. .* wants lidxgoesgiri\/Nilkey\.$/,
    ],
    'other-environment': [
      '4012 EnvironmentMismatch',
      /^has environment Probe-Case\. .* wants environment testnet-release\.$/,
    ],
    'other-workflow': [
      '4013 WorkflowMismatch',
      /^has workflow e2e\.yml\. .* wants workflow demo-release\.yml\.$/,
    ],
    'other-branch': [
      '4015 RefMismatch',
      /^has branch chore\/other-branch\. .* wants branch main\.$/,
    ],
    rerun: ['4017 RerunNotAllowed', /^has attempt 2\. .* wants attempt 1\.$/],
    replay: [
      '4020 TokenExpired',
      /^has expiry 23 Dec, 09:28 UTC\. .* wants expiry after 23 Dec, 09:30 UTC\.$/,
    ],
  };
  expect(Object.keys(WORDS)).toEqual(IDS);
  for (const [id, check] of ORDER) {
    const [code, words] = WORDS[id] ?? ['', /never/];
    await small(page, id).click();
    await expect(word(page), id).toHaveText(`Refused ${code}`);
    expect(await punched(page, '.show'), id).toBe(check);
    await expect(line(page).locator('p'), id).toHaveText(/^This token .* The contract wants .*\.$/);
    expect((await line(page).locator('p').innerText()).replace('This token ', ''), id).toMatch(
      words,
    );
  }
  // The one that the network refused for real has a link to its transaction
  await small(page, 'other-workflow').click();
  await expect(line(page).getByRole('link', { name: 'See it refused on the chain' })).toBeVisible();
});

test('many quick presses leave one ticket and one empty place', async ({ page }) => {
  await fakeApi(page, all({ wait: 80 }));
  await page.goto('/');
  await running(page, '.deck button');
  for (const id of ['rerun', 'replay', 'rerun', 'alg-none', 'recorded', 'replay', 'replay']) {
    await small(page, id).click();
    await page.waitForTimeout(70);
  }
  await expect(word(page)).toHaveText('Refused 4020 TokenExpired');
  await expect(page.locator('.show > *')).toHaveCount(1);
  expect(await empty(page)).toEqual(['replay']);
});

// The words are between the row and the big place, so every ticket on its way passes them
for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const)
  test(`a ticket on its way goes behind the words, at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await fakeApi(page, all({ wait: 1000 }));
    await page.goto('/');
    await running(page, '.deck button');
    const { ways, covered, colours } = await page.evaluate(() => {
      const one = (selector: string) => document.querySelector(selector) as HTMLElement;
      one('.deck [data-id="replay"] button').click();
      const ways = [...one('.show').children].flatMap((ticket) => ticket.getAnimations());
      const line = one('.hero .line');
      const covered = new Set<string | null>();
      for (let step = 0; step < 20; step += 1) {
        for (const way of ways) {
          way.pause();
          way.currentTime = (step / 20) * Number(way.effect?.getComputedTiming().duration);
        }
        for (const word of line.children) {
          const { x, y, width, height } = word.getBoundingClientRect();
          for (const share of [0.02, 0.5, 0.98])
            if (!line.contains(document.elementFromPoint(x + width * share, y + height / 2)))
              covered.add(word.textContent);
        }
      }
      const colours = [one('.hero'), line].map((el) => getComputedStyle(el).backgroundColor);
      return { ways: ways.length, covered: [...covered], colours };
    });
    expect(ways, 'one ticket comes and one goes').toBe(2);
    expect(covered).toEqual([]);
    expect(colours[1], 'white words on white paper').toBe(colours[0]);
  });

test('the number counts with the holes, and ends at the check that stops', async ({ page }) => {
  await fakeApi(page, { [path('other-branch')]: { body: answer('other-branch') } });
  await page.goto('/');
  await running(page, '.deck button');
  await page.evaluate(() => {
    const seen: [number, number][] = [];
    Object.assign(window, { seen });
    const look = () => {
      const ticket = document.querySelector('.show > :last-child');
      const number = ticket?.querySelector('.num b');
      if (number && ticket?.matches('.is-judging')) {
        const open = [...ticket.querySelectorAll('.nk-hole')].filter(
          (hole) => Number(getComputedStyle(hole, '::after').opacity) > 0,
        );
        seen.push([Number(getComputedStyle(number).getPropertyValue('--count')), open.length]);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await small(page, 'other-branch').click();
  await expect(word(page)).toHaveText('Refused 4015 RefMismatch');
  await expect.poll(() => moving(page)).toBe(0);
  const seen = await page.evaluate(() => (window as unknown as { seen: number[][] }).seen);
  // A slow computer draws only some of the 16
  expect(new Set(seen.map(([number]) => number)).size, JSON.stringify(seen)).toBeGreaterThan(5);
  for (const [number = 0, open = 0] of seen)
    expect(Math.abs(number - open), JSON.stringify(seen)).toBeLessThanOrEqual(1);
  expect(seen.at(-1)).toEqual([16, 16]);
  await expect(page.locator('.show .num b')).toHaveCSS('color', 'rgb(217, 45, 32)');
});

test('a refusal that names no single check opens no hole, and the number is 0', async ({
  page,
}) => {
  // Check 4 and check 8 share this code
  const error = { code: 4004, name: 'MalformedToken', message: 'Not a token.' };
  await fakeApi(page, {
    [path('replay')]: { body: answer('replay', { error, matches_expected: false }) },
  });
  await page.goto('/');
  await running(page, '.deck button');
  await small(page, 'replay').click();
  await expect(word(page)).toHaveText(
    'Refused, but not where we expected. Expected 4020, got 4004.',
  );
  await expect.poll(() => moving(page)).toBe(0);
  expect(await punched(page, '.show')).toBe(0);
  const number = page.locator('.show .num b');
  expect(await number.evaluate((b) => getComputedStyle(b).getPropertyValue('--count'))).toBe('0');
});

test('while the visitor reads further down nothing is sent, and then it goes on', async ({
  page,
}) => {
  const calls = await fakeApi(page, all());
  await fast(page);
  await page.goto('/');
  await passing(page, '1 refused so far.');
  await scrollInto(page, '.limits', 0.5);
  await page.waitForTimeout(1000); // the attack that is on its way, and the request for the next one
  const before = sent(calls).length;
  expect(before).toBeLessThan(6);
  await page.waitForTimeout(1500);
  expect(sent(calls)).toHaveLength(before);
  // The way back up of most people. It renders the page again.
  await page.locator('.nk-bar .nk-logo').click();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(line(page)).toContainText('All 12 attacks were refused.', { timeout: 20_000 });
  expect(sent(calls)).toEqual(IDS);
});

test('in a window that is lower than the big ticket the run waits until it is there', async ({
  page,
}) => {
  await reportTogether(page);
  await page.setViewportSize({ width: 341, height: 160 }); // a laptop at 400% zoom
  const calls = await fakeApi(page, all());
  await fast(page);
  await page.goto('/');
  await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
  await page.waitForTimeout(1000);
  expect(sent(calls)).toEqual(['alg-none']);
  await expect(word(page)).toHaveText(RELEASE);
  await expect(button(page, 'Run 12 attacks')).toBeVisible();
  await scrollInto(page, '.show', 0.5);
  await expect(word(page)).toContainText('Refused');
});

test('a server that has to wake up: the run starts by itself when it answers', async ({ page }) => {
  const calls = await fakeApi(page, {
    ...all(),
    [path('alg-none')]: { body: answer('alg-none'), wait: 3500 },
  });
  await fast(page);
  await page.goto('/');
  await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
  await expect(word(page)).toHaveText(RELEASE);
  await expect(button(page, 'Run 12 attacks')).toBeVisible();
  await page.locator('.nk-bar .nk-logo').click();
  await passing(page, 'Sending 12 attacks to the contract on testnet. 1 refused so far.');
  expect(sent(calls).filter((id) => id === 'alg-none')).toHaveLength(1);
});

test('a visitor who asks for less motion before the first answer gets no run', async ({ page }) => {
  const calls = await fakeApi(page, {
    ...all(),
    [path('alg-none')]: { body: answer('alg-none'), wait: 2500 },
  });
  await fast(page);
  await page.goto('/');
  await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(3500);
  expect(sent(calls)).toEqual(['alg-none']);
  await expect(button(page, 'Run 12 attacks')).toBeVisible();
});

test.describe('nobody asked for the first run, so a failure in it says nothing', () => {
  for (const [name, first] of [
    ['no answer', { body: 'busy', status: 502 }],
    ['too many requests', problem('rate-limited', 429, { 'retry-after': '20' })],
  ] as const)
    test(`at the start: ${name}`, async ({ page }) => {
      const calls = await fakeApi(page, { ...all(), [path('alg-none')]: first });
      await fast(page);
      await page.goto('/');
      await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
      await page.waitForTimeout(1500);
      expect(sent(calls)).toEqual(['alg-none']);
      await expect(word(page)).toHaveText(RELEASE);
      await expect(line(page)).toContainText('This approval passed all 21 checks');
      await expect(said(page)).toHaveText('');
    });

  test('in the middle: the release is back', async ({ page }) => {
    const calls = await fakeApi(page, {
      ...all(),
      [path('borrowed-key-id')]: problem('rate-limited', 429, { 'retry-after': '20' }),
    });
    await fast(page);
    await page.goto('/');
    await expect.poll(() => sent(calls), { timeout: 15_000 }).toEqual(IDS.slice(0, 5));
    await expect(word(page)).toHaveText(RELEASE);
    expect((await rings(page)).slice(0, 5)).toEqual([5, 6, 7, 7, 0]);
    await expect(line(page)).toContainText('This approval passed all 21 checks');
    await expect(button(page, 'Run 12 attacks')).toBeVisible();
    await expect(page.locator('.hero').getByText('Too many requests')).toHaveCount(0);
    await expect(said(page)).toHaveText('');
    expect(sent(calls)).toHaveLength(5);
  });
});

test('too many requests after a press: it counts down, then asks again by itself', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const calls = await fakeApi(page, {
    [path('rerun')]: (call) =>
      call === 1 ? problem('rate-limited', 429, { 'retry-after': '2' }) : { body: answer('rerun') },
  });
  await page.goto('/');
  await small(page, 'rerun').click();
  await expect(word(page)).toHaveText(
    'Too many requests from your network. Try again in 2 seconds.',
  );
  await expect(button(page, 'Try again')).toHaveCount(0);
  expect(await punched(page, '.show')).toBe(0);
  await expect(word(page)).toHaveText('Refused 4017 RerunNotAllowed', { timeout: 5000 });
  expect(sent(calls)).toEqual(['rerun', 'rerun']);
});

test('without a connection, and when it is back', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, all());
  await page.goto('/');
  await running(page, '.deck button');
  await context.setOffline(true);
  // Only the attack: the page also asks for the health, and that can come late
  await page.route('**/api/v1/attacks/**', (route) => route.abort(), { times: 1 });
  await small(page, 'rerun').click();
  await expect(word(page)).toHaveText(
    'You are offline. This page continues when the connection is back.',
  );
  await context.setOffline(false);
  await expect(word(page)).toHaveText('Refused 4017 RerunNotAllowed');
});

test('the server or the node fails after a press: cause, next step, a button', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, {
    [path('rerun')]: (call) =>
      call === 1 ? problem('upstream-failed', 502) : { body: answer('rerun') },
  });
  await page.goto('/');
  await small(page, 'rerun').click();
  await expect(word(page)).toHaveText(
    'The Stellar node or GitHub did not answer. Try again in a moment.',
  );
  await expect(said(page)).toHaveText(
    'The Stellar node or GitHub did not answer. Try again in a moment.',
  );
  await expect(line(page)).toContainText('A token GitHub issued when somebody ran');
  await button(page, 'Try again').click();
  await expect(word(page)).toHaveText('Refused 4017 RerunNotAllowed');
});

test('a slow answer after a press: the page says so', async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, { [path('rerun')]: { body: answer('rerun'), wait: 1500 } });
  await page.goto('/');
  await small(page, 'rerun').click();
  await expect(word(page)).toHaveText('Asking the contract…');
  await expect(line(page)).toContainText('A token GitHub issued when somebody ran');
  await page.clock.fastForward(5000);
  await expect(word(page)).toHaveText('Still waiting. Testnet or your connection may be slow.');
  await expect(word(page)).toHaveText('Refused 4017 RerunNotAllowed');
});

test('an answer that we do not expect is never called refused', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const other = { code: 4010, name: 'RepositoryMismatch', message: 'The run was elsewhere.' };
  const calls = await fakeApi(page, {
    ...all(),
    [path('rerun')]: {
      body: answer('rerun', { outcome: 'accepted', error: null, matches_expected: false }),
    },
    [path('replay')]: { body: answer('replay', { error: other, matches_expected: false }) },
  });
  await page.goto('/');
  await small(page, 'rerun').click();
  await expect(word(page)).toHaveText('The contract accepted this token. That should not happen.');
  expect(await punched(page, '.show')).toBe(21);
  await expect(line(page)).toContainText('Ledger 6386166');
  await small(page, 'replay').click();
  await expect(word(page)).toHaveText(
    'Refused, but not where we expected. Expected 4020, got 4010.',
  );
  expect(await punched(page, '.show')).toBe(11);
  await expect(page.locator('.show .is-wrong')).toHaveCount(0);

  // All of them: the first such answer ends the run, and stays on screen
  await button(page, 'Run 12 attacks').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await expect(button(page, 'Run 12 attacks')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(700);
  await expect(word(page)).toHaveText('The contract accepted this token. That should not happen.');
  await expect(line(page)).toContainText('Please open an issue with the ledger number.');
  expect(sent(calls).at(-1)).toBe('rerun');
});

test('the opening punches the 21 holes in order, and the number counts them', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.route('**/*.js', (route) => route.abort()); // nothing but the page of the server
  await page.goto('/');
  const at = async (time: number) => {
    await page.locator('.hero').evaluate((hero, ms) => {
      for (const one of hero.getAnimations({ subtree: true })) {
        one.pause();
        one.currentTime = ms;
      }
    }, time);
    expect(await sideways(page), `${time} ms: wider than the window`).toBe(0);
    const count = await page
      .locator('.show .num b')
      .evaluate((b) => Number(getComputedStyle(b).getPropertyValue('--count')));
    return [await punched(page, '.show'), count];
  };
  expect(await at(0)).toEqual([0, 0]);
  expect(await at(690)).toEqual([0, 0]);
  expect(await at(700 + 10 * 45 + 5)).toEqual([11, 11]);
  expect(await at(3000)).toEqual([21, 21]);
  expect(await page.locator('.show .word').evaluate((el) => getComputedStyle(el).opacity)).toBe(
    '1',
  );
});

test('the opening and the run play once in a visit', async ({ page }) => {
  const calls = await fakeApi(page, all());
  await page.goto('/');
  await expect(page.locator('.hero')).toHaveClass(/is-opening/);
  await passing(page, '1 refused so far.');

  // Away in the middle of the run: nothing more is sent
  await page.locator('.nk-nav').getByRole('link', { name: 'Releases' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Releases');
  await page.waitForTimeout(500);
  const before = sent(calls).length;
  expect(before).toBeLessThan(5);
  await page.waitForTimeout(1200);
  expect(sent(calls)).toHaveLength(before);

  // Back: the release stands there at once, and the answers so far are still there
  await page.locator('.nk-bar .nk-logo').click();
  await expect(word(page)).toHaveText(RELEASE);
  await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
  expect((await rings(page)).slice(0, 3)).toEqual([5, expect.any(Number), expect.any(Number)]);
  await page.waitForTimeout(1200);
  expect(sent(calls)).toHaveLength(before);
  await expect(button(page, 'Run 12 attacks')).toBeVisible();

  // After a reload too, also when that was on another page
  for (const from of ['/', '/lab']) {
    await page.goto(from);
    if (from === '/lab') {
      await running(page, 'main button');
      await page.locator('.nk-bar .nk-logo').click();
      await expect(page.locator('.show')).toBeVisible();
    }
    expect(await punched(page, '.show')).toBe(21);
    await expect(page.locator('.hero')).not.toHaveClass(/is-opening/);
  }
  await page.waitForTimeout(1200);
  expect(sent(calls)).toHaveLength(before);
});

test('it plays when the browser refuses storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
  });
  await fakeApi(page, all());
  await fast(page);
  await page.goto('/');
  await expect(line(page)).toContainText('All 12 attacks were refused.', { timeout: 20_000 });
});

test('a browser that translates the page does not break the run', async ({ page }) => {
  await fakeApi(page, {
    ...all(),
    [path('other-branch')]: (call) =>
      call === 2
        ? problem('rate-limited', 429, { 'retry-after': '1' })
        : { body: answer('other-branch') },
  });
  await fast(page);
  await page.goto('/');
  await translate(page);
  await expect(line(page)).toContainText('ALL 12 ATTACKS WERE REFUSED.', { timeout: 20_000 });
  await small(page, 'rerun').click();
  await expect(line(page)).toContainText('THIS TOKEN HAS ATTEMPT 2. THE CONTRACT WANTS ATTEMPT 1.');
  await small(page, 'other-branch').click();
  await expect(word(page)).toContainText('TOO MANY REQUESTS FROM YOUR NETWORK.');
  await expect(word(page)).toContainText('REFUSED', { timeout: 5000 });
  await button(page, 'RUN THEM AGAIN').click();
  await expect(button(page, 'STOP')).toBeVisible();
});

test('on a phone a press brings the big ticket back on screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 635 });
  await fakeApi(page, all());
  await page.goto('/');
  await running(page, '.deck button');
  await scrollInto(page, '.deck', 1);
  await expect(page.locator('.show')).not.toBeInViewport({ ratio: 0.9 });
  await small(page, 'recorded').click();
  await expect(page.locator('.show')).toBeInViewport({ ratio: 1 });
  // It scrolls smoothly, and stops below the bar
  await expect
    .poll(async () => (await page.locator('.show').boundingBox())?.y ?? 0)
    .toBeGreaterThan(56);
});

test('with reduced motion nothing starts by itself, and a press answers at once', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const calls = await fakeApi(page, all());
  await page.goto('/');
  await page.waitForTimeout(1500);
  expect(sent(calls)).toEqual([]);
  await expect(word(page)).toHaveText(RELEASE);
  expect(await punched(page, '.show')).toBe(21);
  await small(page, 'alg-none').click();
  await expect(word(page)).toHaveText('Refused 4005 UnsupportedAlgorithm');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const number = page.locator('.show .num b');
  expect(await number.evaluate((b) => getComputedStyle(b).getPropertyValue('--count'))).toBe('5');

  await button(page, 'Run 12 attacks').click();
  await expect(line(page)).toContainText('All 12 attacks were refused.', { timeout: 20_000 });
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
