import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, fakeApi, problem, type Reply, sideways, test, translate } from './kit';

const PLAN = 'POST /setup-plans';
const TARGET = 'CCE2UYBYBM55TGEUNFTQIZCUHMM42X6JE7BK3VABCA5JNCONEZ3XILKT';
const OWNER = 'GAZYBX2DOCKGHIRXAVBEEX5V623IZDGNVPVNNWYG63T6GUH2FI2IPDGT';
const OWNER_CONTRACT = 'CDWOFXNJ6DEAUDXI6XLGR3GIU2RBRSCNQO24AWTI5G5ZJ36ZWGQCOT4C';
const ACCOUNT = 'CBDJ3ZKYTFWC2SXSW66NEDNHFDFJGKK7TNDHRTWW4GTNCEWR2AZH3VX4';

const DEPLOY = `stellar contract deploy --network testnet --source deployer \\
  --wasm-hash ${'720d1300'.repeat(8)} \\
  -- --owner ${OWNER} \\
  --rules '[{"name":"upgrade","target":"${TARGET}","identity":"${'01'.repeat(136)}"}]'`;
const YAML = `name: release\non: { workflow_dispatch: }\n${Array.from({ length: 60 }, (_, i) => `# line ${i} ${'x'.repeat(110)}`).join('\n')}\n`;

/** An answer of the API, as far as the page reads it. */
const plan = (change = {}): Reply => ({
  body: {
    network: 'testnet',
    account: ACCOUNT,
    rule_id: 1,
    upgrade_style: 'with_operator',
    identity: { hex: '01', fields: {} },
    steps: [
      {
        title: 'Create the release account',
        details: `Here \`deployer\` is the name of your key for ${OWNER}.`,
        command: DEPLOY,
      },
      { title: 'Test the key of the owner', details: 'It changes nothing.', command: 'npm run x' },
      { title: 'Hand the contract over', details: 'Here `admin` is a key.', command: 'stellar y' },
      { title: 'Commit the workflow', details: 'Save it.', command: null },
    ],
    workflow: { path: '.github/workflows/release.yml', yaml: YAML },
    warnings: [
      { code: 'environment_not_found', message: 'There is no environment production.' },
      { code: 'owner_not_found', message: `Testnet does not know the owner ${OWNER}.` },
    ],
    ...change,
  },
});

const RIGHT = {
  Repository: 'octo/token',
  'Cargo package': 'my-token',
  'Contract to upgrade': TARGET,
  Owner: OWNER,
};
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const fill = async (page: Page, values: Record<string, string> = RIGHT) => {
  for (const [name, value] of Object.entries(values)) await field(page, name).fill(value);
};
const go = (page: Page) => page.locator('form button');
const rule = (page: Page) => page.locator('.rule');
const title = (page: Page) => page.getByRole('heading', { name: 'Your install plan' });
/** What is wrong, by the name of the field. */
const whys = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.nk-field.is-bad')].map((box) => [
        box.querySelector('label, legend')?.textContent,
        box.querySelector('.why')?.textContent?.replace('Error: ', ''),
      ]),
    ),
  );

