import { AxeBuilder } from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import attacks from '../data/attacks.json' with { type: 'json' };
import network from '../data/network.json' with { type: 'json' };

export type Reply = {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
  wait?: number;
};
type Replies = Record<string, Reply | ((call: number) => Reply)>;

/** What the server answers when a test says nothing about a path: it is there, without a database. */
const HEALTH = {
  status: 'ok',
  version: '0.1.0',
  commit: null,
  database: 'not_configured',
  live_releases_enabled: false,
  sync: null,
};

/** An error in the form of the API. */
export const problem = (kind: string, status: number, headers = {}): Reply => ({
  status,
  headers,
  body: {
    type: `/problems/${kind}`,
    title: kind,
    status,
    detail: kind,
    request_id: 'req-test-1',
    errors: [],
  },
});

/** The answer of the API to an attack, with the token that data/attacks.json has. */
export function answer(id = 'other-environment', change = {}) {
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
    ran_at: '2026-12-23T09:30:00.000Z',
    input: { ...input, identity: '01', token: { ...input.token, signature: 'c2lnbmF0dXJl' } },
    ...change,
  };
}

/** What GitHub tells everyone about the newest run of demo-release.yml. A test changes it while the page is open. */
export async function fakeGitHub(page: Page) {
  const github = {
    status: 200,
    run: {
      id: 520010,
      status: 'completed',
      conclusion: 'success' as string | null,
      created_at: '2026-12-23T09:21:16Z',
    },
    jobs: [] as { name: string; status: string; conclusion: string | null }[],
    calls: [] as string[],
  };
  await page.route('https://api.github.com/**', async (route) => {
    const { pathname, search } = new URL(route.request().url());
    github.calls.push(pathname.replace('/repos/lidxgoesgiri/Nilkey/actions/', '') + search);
    const { status, run, jobs } = github;
    const body = pathname.endsWith('/jobs') ? { jobs } : { workflow_runs: [run] };
    await route.fulfill(asJson({ status, body: status === 200 ? body : { message: 'no' } }));
  });
  return github;
}

/** Answers for the API, by method and path, and the calls that the page made. GitHub has only a run that ended long ago. */
export async function fakeApi(page: Page, replies: Replies = {}) {
  await fakeGitHub(page);
  const calls: { key: string; body: unknown }[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/, '');
    const key = `${request.method()} ${path}`;
    calls.push({ key, body: request.postDataJSON() });
    const known = replies[key] ?? (path === '/health' ? { body: HEALTH } : undefined);
    if (!known) return route.fulfill(asJson(problem('not-found', 404)));
    const reply =
      typeof known === 'function' ? known(calls.filter((c) => c.key === key).length) : known;
    if (reply.wait) await new Promise((done) => setTimeout(done, reply.wait));
    await route.fulfill(asJson(reply)).catch(() => {}); // the page may be gone
  });
  return calls;
}
const asJson = ({ status = 200, body, headers }: Reply) => ({
  status,
  contentType: 'application/json',
  // The page reads this header from another origin
  headers: {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'retry-after',
    ...headers,
  },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

/** Every test also fails on an error in the page. */
export const test = base.extend<{ errors: undefined }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use(undefined);
      expect(errors, 'errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** Scrolls until this part of a tall section has passed, from 0 to 1. */
export const scrollInto = (page: Page, selector: string, part: number) =>
  page.evaluate(
    ([target, share]) => {
      const box = document.querySelector(target)?.getBoundingClientRect();
      if (!box) throw new Error(`no ${target}`);
      scrollTo({
        top: scrollY + box.top + (box.height - innerHeight) * share,
        behavior: 'instant',
      });
      return new Promise<void>((done) => {
        let frames = 4;
        const next = () => (frames-- ? requestAnimationFrame(next) : done());
        next();
      });
    },
    [selector, part] as const,
  );

/**
 * A browser can bring two reports in one call: that a part was not on screen, and that now it is.
 * This makes it do so every time, like for a visitor who scrolls while the page still starts.
 */
export const reportTogether = (page: Page) =>
  page.addInitScript(() => {
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(then: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const all: IntersectionObserverEntry[] = [];
        super((entries, watch) => {
          all.push(...entries);
          if (entries.some((entry) => entry.isIntersecting)) then(all.splice(0), watch);
        }, options);
      }
    };
  });

/** The faults against WCAG 2.2 AA that a machine can find. */
export async function faults(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target).join(', ')}`);
}

/** How far a page can be scrolled to the side. It should not. */
export const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** What a translator in the browser does: every text, also a later one, becomes an element of its own. */
export async function translate(page: Page) {
  await running(page, 'main button');
  await page.evaluate(async () => {
    await new Promise((done) => requestIdleCallback(done)); // React has the rest of the page too
    const change = () => {
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const found: Text[] = [];
      while (texts.nextNode()) found.push(texts.currentNode as Text);
      for (const text of found) {
        if (text.parentElement?.closest('[translate=no], font, script')) continue;
        const font = document.createElement('font');
        font.textContent = text.data.toUpperCase();
        text.replaceWith(font);
      }
    };
    change();
    new MutationObserver(change).observe(document.body, { childList: true, subtree: true });
  });
}

/** Until React has this element. A link before that loads the whole page. */
export const running = (page: Page, selector: string) =>
  page.waitForFunction(
    (target) =>
      Object.keys(document.querySelector(target) ?? {}).some((key) => key.startsWith('__react')),
    selector,
  );

/** A text under the big ticket that soon makes room for the next one. `expect` looks once in a second, this at every frame. */
export const passing = (page: Page, text: string) =>
  page.waitForFunction(
    (words) => document.querySelector('.line')?.textContent?.includes(words),
    text,
  );

/** The number of holes that a visitor sees punched. */
export const punched = (page: Page, selector: string) =>
  page.evaluate(
    (target) =>
      [...document.querySelectorAll(`${target} .nk-hole`)].filter(
        (hole) => Number(getComputedStyle(hole, '::after').opacity) > 0.5,
      ).length,
    selector,
  );

/** Links and buttons that are on the page, but under something else: a click does not reach them. */
export const covered = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const one of document.querySelectorAll<HTMLElement>(
      'main :is(a, button, summary, label, select), footer a',
    )) {
      one.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const { x, y, width, height } = one.getBoundingClientRect();
      if (!width || !one.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        continue;
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      if (!hit || !one.contains(hit))
        found.push(`${one.textContent?.trim()} is under ${hit?.className}`);
    }
    return found;
  });
