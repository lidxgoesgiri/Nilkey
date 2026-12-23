import type { Page } from '@playwright/test';
import attacks from '../data/attacks.json' with { type: 'json' };
import {
  answer,
  expect,
  fakeApi,
  faults,
  problem,
  type Reply,
  running,
  sideways,
  test,
} from './kit';

const IDS = attacks.map(({ id }) => id);
const run = (id: string) => `POST /attacks/${id}/runs`;
const press = (page: Page, id: string) => page.locator(`.deck [data-id="${id}"] button`).click();

/** What is wrong with the first screen as it stands now. */
const look = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const [w, h] = [innerWidth, innerHeight];
    const one = (selector: string) => document.querySelector(selector) as HTMLElement;
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    const box = (el: Element) => el.getBoundingClientRect();
    /** The text itself, not its box. */
    const ink = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const size = (el: Element) => Number.parseFloat(getComputedStyle(el).fontSize);
    const ticket = box(one('.show > .nk-ticket'));
    const end = Math.round(box(one('.hero')).bottom);
    // In a tall window the ticket would float in an empty field
    const full = Math.min(h, Math.round(0.8 * w));
    if (w >= 900 && h >= 650 && Math.abs(end - full) > (w < 1100 ? 24 : 1))
      out.push(`the first screen ends at ${end}, not at ${full}`);
    if (w < 640 && h > 600 && ticket.bottom > h)
      out.push(`the big ticket ends at ${Math.round(ticket.bottom)} of ${h}`);
    const line = one('.line');
    if (w >= 900 && box(line).height > Number.parseFloat(getComputedStyle(line).minHeight) + 1)
      out.push(`the line is ${box(line).height} px high`);

    const holes = all('.show .nk-hole').map(box);
    for (const el of all(
      '.show :is(.word b, .word > span, .word strong, .word p, .num *, dt, dd)',
    )) {
      const text = el.textContent || 'the number';
      const r = el.matches('dd, .num b') ? box(el) : ink(el);
      if (!r.width) continue;
      if (
        r.right > ticket.right - 4 ||
        r.left < ticket.left + 4 ||
        r.bottom > ticket.bottom - 2 ||
        r.top < ticket.top
      )
        out.push(`"${text}" leaves the ticket`);
      // The line under the ticket has the longest repository in full
      const long = w < 375 && text.length > 20;
      if (el.matches('dd') && el.scrollWidth > el.clientWidth + 1 && !long)
        out.push(`"${text}" is cut off`);
      // The letters, without the empty part of the line above and below
      const cut = el.matches('.word b, .num b') ? r.height * 0.2 : 2;
      const touches = (hole: DOMRect) =>
        hole.left < r.right - 1 &&
        hole.right > r.left + 1 &&
        hole.top < r.bottom - cut &&
        hole.bottom > r.top + cut;
      if (holes.some(touches)) out.push(`"${text}" touches a hole`);
    }

    const texts = all('.hero *').filter(
      (el) =>
        !el.closest('.nk-sr, script') &&
        [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
    );
    for (const el of texts) if (size(el) < 12) out.push(`"${el.textContent}" has ${size(el)} px`);

    const acts = one('.hero .acts');
    for (const button of all('.hero .acts .nk-btn')) {
      if (box(button).height > 57 || button.scrollWidth > button.clientWidth + 1)
        out.push(`the button ${button.textContent} breaks`);
      if (box(button).right > box(one('.hero .nk-wrap')).right + 1) out.push('a button is outside');
    }
    if (w >= 900) {
      if (box(acts).right > ticket.left) out.push('the buttons touch the ticket');
      if (box(one('.note')).top < box(acts).bottom) out.push('the note touches the buttons');
      if (box(one('.hero h1')).bottom > ticket.top + 1) out.push('the title touches the ticket');
      if (box(one('.hero h1')).right > w || ink(one('.hero h1')).right > w)
        out.push('the title leaves the window');
    }
    for (const title of all('.deck b')) {
      const height = Number.parseFloat(getComputedStyle(title).lineHeight);
      if (Math.round(ink(title).height / height) > 2) out.push(`${title.textContent} has 3 lines`);
      if (ink(title).right > box(title.closest('li') as Element).right + 2)
        out.push(`${title.textContent} is too wide`);
    }
    for (const button of all('.deck button'))
      if (box(button).height < 44 || box(button).width < 44)
        out.push(`${button.textContent} is hard to hit`);
    return out;
  });