test.describe('the form', () => {
  test('what somebody types becomes the rule', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    const sentences = rule(page).locator('p');
    await expect(sentences).toHaveText([
      'Accept a release only from not filled in yet, on main.',
      "The job must come from Nilkey's release.yml and run in production.",
      'It may call only upgrade on not filled in yet.',
    ]);
    const long = `octo/${'token-with-a-long-name-'.repeat(2)}end`;
    await fill(page, { ...RIGHT, Repository: long });
    await expect(sentences.first()).toHaveText(
      'Accept a release only from octo/token-with-a-lon…name-end, on main.',
    );
    await expect(field(page, 'Repository')).toHaveValue(long);
    await expect(sentences.last()).toHaveText('It may call only upgrade on CCE2UYBY…3XILKT.');
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await sideways(page), 'a long name on a narrow phone').toBe(0);

    await page.getByRole('radio', { name: 'Any tag' }).check();
    await expect(sentences.first()).toContainText('on any tag.');
    await expect(page.getByText('Whoever can push a tag can release')).toBeVisible();
    await expect(field(page, 'Name of the branch')).toBeHidden();
    await field(page, 'Repository').fill('');
    await expect(sentences.first()).toContainText('from not filled in yet,');
  });

  test('the form goes on while the browser translates the page', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    await translate(page);
    await expect(rule(page)).toContainText('ACCEPT A RELEASE ONLY FROM');
    await page.locator('#repository').fill('octo/token');
    await page.locator('#target').fill(TARGET);
    await expect(rule(page)).toContainText('octo/token');
    await expect(rule(page).locator('.nk-chip')).toHaveText([
      'octo/token',
      'main',
      "Nilkey's release.yml",
      'production',
      'upgrade',
      'CCE2UYBY…3XILKT',
    ]);
    await page.locator('#repository').fill('');
    await expect(rule(page).locator('.nk-slot')).toHaveCount(1);
  });

  test('an owner that is a contract needs somebody who sends', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    const sender = field(page, 'Account that sends the first transaction');
    await expect(sender).toBeHidden();
    await field(page, 'Owner').fill(OWNER_CONTRACT);
    await expect(sender).toBeVisible();
    await field(page, 'Owner').fill(OWNER);
    await expect(sender).toBeHidden();
  });

  test('sent without values: a reason at each field, no request', async ({ page }) => {
    const calls = await fakeApi(page);
    await page.goto('/install');
    await field(page, 'Name of the branch').fill('');
    await go(page).click();
    expect(await whys(page)).toEqual({
      Repository: 'Use the form owner/name.',
      'Release from': 'Use letters, numbers, dots, dashes, underscores and slashes.',
      'Cargo package': 'Use letters, numbers, dashes and underscores.',
      'Contract to upgrade':
        'This is not a contract address. It starts with C and has 56 characters.',
      Owner: 'Enter an address that starts with G or C and has 56 characters.',
    });
    await expect(field(page, 'Repository')).toBeFocused();
    await expect(field(page, 'Repository')).toHaveAccessibleDescription(
      /It has to be public\. Error: Use the form owner\/name\.$/,
    );
    expect(calls.filter(({ key }) => key === PLAN)).toEqual([]);
    await expect(
      page.locator('.live[aria-live=polite]'),
      'the focus reads the first reason, and nothing reads all of them',
    ).toHaveCount(0);
  });

  test('a reason is true for what somebody typed', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    await field(page, 'Workflow file').fill('.github/workflows/release.yml');
    await field(page, 'Name of the branch').fill('fix/#12');
    await field(page, 'Owner').focus();
    expect(await whys(page)).toEqual({
      'Release from': 'Use letters, numbers, dots, dashes, underscores and slashes.',
      'Workflow file': 'Enter a name that ends in .yml or .yaml, without a path or spaces.',
    });
    await expect(page.locator('.live[aria-live=polite]:has(.why)')).toHaveCount(2);
  });

  test('the form works when the browser refuses storage', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    await expect(title(page)).toBeVisible();
  });

  test('a wrong value is marked when somebody leaves it, until it is right', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    await field(page, 'Repository').focus();
    await page.keyboard.press('Tab');
    expect(await whys(page), 'an empty field may wait').toEqual({});
    await field(page, 'Workflow file').fill('release.sh');
    expect(await whys(page), 'not while typing').toEqual({});
    await page.keyboard.press('Tab');
    expect(await whys(page)).toEqual({
      'Workflow file': 'Enter a name that ends in .yml or .yaml, without a path or spaces.',
    });
    await field(page, 'Workflow file').fill('release.y');
    expect(Object.keys(await whys(page))).toEqual(['Workflow file']);
    await field(page, 'Workflow file').fill('release.yml');
    expect(await whys(page)).toEqual({});
    await expect(field(page, 'Workflow file')).not.toHaveAttribute('aria-invalid');
  });

  test('a reason waits for the pointer, so the click meets the button', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    await fill(page, { ...RIGHT, Owner: 'alice' });
    await go(page).scrollIntoViewIfNeeded();
    const box = await go(page).boundingBox();
    if (!box) throw new Error('no button');
    await page.mouse.move(box.x + box.width / 2, box.y + 4);
    await page.mouse.down();
    await page.waitForTimeout(100);
    expect(await whys(page)).toEqual({});
    await page.mouse.up();
    await expect.poll(() => whys(page)).toHaveProperty('Owner');
    await expect(field(page, 'Owner'), 'the form was sent').toBeFocused();
  });

  test('values stay after a reload, and before the script runs', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/install');
    await fill(page);
    await page.getByRole('radio', { name: 'Any tag' }).check();
    await page.reload();
    for (const [name, value] of Object.entries(RIGHT))
      await expect(field(page, name)).toHaveValue(value);
    await expect(page.getByRole('radio', { name: 'Any tag' })).toBeChecked();
    await expect(rule(page)).toContainText('octo/token, on any tag.');

    await page.evaluate(() => sessionStorage.clear());
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    await page.route('**/_next/static/**/*.js', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/install', { waitUntil: 'commit' });
    await field(page, 'Repository').fill('octo/early');
    release();
    await expect(rule(page)).toContainText('octo/early');
    await expect(field(page, 'Repository')).toHaveValue('octo/early');
  });

  test('without a script it says what is missing', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/install');
    await expect(page.locator('noscript p')).toBeVisible();
    await expect(page.locator('noscript p')).toHaveText('Making a plan needs JavaScript.');
    await context.close();
  });
});

