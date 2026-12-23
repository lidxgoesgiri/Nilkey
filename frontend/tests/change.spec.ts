import type { Page } from '@playwright/test';
import recorded from '../data/recorded.json' with { type: 'json' };
import { expect, fakeApi, problem, running, test } from './kit';

type Move = { name: string; x: number; y: number; width: number; end: number };
declare global {
  interface Window {
    moves: Move[][];
  }
}

const { record, ...release } = recorded;
const items = Array.from({ length: 6 }, (_, i) => ({ ...release, id: `00${i}-1` }));
const LIST = { body: { items, next_cursor: null, sync: { last_ledger: 6400999, stale: false } } };

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeEach(async ({ page }) => {
  await fakeApi(page, {
    'GET /releases': LIST,
    'GET /releases/003-1': { body: { ...release, id: '003-1', record }, wait: 900 },
    'GET /demo-contract': problem('upstream-failed', 502),
  });
  // Notes what moves in each change of page, and from where
  await page.addInitScript(() => {
    window.moves = [];
    const note = async (change: ViewTransition) => {
      await change.ready;
      window.moves.push(
        document.getAnimations().flatMap(({ effect }) => {
          const { pseudoElement } = effect as KeyframeEffect;
          const name = pseudoElement?.match(/^::view-transition-(.*)$/)?.[1];
          if (!name) return [];
          const [from] = (effect as KeyframeEffect).getKeyframes();
          const place = new DOMMatrix(String(from?.transform ?? 'none'));
          const width = Number.parseFloat(String(from?.width));
          const end = Number(effect?.getComputedTiming().endTime);
          return [{ name, x: place.e, y: place.f, width, end }];
        }),
      );
    };
    const start = document.startViewTransition;
    document.startViewTransition = function (this: Document, ...args) {
      const change = start.apply(this, args);
      note(change);
      return change;
    };
    addEventListener('pagereveal', ({ viewTransition }) => viewTransition && note(viewTransition));
  });
});

const TICKET = 'group(nk-ticket)';
const moved = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => window.moves.length)).toBe(1);
  return page.evaluate(() => window.moves[0] ?? []);
};
const place = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const { x, y, width } = el.getBoundingClientRect();
    return { x, y, width };
  });

// From where, what is clicked, which ticket goes along, and the heading of the new page.
// The last one loads a new document, the others do not.
const ways: [string, string, string, string][] = [
  ['/', '.acts .nk-btn >> nth=0', '.panel .nk-ticket', 'Run an attack'],
  ['/lab', '.nk-nav a >> nth=0', '.stage .nk-ticket', 'Demo contract'],
  ['/releases', 'a.nk-rel >> nth=3', 'a.nk-rel >> nth=3 >> .nk-ticket', 'Release'],
  ['/releases/recorded', '.nk-nav a >> nth=1', '.nk-say .nk-ticket', 'Run an attack'],
  ['/nothing', '.lost .nk-btn', '.lost .nk-ticket', 'Demo contract'],
];
for (const [from, link, ticket, heading] of ways)
  test(`the ticket goes along from ${from}`, async ({ page }) => {
    await page.goto(from);
    await running(page, 'main a');
    await expect(page.locator(link)).toBeVisible();
    const was = await place(page, ticket);
    await page.locator(link).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(heading);
    const moves = await moved(page);
    const move = moves.find(({ name }) => name === TICKET);
    expect(move, JSON.stringify(moves)).toBeDefined();
    for (const side of ['x', 'y', 'width'] as const)
      expect(Math.abs((move?.[side] ?? 0) - was[side]), side).toBeLessThan(1.5);
    // The rest of the page fades, and everything is there after 300 ms
    expect(moves.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['old(root)', 'new(root)']),
    );
    expect(new Set(moves.map(({ end }) => end))).toEqual(new Set([300]));
  });

test('the landing page draws its own ticket', async ({ page }) => {
  await page.goto('/lab');
  await running(page, 'header a');
  await page.locator('header .nk-logo').click();
  await expect(page.locator('.panel')).toHaveClass(/is-playing/);
  expect((await moved(page)).map(({ name }) => name)).not.toContain(TICKET);
});

test('with less motion the page changes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/releases/recorded');
  await running(page, 'main a');
  await page.locator('.nk-nav a').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo contract');
  expect(await page.evaluate(() => window.moves.flat())).toEqual([]);
});
