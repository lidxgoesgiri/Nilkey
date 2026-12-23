import { AxeBuilder } from '@axe-core/playwright';
import { REPO_PUBLIC } from '../lib/site';
import { covered, expect, fakeApi, problem, sideways, test } from './kit';

const PAGES = [
  ...['/', '/lab', '/demo', '/releases', '/releases/recorded', '/releases/12', '/install'],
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
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
          .analyze();
        expect(
          violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target).join(', ')}`),
        ).toEqual([]);
      });
    }
  });
}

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

for (const path of ['/demo', '/releases', '/releases/12'])
  test(`without a script ${path} says what is missing`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(path);
    await expect(page.locator('noscript p')).toContainText('Reading from testnet needs JavaScript');
    await page.locator('noscript a').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Release from run 51001629575',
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