test.describe('the plan', () => {
  test('one press sends one request, with these values', async ({ page }) => {
    const calls = await fakeApi(page, { [PLAN]: { ...plan(), wait: 700 } });
    await page.goto('/install');
    await expect(page.getByText('Your plan appears here.')).toBeVisible();
    await fill(page, { ...RIGHT, Repository: ' octo/token ' });
    await go(page).dblclick();
    await expect(go(page)).toHaveAccessibleName('Making the plan…');
    await expect(field(page, 'Owner')).toBeDisabled();
    await expect(page.locator('#plan [role=status]')).toHaveText('Making the plan…');
    await expect(title(page)).toBeFocused();
    await expect(field(page, 'Owner')).toBeEnabled();
    expect(calls.filter(({ key }) => key === PLAN)).toEqual([
      {
        key: PLAN,
        body: {
          repository: 'octo/token',
          ref: { kind: 'branch', name: 'main' },
          workflow_file: 'release.yml',
          environment: 'production',
          cargo_package: 'my-token',
          target: TARGET,
          owner: OWNER,
        },
      },
    ]);
    // The page goes to the plan by itself
    await expect
      .poll(() => title(page).evaluate((h) => h.getBoundingClientRect().top))
      .toBeLessThan(200);
  });

  test('a tag, and an owner that is a contract', async ({ page }) => {
    const calls = await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page, { ...RIGHT, Owner: OWNER_CONTRACT });
    await field(page, 'Account that sends the first transaction').fill(OWNER);
    await page.getByRole('radio', { name: 'Any tag' }).check();
    await page.keyboard.press('Enter');
    await expect(title(page)).toBeVisible();
    expect(calls.find(({ key }) => key === PLAN)?.body).toMatchObject({
      ref: { kind: 'any_tag' },
      owner: OWNER_CONTRACT,
      deployer: OWNER,
    });
  });

  test('says who releases, what to fix, and the four steps', async ({ page }) => {
    await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    const box = page.locator('#plan');
    await expect(box.locator('dd')).toHaveText([/^CBDJ3ZKY…ZH3VX4/, 'Stellar testnet', '1']);
    await expect(box.locator('.nk-notice strong')).toHaveText([
      'Fix this first',
      'Also check this',
    ]);
    await expect(box.locator('.nk-notice p').last()).toHaveText(
      'Testnet does not know the owner GAZYBX2D…2IPDGT.',
    );
    await expect(box).toContainText('This page never asks for a key.');
    const steps = box.locator('.nk-step');
    await expect(steps).toHaveCount(4);
    await expect(steps.first()).toContainText(
      'Here deployer is the name of your key for GAZYBX2D…',
    );
    await expect(steps.first().locator('pre')).toHaveText(DEPLOY);
    await expect(steps.nth(1)).toContainText('Do not skip this step.');
    await expect(steps.nth(3).locator('pre')).toHaveText(YAML);
  });

  test('a step without a command has none, and the file is in the last step', async ({ page }) => {
    const { steps } = plan().body as { steps: object[] };
    await fakeApi(page, {
      [PLAN]: plan({ steps: steps.map((s, i) => (i ? { ...s, command: null } : s)), warnings: [] }),
    });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    await expect(title(page)).toBeVisible();
    const blocks = await page
      .locator('.nk-step')
      .evaluateAll((all) => all.map((step) => step.querySelectorAll('pre').length));
    expect(blocks).toEqual([1, 0, 0, 1]);
    await expect(page.locator('#plan .nk-notice')).toHaveCount(0);
  });

  test('a command can be copied, the file copied and downloaded', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    const clip = () =>
      page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'));
    const [first, last] = [page.locator('.nk-step').first(), page.locator('.nk-step').last()];
    await first.getByRole('button', { name: 'Copy command' }).click();
    await expect(first.getByRole('status')).toHaveText('Copied');
    expect(await clip()).toBe(DEPLOY);
    await last.getByRole('button', { name: 'Copy workflow' }).click();
    await expect(last.getByRole('status')).toHaveText('Copied');
    expect(await clip()).toBe(YAML);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      last.getByRole('button', { name: 'Download release.yml' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('release.yml');
    expect(await readFile(await download.path(), 'utf8')).toBe(YAML);
  });

  test('a changed form makes the plan old, the same form makes it good again', async ({ page }) => {
    const calls = await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    const copy = page.locator('#plan').getByRole('button', { name: /^(Copy|Download)/ });
    await expect(copy).toHaveCount(6);
    const off = () => page.locator('#plan [aria-disabled=true]').count();
    expect(await off()).toBe(0);
    await field(page, 'Environment').fill('staging');
    const old = page.locator('#plan').getByText('You changed the form.');
    await expect(old).toBeVisible();
    expect(await off()).toBe(6);
    await field(page, 'Environment').fill('production');
    await expect(old).toBeHidden();
    expect(await off()).toBe(0);

    await field(page, 'Environment').fill('staging');
    await page.locator('#plan').getByRole('button', { name: 'Get the plan' }).click();
    await expect(title(page)).toBeFocused();
    await expect(old).toBeHidden();
    expect(calls.filter(({ key }) => key === PLAN)).toHaveLength(2);
  });

  test('a branch without a name is not any tag', async ({ page }) => {
    await fakeApi(page, { [PLAN]: plan() });
    await page.goto('/install');
    await fill(page);
    await field(page, 'Name of the branch').fill('');
    await page.getByRole('radio', { name: 'Any tag' }).check();
    await go(page).click();
    await expect(title(page)).toBeVisible();
    await page.getByRole('radio', { name: 'One branch' }).check();
    await expect(page.getByText('You changed the form.')).toBeVisible();
  });

  for (const [width, height] of [
    [375, 667],
    [1280, 720],
  ] as const)
    test(`${width} px: another plan fails, the page shows why, and the first plan stays`, async ({
      page,
    }) => {
      await fakeApi(page, {
        [PLAN]: (call) => (call === 1 ? plan() : problem('upstream-failed', 502)),
      });
      await page.setViewportSize({ width, height });
      await page.goto('/install');
      await fill(page);
      await go(page).click();
      await expect(title(page)).toBeFocused();
      await field(page, 'Repository').fill('octo/other');
      await page.locator('#plan').getByRole('button', { name: 'Get the plan' }).click();
      const alert = page.locator('form [role=alert]');
      await expect(alert).toContainText('did not answer.');
      // Between the bar and the lower edge
      await expect
        .poll(async () => {
          const { y = 0, height: h = 0 } = (await alert.boundingBox()) ?? {};
          return y >= 68 && y + h <= height;
        })
        .toBe(true);
      await expect(title(page)).toBeAttached();
      await expect(page.getByText('You changed the form.')).toBeAttached();
    });
});

