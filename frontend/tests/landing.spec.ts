import recorded from '../data/recorded.json' with { type: 'json' };
import { expect, fakeApi, punched, reportTogether, running, scrollInto, test } from './kit';

const TICKET = '.panel .nk-ticket';
const shown = '.panel .now';

test.beforeEach(async ({ page }) => {
  await fakeApi(page);
});

test('the opening punches 21 holes, once in a visit, and Replay plays it again', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.panel')).toHaveClass(/is-playing/);
  expect(await punched(page, TICKET)).toBe(0);
  await expect.poll(() => punched(page, TICKET), { timeout: 9000 }).toBe(21);
  await expect(page.locator(shown)).toHaveCSS('opacity', '1');

  await page.getByRole('button', { name: 'Replay' }).click();
  expect(await punched(page, TICKET)).toBeLessThan(3);
  await expect.poll(() => punched(page, TICKET), { timeout: 9000 }).toBe(21);

  // After a reload, and after a visit to another page, the ticket is there at once
  await page.reload();
  expect(await punched(page, TICKET)).toBe(21);
  await expect(page.locator('.panel')).toHaveClass(/is-done/);
  await running(page, 'main a');
  await page.getByRole('link', { name: 'Run an attack' }).first().click();
  await page.waitForURL('**/lab');
  await page.goBack();
  await expect(page.locator('.panel')).toHaveClass(/is-done/);
  expect(await punched(page, TICKET)).toBe(21);

  // Also when the reload was on that other page
  await page.goto('/lab');
  await running(page, 'main button');
  await page.locator('.nk-bar .nk-logo').click();
  await expect(page.locator('.panel')).toHaveClass(/is-done/);
});

test('the ticket comes in a window that is lower than the ticket', async ({ page }) => {
  // A laptop at 400% zoom
  await page.setViewportSize({ width: 341, height: 160 });
  await page.goto('/');
  await scrollInto(page, TICKET, 0.5);
  await expect(page.locator(TICKET)).toHaveCSS('opacity', '1');
});

test('what comes on screen while the page still starts is seen', async ({ page }) => {
  await reportTogether(page);
  await page.setViewportSize({ width: 375, height: 500 });
  await page.goto('/');
  await expect(page.locator('.panel')).toHaveClass(/is-ready/);
  await scrollInto(page, TICKET, 0.5);
  await expect.soft(page.locator('.panel')).toHaveClass(/is-playing/);
  for (const number of await page.locator('.numbers li').all()) {
    await number.scrollIntoViewIfNeeded();
    await expect.soft(number).toHaveClass('is-counting');
  }
  await expect(page.locator('.numbers .n')).toHaveText(['21', '12', '36', '3'], { timeout: 6000 });

  await page.goto('/releases/recorded');
  const ticket = page.locator('.nk-say .nk-ticket');
  await expect(ticket).toHaveClass(/is-awake/);
  await ticket.locator('.nk-hole').last().scrollIntoViewIfNeeded();
  await expect(ticket).toHaveClass(/is-seen/);
});

test('the opening plays when the browser refuses storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
  });
  await page.goto('/');
  await expect.poll(() => punched(page, TICKET), { timeout: 9000 }).toBe(21);
});

test('the ticket does not wait for a script that never comes', async ({ page }) => {
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator(TICKET)).toHaveCSS('opacity', '0');
  await expect(page.locator(TICKET)).toHaveCSS('opacity', '1', { timeout: 6000 });
  expect(await punched(page, TICKET)).toBe(21);
  await expect(page.locator('.numbers .n').first()).toHaveText('21');
});

/** The whole story, standing still. */
async function expectStill(page: import('@playwright/test').Page) {
  await expect(page.locator(TICKET)).toHaveCSS('opacity', '1');
  await expect(page.locator(shown)).toHaveCSS('opacity', '1');
  await expect(page.getByRole('button', { name: 'Replay' })).toBeHidden();
  await expect(page.locator('.pin')).toHaveCSS('position', 'static');
  await expect(page.locator('.run .tk1, .run .tk2')).toHaveCount(2);
  for (const title of await page.locator('.run .hd').all())
    await expect(title).toHaveCSS('opacity', '1');
  expect(await punched(page, '.tk1')).toBe(21);
  expect(await punched(page, '.tk2')).toBe(13); // 12 passed, and the ring of the one that stopped
  await expect(page.locator('.raw')).toBeHidden();
  await expect(page.locator('.close .nk-sheet')).toHaveCSS('opacity', '0');
}