for (const [width, height] of [
  ...[
    [1366, 650],
    [1440, 780],
    [1536, 730],
    [1920, 950],
    [2560, 1300],
    [1280, 650],
    [1100, 700],
    [1024, 768],
    [1024, 1366],
    [900, 800],
    [768, 1024],
    [640, 900],
    [390, 664],
    [375, 635],
    [320, 568],
  ],
] as [number, number][])
  test(`the first screen at ${width} × ${height}, in every state`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let next: Reply | undefined;
    await fakeApi(
      page,
      Object.fromEntries(IDS.map((id) => [run(id), () => next ?? { body: answer(id) }])),
    );
    await page.goto('/');
    await running(page, '.deck button');
    await page.evaluate(() => document.fonts.ready);
    const word = page.locator('.show .word');
    const check = async (state: string) => {
      expect.soft(await look(page), state).toEqual([]);
      expect.soft(await sideways(page), `${state}: wider than the window`).toBe(0);
    };
    await check('the recorded release');
    /** What comes by itself must not push the rest down. */
    const deck = () =>
      page.locator('.deck').evaluate((el) => Math.round(el.getBoundingClientRect().y + scrollY));
    const still = await deck();
    for (const id of IDS) {
      await press(page, id);
      await expect(word).toContainText('Refused');
      await check(id);
    }
    await press(page, 'recorded');
    await expect(page.locator('.line')).toContainText('All 12 attacks were refused.');
    await check('after all');
    expect.soft(await deck(), 'after all').toBe(still);

    for (const kind of ['rate-limited', 'upstream-failed', 'upstream-timeout', 'no-answer']) {
      next =
        kind === 'rate-limited' ? problem(kind, 429, { 'retry-after': '59' }) : problem(kind, 502);
      await press(page, 'rerun');
      await expect(word.locator('strong')).toBeVisible();
      await check(kind);
      await press(page, 'recorded');
    }
    next = { body: answer('replay'), wait: 1000 };
    await press(page, 'replay');
    await expect(word).toHaveText('Asking the contract…');
    await check('asking');
    await word.locator('p').evaluate((p) => {
      p.textContent = 'Still waiting. Testnet or your connection may be slow.';
    });
    await check('asking for a long time');

    next = undefined;
    await page.locator('.hero .all').click();
    await expect(page.locator('.line')).toContainText('1 refused so far.');
    expect.soft(await deck(), 'while all of them run').toBe(still);
    await page.locator('.line p').evaluate((p) => {
      p.textContent = `${p.textContent}`.replace('1 refused', '11 refused');
    });
    await check('while all of them run');
  });

const BAR = ['/', '/lab', '/demo', '/releases', '/releases/recorded', '/install', '/nothing'];
test('the bar starts where the first screen starts, on every page', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page);
  const left = (selector: string) =>
    page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().x));
  const seen: Record<string, number[]> = {};
  for (const path of BAR) {
    await page.goto(path);
    for (const width of [320, 375, 768, 1024, 1248, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      const logo = await left('.nk-bar .nk-logo');
      if (path === '/') expect(logo, `${width} px, title`).toBe(await left('.hero h1'));
      // Up to here the rest of a page is as wide
      if (width < 1250) expect(logo, `${path}, ${width} px`).toBe(await left('.nk-foot .nk-wrap'));
      seen[width] = [...(seen[width] ?? []), logo];
    }
  }
  for (const [width, all] of Object.entries(seen))
    expect(new Set(all).size, `${width} px: ${all}`).toBe(1);
});

test('the menu of a phone opens with its logo in the same place', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await fakeApi(page);
  await page.goto('/lab');
  const x = async (selector: string) => (await page.locator(selector).boundingBox())?.x;
  const was = await x('.nk-bar .nk-logo');
  await page.getByRole('button', { name: 'Menu' }).click();
  expect(await x('.nk-menu .nk-logo')).toBe(was);
});

test('no fault that a machine can find while it asks, and while all of them run', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(
    page,
    Object.fromEntries(IDS.map((id) => [run(id), { body: answer(id), wait: 2500 }])),
  );
  await page.goto('/');
  await running(page, '.deck button');
  await press(page, 'rerun');
  await expect(page.locator('.show .word')).toHaveText('Asking the contract…');
  expect(await faults(page)).toEqual([]);
  await page.locator('.hero .all').click();
  await expect(page.locator('.line')).toContainText('Sending 12 attacks');
  expect(await faults(page)).toEqual([]);
});