test.describe('the server says no', () => {
  const refusal = (kind: string, status: number, body: object): Reply => {
    const reply = problem(kind, status);
    return { ...reply, body: { ...(reply.body as object), ...body } };
  };
  const errors = (at: string, why: string) =>
    refusal('invalid-request', 400, { errors: [{ field: at, problem: why }] });

  const cases: [string, Reply, Record<string, string>][] = [
    [
      'an address with a typing error',
      errors('body.target', 'must match format "stellar-contract"'),
      {
        'Contract to upgrade':
          'This is not a contract address. It starts with C and has 56 characters.',
      },
    ],
    [
      'the owner is the contract itself',
      errors('body.owner', 'is the contract to upgrade, so the workflow could replace its code'),
      { Owner: 'Owner is the contract to upgrade, so the workflow could replace its code.' },
    ],
    [
      'the name of the branch',
      errors('body.ref.name', 'must match pattern'),
      { 'Release from': 'Use letters, numbers, dots, dashes, underscores and slashes.' },
    ],
    [
      'a repository that is not public',
      refusal('repository-unavailable', 422, {}),
      {
        Repository:
          'GitHub does not show this repository to everyone. Check the name, or make the repository public. A private repository needs your own server.',
      },
    ],
    [
      'a contract without upgrade()',
      refusal('target-unsupported', 422, { detail: 'The contract has no upgrade(BytesN)' }),
      {
        'Contract to upgrade':
          'Nilkey cannot release this contract. The contract has no upgrade(BytesN). Check the address, or give the contract an upgrade function.',
      },
    ],
    [
      'a contract that is refused without a reason',
      refusal('target-unsupported', 422, { detail: undefined }),
      {
        'Contract to upgrade':
          'Nilkey cannot release this contract. Check the address, or give the contract an upgrade function.',
      },
    ],
    [
      'a contract that is not there',
      refusal('target-unsupported', 422, {
        detail: `Testnet has no contract ${TARGET} with an interface`,
      }),
      {
        'Contract to upgrade':
          'Nilkey cannot release this contract. Testnet has no contract CCE2UYBY…3XILKT with an interface. Check the address, or give the contract an upgrade function.',
      },
    ],
  ];
  for (const [name, reply, expected] of cases)
    test(`at the field: ${name}`, async ({ page }) => {
      await fakeApi(page, { [PLAN]: reply });
      await page.goto('/install');
      await fill(page);
      await go(page).click();
      await expect(page.locator('.nk-field.is-bad')).toHaveCount(1);
      expect(await whys(page)).toEqual(expected);
      await expect(page.locator('[aria-invalid]')).toBeFocused();
      await expect(page.locator('form [role=alert]')).toHaveCount(0);
      await expect(page.getByText('Your plan appears here.')).toBeVisible();
      await page.setViewportSize({ width: 320, height: 700 });
      expect(await sideways(page)).toBe(0);
    });

  test('above the button: a failure of the server or the node', async ({ page }) => {
    await fakeApi(page, {
      [PLAN]: (call) =>
        call === 1
          ? problem('upstream-failed', 502)
          : call === 2
            ? refusal('invalid-request', 400, { errors: [{ field: 'body', problem: 'odd' }] })
            : plan(),
    });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    const alert = page.locator('form [role=alert]');
    await expect(alert).toContainText('The Stellar node or GitHub did not answer.');
    await expect(alert).toContainText('Your input is still here. Try again in a moment.');
    await expect(alert).toContainText('Request ID req-test-1');
    await expect(field(page, 'Repository')).toHaveValue('octo/token');
    await go(page).click();
    await expect(alert).toContainText('Some fields are not right.');
    await go(page).click();
    await expect(title(page)).toBeFocused();
    await expect(alert).toHaveCount(0);
  });

  test('too many requests: it counts down, then the button works again', async ({ page }) => {
    const calls = await fakeApi(page, {
      [PLAN]: (call) =>
        call === 1 ? problem('rate-limited', 429, { 'retry-after': '2' }) : plan(),
    });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    const alert = page.locator('form [role=alert]');
    await expect(alert).toContainText('Try again in 2 seconds.');
    await expect(go(page)).toHaveAttribute('aria-disabled', 'true');
    await go(page).click({ force: true });
    await expect(field(page, 'Owner'), 'the form can be changed').toBeEnabled();
    await expect(alert).toHaveCount(0, { timeout: 4000 });
    expect(calls.filter(({ key }) => key === PLAN)).toHaveLength(1);
    await go(page).click();
    await expect(title(page)).toBeFocused();
  });

  test('without a connection, and when it is back', async ({ page, context }) => {
    await page.goto('/install');
    await fill(page);
    await context.setOffline(true);
    await go(page).click();
    const alert = page.locator('form [role=alert]');
    await expect(alert).toContainText('You are offline.');
    await context.setOffline(false);
    await expect(alert).toHaveCount(0);
    await expect(field(page, 'Owner')).toHaveValue(OWNER);
  });

  test('a slow answer: the page says so', async ({ page }) => {
    await fakeApi(page, { [PLAN]: { ...plan(), wait: 5700 } });
    await page.goto('/install');
    await fill(page);
    await go(page).click();
    await expect(page.locator('#plan [role=status]')).toHaveText(
      'Still waiting. Testnet or your connection may be slow.',
      { timeout: 6000 },
    );
    await expect(title(page)).toBeFocused();
  });
});