test('with reduced motion nothing moves and every section is complete', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expectStill(page);
  await scrollInto(page, '.numbers', 0.5);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the page is complete', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText('Upgrade your contract without a stored key.');
    await expect(page.locator(TICKET)).toHaveCSS('opacity', '1');
    await expect(page.locator('.pin')).toHaveCSS('position', 'static');
    await expect(page.getByRole('button', { name: 'Replay' })).toBeHidden();
    await expect(page.locator('.numbers .n')).toHaveText(['21', '12', '36', '3']);
  });
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [375, 812],
] as const)
  test(`at ${width} × ${height} the scroll runs the checks, and stops at check 13`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.pin')).toHaveCSS('position', 'sticky');
    const at = async (part: number) => {
      await scrollInto(page, '.track', part);
      return [await punched(page, '.tk1'), await punched(page, '.tk2')];
    };
    expect(await at(0)).toEqual([0, 0]);
    const [some = 0] = await at(0.3);
    expect(some).toBeGreaterThan(5);
    expect(some).toBeLessThan(21);
    expect((await at(0.57))[0]).toBe(21);
    expect((await at(0.855))[1]).toBe(12);
    expect((await at(1))[1]).toBe(13);
    await expect(page.locator('.hd4')).toHaveText('Check 13 fails. The contract stays as it is.');
    await expect(page.locator('.hd4')).toHaveCSS('opacity', '1');
    // The way back shows the same
    expect((await at(0.3))[0]).toBe(some);
  });

test('the upgrade comes with the last hole, and stays long enough to stop at', async ({ page }) => {
  await page.goto('/');
  for (const [width, height] of [
    [1366, 768],
    [375, 812],
  ] as const) {
    await page.setViewportSize({ width, height });
    const px = await page.locator('.track').evaluate(async (track) => {
      const seen = (selector: string, pseudo?: string) => {
        const style = getComputedStyle(track.querySelector(selector) as Element, pseudo);
        return style.display === 'none' ? 0 : Number(style.opacity);
      };
      const start = scrollY + track.getBoundingClientRect().top;
      const long = track.clientHeight - innerHeight;
      const px = { late: 0, upgraded: 0 };
      for (let y = 0.35 * long; y < 0.65 * long; y += 10) {
        scrollTo({ top: start + y, behavior: 'instant' });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const open = seen('.tk1 .nk-hole:last-child', '::after') === 1;
        if (open && seen('.ln1 .was') > 0) px.late += 10;
        if (open && seen('.ln1 .now') * seen('.ln1') > 0.9) px.upgraded += 10;
      }
      return px;
    });
    expect.soft(px.late, `${width} px wide: all 21 are open, and it still waits`).toBe(0);
    // One notch of a mouse wheel is 100 px: a shorter part can be jumped over
    expect.soft(px.upgraded, `${width} px wide: px of scroll`).toBeGreaterThan(100);
  }
});

test('the token comes apart, and its four values reach the ticket', async ({ page }) => {
  await page.goto('/');
  await scrollInto(page, '.split-track', 0);
  // The browser measures how much of the token fits, so the lines come after the page
  await expect(page.locator('.raw span').first()).toBeAttached();
  const token = await page.locator('.raw span').allTextContents();
  const envelope = Buffer.from(recorded.record.envelope, 'base64').toString('latin1');
  expect(token.length).toBeGreaterThan(5);
  expect(envelope).toContain(token.join('').replace('…', ''));
  await scrollInto(page, '.split-track', 1);
  for (const value of await page.locator('.split .fly').all()) {
    await expect(value).toHaveCSS('opacity', '1');
    const [here, there] = await Promise.all([
      value.boundingBox(),
      value.locator('xpath=..').boundingBox(),
    ]);
    // 7 px of padding, which no one sees, so that the paper goes along
    expect(Math.abs((here?.x ?? 0) + 7 - (there?.x ?? 999))).toBeLessThan(1.5);
  }
});

test('no value of the rule breaks in two', async ({ page }) => {
  await page.goto('/');
  const chips = page.locator('main .nk-chip');
  await expect(chips).toHaveCount(6);
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const broken = await chips.evaluateAll((all) =>
      all
        .filter(
          (chip) => chip.clientHeight > 2 * Number.parseFloat(getComputedStyle(chip).fontSize),
        )
        .map((chip) => chip.textContent),
    );
    expect(broken, `${width} px wide`).toEqual([]);
  }
});

test('the numbers are those of the recording, and count up once', async ({ page }) => {
  await page.goto('/');
  const numbers = page.locator('.numbers .n');
  await expect(numbers).toHaveText(['21', '12', '36', '3']);
  await page.locator('.numbers ul').scrollIntoViewIfNeeded();
  await expect(page.locator('.numbers .is-counting').first()).toBeVisible();
  await expect(numbers).toHaveText(['21', '12', '36', '3'], { timeout: 6000 });
  await expect(page.locator('.numbers')).toContainText(`From run ${recorded.source.run_id}`);
  await scrollInto(page, '.close', 1);
  await scrollInto(page, '.numbers', 0.5);
  await expect(numbers).toHaveText(['21', '12', '36', '3']);
});