test('nothing is wider than the screen, and every button of a step is in view', async ({
  page,
}) => {
  await fakeApi(page, { [PLAN]: plan() });
  await page.goto('/install');
  await fill(page);
  for (const width of [320, 375, 640, 768, 1024, 1100, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await go(page).click();
    await expect(title(page)).toBeFocused();
    const { wider, tall } = await page.evaluate(() => ({
      wider: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tall: Math.max(...[...document.querySelectorAll('pre')].map((pre) => pre.clientHeight)),
    }));
    expect(wider, `${width} px`).toBeLessThanOrEqual(0);
    expect(tall, `${width} px`).toBeLessThanOrEqual(width < 1100 ? 240 : 420);
  }
});

test('with less motion nothing moves, and the page still goes to the plan', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, { [PLAN]: plan() });
  await page.goto('/install');
  await fill(page);
  await go(page).click();
  await expect(title(page)).toBeFocused();
  const moves = await page.evaluate(() =>
    document
      .getAnimations()
      .flatMap((one) => (one.effect as KeyframeEffect).getKeyframes())
      .filter((frame) => ['translate', 'scale', 'transform'].some((name) => name in frame)),
  );
  expect(moves).toEqual([]);
  expect(await title(page).evaluate((h) => h.getBoundingClientRect().top)).toBeLessThan(200);
});
