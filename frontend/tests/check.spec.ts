import type { Page } from '@playwright/test';
import { withNilkey } from '../app/check/files';
import { expect, fakeApi, faults, running, sideways, test, translate } from './kit';

type Repo = {
  /** Its workflow files. GitHub does not give the ones that are null. */
  files?: Record<string, string | null>;
  status?: number;
  headers?: Record<string, string>;
  wait?: number;
};

/** GitHub with these repositories. For any other one the connection breaks. Returns what was asked. */
async function fakeRepos(page: Page, repos: Record<string, Repo>) {
  const asked: string[] = [];
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'retry-after, x-ratelimit-remaining, x-ratelimit-reset',
  };
  await page.route('https://api.github.com/repos/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/repos/', '');
    asked.push(path);
    const [owner, name, folder] = path.split('/');
    const repo = repos[`${owner}/${name}`];
    if (!repo) return route.abort();
    const { files, status = folder && !files ? 404 : 200, wait = 0 } = repo;
    const at = `${owner}/${name}`;
    const list = Object.keys(files ?? {}).map((file) => ({
      type: 'file',
      name: file,
      size: repo.files?.[file]?.length ?? 0,
      html_url: `https://github.com/${at}/blob/trunk/.github/workflows/${file}`,
      download_url: `https://raw.githubusercontent.com/${at}/trunk/.github/workflows/${encodeURIComponent(file)}`,
    }));
    const others = [
      { type: 'dir', name: 'old.yml' },
      { type: 'file', name: 'README.md' },
    ];
    await new Promise((done) => setTimeout(done, wait));
    await route
      .fulfill({ status, json: [...list, ...others], headers: { ...headers, ...repo.headers } })
      .catch(() => {}); // the page asked for something else
  });
  await page.route('https://raw.githubusercontent.com/**', (route) => {
    const [, owner, name, , , , file = ''] = new URL(route.request().url()).pathname.split('/');
    const body = repos[`${owner}/${name}`]?.files?.[decodeURIComponent(file)] ?? null;
    return route.fulfill({ status: body === null ? 500 : 200, body: body ?? '', headers });
  });
  return asked;
}

const steps = (...lines: string[]) => ['jobs:', '  a:', '    steps:', ...lines].join('\n');
const value = (expression: string) => `\${{ ${expression} }}`;
const secret = (name: string) => value(`secrets.${name}`);
const deploy = (key = 'MY_KEY') =>
  steps(
    '      - name: Deploy',
    '        env:',
    `          KEY: ${secret(key)}`,
    '        run: |',
    '          stellar contract deploy \\',
    '            --wasm target/wasm32v1-none/release/token.wasm \\',
    '            --source "$KEY" --network testnet',
  );
const KEEPER = [
  '      - env:',
  `          STELLAR_KEEPER_SECRET: ${secret('STELLAR_KEEPER_SECRET')}`,
  '        run: node extend.mjs',
];
const SCRIPT = steps(...KEEPER);
const PLAIN = steps('      - run: echo');
const BUILD = steps('      - run: stellar contract build');
const OWN = steps(
  '      - run: stellar keys generate me --fund',
  '      - run: stellar contract deploy --source me',
);
const LOGIN = steps('      - run: ./login.sh', '      - run: stellar contract deploy --source me');
/** A job that is a reusable workflow, and what it gives to that. */
const call = (...secrets: string[]) =>
  ['jobs:', '  a:', '    uses: acme/stellar-ci/.github/workflows/release.yml@v1', ...secrets].join(
    '\n',
  );
/** A name that depends on the run. It has no place to break. */
const ANY = "secrets[format('{0}_SOROBAN_DEPLOYER_SECRET_KEY', github.event.inputs.network)]";

const field = (page: Page) => page.locator('#repo');
const button = (page: Page) => page.locator('.nk-ask button');
const ask = async (page: Page, typed: string) => {
  await field(page).fill(typed);
  await button(page).click();
};
/** What the page says: the heading of the blue part, or of the notice. */
const title = (page: Page) => page.locator('.finding h2, main .nk-notice strong');
const said = (page: Page) => page.locator('.finding .text p');
const told = (page: Page) => page.locator('main > .nk-wrap > [role=status]');
const old = (page: Page) => page.locator('.card.is-old');
const fresh = (page: Page) => page.locator('.card.is-new');
/** The server sends the example, also when the address has a repository. So wait for the answer first. */
const without = (page: Page) => page.getByRole('button', { name: 'Show the file without a key' });
const plan = (page: Page) => page.locator('.finding').getByRole('link');
/** How many pixels stick out: of a file from its paper, or of the words and the paper from their column. */
const beside = (page: Page) =>
  page.locator('.finding').evaluateAll((findings) =>
    findings.reduce((most, finding) => {
      const right = (of: Element | Range) => of.getBoundingClientRect().right;
      const edge = right(finding) - Number.parseFloat(getComputedStyle(finding).paddingRight);
      const [say, paper] = finding.children as unknown as [Element, Element];
      const isBelow = paper.getBoundingClientRect().top >= say.getBoundingClientRect().bottom;
      const words = document.createRange();
      words.selectNodeContents(say.querySelector('.text') ?? say);
      return Math.max(
        most,
        right(words) - (isBelow ? edge : paper.getBoundingClientRect().left),
        right(paper) - edge,
        ...[...paper.querySelectorAll('.card:not(.is-other) li *')].map(
          (part) => right(part) - right(paper),
        ),
      );
    }, 0),
  );

const KEYED = { files: { 'ci.yml': PLAIN, 'deploy.yml': deploy() } };
const FOUND = 'deploy.yml stores a key.';

test.beforeEach(async ({ page }) => {
  await fakeApi(page);
});

test.describe('the example', () => {
  test('is ours, says so, and asks nobody', async ({ page }) => {
    const asked = await fakeRepos(page, {});
    await page.goto('/check');
    await expect(title(page)).toHaveText('This is what it looks for.');
    await expect(said(page).first()).toHaveText(
      'A stored secret that signs on Stellar. In this example, deploy.yml gives DEPLOYER_SECRET to stellar contract upload in line 16.',
    );
    await expect(old(page)).toContainText('Example');
    await expect(old(page).locator('mark')).toHaveText([
      secret('DEPLOYER_SECRET'),
      '$DEPLOYER_SECRET',
      '$DEPLOYER_SECRET',
    ]);
    await expect(old(page).locator('li')).toHaveCount(14);
    await expect(old(page).locator('li').last()).toHaveText(/^21\D/);
    await expect(page.getByRole('heading', { name: /workflow file/ })).toHaveCount(0);
    await expect(told(page)).toHaveText('');
    expect(asked).toEqual([]);
  });

  for (const width of [1440, 390])
    test(`${width} px: the file without a key, and back, with the keyboard`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/check');
      await running(page, '.finding button');
      await without(page).focus();
      await page.keyboard.press('Enter');
      await expect(title(page)).toHaveText('With Nilkey, GitHub signs instead.');
      await expect(title(page)).toBeFocused();
      await expect(fresh(page)).toBeVisible();
      await expect(old(page)).toBeHidden();
      await expect(fresh(page).locator('.name')).toHaveText('release.yml');
      const lines = await fresh(page).locator('code').allTextContents();
      expect(lines, 'the file of the README').toEqual(
        withNilkey('token')
          .trim()
          .split('\n')
          .map((line) => line.trim()),
      );
      // On a phone the file is below the words, and its first lines stay in view
      await expect(fresh(page).locator('li').nth(2)).toBeInViewport();

      await page.keyboard.press('Tab');
      await expect(plan(page)).toBeFocused();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(title(page)).toHaveText('This is what it looks for.');
      await expect(title(page)).toBeFocused();
      await expect(old(page)).toBeVisible();
      await expect(fresh(page)).toBeHidden();
    });

  test('its plan starts with an empty form', async ({ page }) => {
    await page.goto('/check');
    await without(page).click();
    await plan(page).click();
    await expect(page).toHaveURL('/install');
    await expect(page.getByRole('textbox', { name: 'Repository' })).toHaveValue('');
  });

  test('is there without a script, which reading needs', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/');
    await field(page).fill('octo/token');
    await field(page).press('Enter');
    await expect(page).toHaveURL('/check?repo=octo%2Ftoken');
    await expect(page.locator('noscript p')).toHaveText('Reading a repository needs JavaScript.');
    await expect(title(page)).toHaveText('This is what it looks for.');
    await expect(without(page)).toBeHidden();
    await context.close();
  });
});

test.describe('the question', () => {
  test('understands what somebody types or pastes, and asks once', async ({ page }) => {
    const asked = await fakeRepos(page, { 'octo/token': KEYED });
    await page.goto('/check');
    for (const typed of [
      ' octo/token ',
      'https://github.com/octo/token',
      'http://www.github.com/octo/token/tree/main/src?x=1#top',
      'github.com/octo/token.git',
      'git@github.com:octo/token.git',
    ]) {
      asked.length = 0;
      await ask(page, typed);
      await expect(title(page), typed).toHaveText(FOUND);
      expect(asked, typed).toEqual(['octo/token/contents/.github/workflows']);
      await expect(field(page), typed).toHaveValue('octo/token');
      await expect(page).toHaveURL('/check?repo=octo/token');
    }
  });

  test('a wrong name gets a reason and no request', async ({ page }) => {
    const asked = await fakeRepos(page, {});
    await page.goto('/check');
    for (const [typed, why] of [
      ['', 'Enter a repository.'],
      ['  ', 'Enter a repository.'],
      ['nilkey', 'Use the form owner/name.'],
      ['my repo/x', 'Use the form owner/name.'],
      ['https://example.com/octo/token', 'Use the form owner/name.'],
    ] as const) {
      await ask(page, typed);
      await expect(page.locator('.why'), typed).toHaveText(`Error: ${why}`);
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
      await expect(field(page)).toHaveAccessibleDescription(
        `owner/name, or its address on GitHub. It has to be public. Error: ${why}`,
      );
    }
    await field(page).press('x');
    await expect(page.locator('.why')).toHaveCount(0);
    await expect(field(page)).not.toHaveAttribute('aria-invalid');
    expect(asked).toEqual([]);
  });

  test('the newest one wins, and a wrong name does not stop it', async ({ page }) => {
    await fakeRepos(page, {
      'octo/slow': { ...KEYED, wait: 1200 },
      'octo/quick': { files: { 'ci.yml': PLAIN } },
    });
    await page.goto('/check');
    await ask(page, 'octo/slow');
    await expect(title(page)).toHaveText('Reading the workflows of octo/slow');
    await expect(page.locator('.finding')).toHaveAttribute('aria-busy', 'true');
    await expect(told(page)).toHaveText('Reading the workflows of octo/slow');
    await ask(page, 'octo/quick');
    await expect(title(page)).toHaveText('This workflow does not use the Stellar CLI.');
    await page.waitForTimeout(1500);
    await expect(title(page)).toHaveText('This workflow does not use the Stellar CLI.');

    await ask(page, 'octo/slow');
    await ask(page, 'nilkey');
    await expect(title(page)).toHaveText(FOUND);
  });

  test('a shared address asks at once, and the way back asks again', async ({ page }) => {
    const asked = await fakeRepos(page, { 'octo/token': KEYED });
    await page.goto('/check?repo=https://github.com/octo/token');
    await expect(title(page)).toHaveText(FOUND);
    await expect(field(page)).toHaveValue('octo/token');
    await expect(page).toHaveURL('/check?repo=octo/token');
    await page.locator('.nk-nav a', { hasText: 'Lab' }).click();
    await expect(page).toHaveURL('/lab');
    await page.goBack();
    await expect(title(page)).toHaveText(FOUND);
    expect(asked).toHaveLength(2);
  });

  test('starts on the landing page too', async ({ page }) => {
    const asked = await fakeRepos(page, { 'octo/token': KEYED });
    await page.goto('/');
    await running(page, '#repo');
    await page.getByRole('textbox', { name: 'Is yours one of them?' }).fill('octo/token');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText(FOUND);
    await expect(page).toHaveURL('/check?repo=octo/token');
    expect(asked).toEqual(['octo/token/contents/.github/workflows']);

    await page.goBack();
    await running(page, '#repo');
    await field(page).fill('');
    await button(page).click();
    await expect(title(page)).toHaveText('This is what it looks for.');
    await expect(page.locator('.why')).toHaveCount(0);

    await page.goBack();
    await running(page, '#repo');
    await field(page).fill('nilkey');
    await button(page).click();
    await expect(page.locator('.why')).toHaveText('Error: Use the form owner/name.');
    await expect(field(page)).toHaveValue('nilkey');
  });
});

const RESULTS: [what: string, Repo['files'], title: string, text: string, list: string[]][] = [
  [
    'a key',
    KEYED.files,
    FOUND,
    'deploy.yml gives MY_KEY to stellar contract deploy in line 8.',
    ['deploy.yml Stores MY_KEY, in line 6.', 'ci.yml No Stellar key found.'],
  ],
  [
    'keys in more than one file',
    { 'a.yaml': SCRIPT, 'ci.yml': PLAIN, 'deploy.yml': deploy(), 'release.yml': deploy('B_KEY') },
    '2 of 4 workflows store a key.',
    'deploy.yml gives MY_KEY to stellar contract deploy in line 8.',
    [
      'deploy.yml Stores MY_KEY, in line 6.',
      'release.yml Stores B_KEY, in line 6.',
      'a.yaml Takes STELLAR_KEEPER_SECRET, in line 5. The file does not show what uses it.',
      'ci.yml No Stellar key found.',
    ],
  ],
  [
    'two keys in one file',
    { 'deploy.yml': `${deploy()} && stellar tx sign --sign-with-key ${secret('B_KEY')}` },
    'deploy.yml stores 2 keys.',
    'deploy.yml gives MY_KEY to stellar contract deploy in line 8.',
    ['deploy.yml Stores MY_KEY and B_KEY, in lines 6 and 10.'],
  ],
  [
    'a key, and one for a script',
    { 'deploy.yml': [deploy(), ...KEEPER].join('\n') },
    FOUND,
    'deploy.yml gives MY_KEY to stellar contract deploy in line 8.',
    [
      'deploy.yml Stores MY_KEY, in line 6. Takes STELLAR_KEEPER_SECRET, in line 12. The file does not show what uses it.',
    ],
  ],
  [
    'a key whose name depends on the run',
    { 'deploy.yml': steps(`      - run: stellar contract deploy --source ${value(ANY)}`) },
    FOUND,
    `deploy.yml gives ${ANY} to stellar contract deploy in line 4.`,
    [`deploy.yml Stores ${ANY}, in line 4.`],
  ],
  [
    'a key for a script',
    { 'keeper.yml': SCRIPT },
    'keeper.yml takes a secret that looks like a key.',
    'keeper.yml gives STELLAR_KEEPER_SECRET to something that this page does not read, such as a script or a reusable workflow.',
    ['keeper.yml Takes STELLAR_KEEPER_SECRET, in line 5. The file does not show what uses it.'],
  ],
  [
    'a key for a reusable workflow',
    {
      'ci.yml': PLAIN,
      'release.yml': call('    secrets:', `      signing_key: ${secret('CI_SECRET_KEY')}`),
    },
    'release.yml takes a secret that looks like a key.',
    'release.yml gives CI_SECRET_KEY to something that this page does not read, such as a script or a reusable workflow.',
    [
      'release.yml Takes CI_SECRET_KEY, in line 5. The file does not show what uses it.',
      'ci.yml No Stellar key found.',
    ],
  ],
  [
    'every secret for a reusable workflow',
    {
      'build.yml': BUILD,
      'ci.yml': call('    secrets: inherit'),
      'release.yml': withNilkey('token'),
    },
    'This page cannot tell.',
    'ci.yml gives secrets to a reusable workflow in line 4. This page does not look inside that one.',
    [
      'ci.yml Gives secrets to a reusable workflow in line 4. This page does not look inside that one.',
      'release.yml Uses Nilkey. No stored key found.',
      'build.yml Uses the Stellar CLI. No stored key found.',
    ],
  ],
  [
    'a key from somewhere else',
    { 'ci.yml': OWN, 'deploy.yml': LOGIN, 'release.yml': withNilkey('token') },
    'This page cannot tell.',
    'deploy.yml runs stellar contract deploy in line 5. The file shows no stored key for it.',
    [
      'deploy.yml Runs stellar contract deploy in line 5. The file shows no stored key for it.',
      'release.yml Uses Nilkey. No stored key found.',
      'ci.yml Makes a new key in each run.',
    ],
  ],
  [
    'our workflow',
    { 'ci.yml': PLAIN, 'release.yml': withNilkey('token') },
    'This repository uses Nilkey.',
    'No stored key found in these 2 workflows. GitHub signs each release, and the contract runs 21 checks on it.',
    ['release.yml Uses Nilkey. No stored key found.', 'ci.yml No Stellar key found.'],
  ],
  [
    'a key for each run',
    { 'smoke.yml': OWN },
    'No stored key found in this workflow.',
    'smoke.yml makes a new key in each run, so there is nothing to store.',
    ['smoke.yml Makes a new key in each run.'],
  ],
  [
    'the CLI without a key',
    { 'ci.yml': PLAIN, 'build.yml': BUILD },
    'No stored key found in these 2 workflows.',
    'A key on a laptop, on a server or in another repository does not show here.',
    ['build.yml Uses the Stellar CLI. No stored key found.', 'ci.yml No Stellar key found.'],
  ],
  [
    'no Stellar at all',
    { 'ci.yml': PLAIN, 'docs.yml': '' },
    'None of these 2 workflows use the Stellar CLI.',
    'No stored key found. A key on a laptop, on a server or in another repository does not show here.',
    ['ci.yml No Stellar key found.', 'docs.yml No Stellar key found.'],
  ],
];
const EVERY = Object.fromEntries(
  RESULTS.map(([, files], i) => [`octo/r${i}`, { files }] satisfies [string, Repo]),
);
const nameOf = (state: string) => `octo/r${RESULTS.findIndex(([what]) => what === state)}`;
const [MANY, ELSEWHERE, GIVEN, OURS, MADE] = [
  'keys in more than one file',
  'a key from somewhere else',
  'every secret for a reusable workflow',
  'our workflow',
  'a key for each run',
].map(nameOf) as [string, string, string, string, string];

test.describe('the answer', () => {
  for (const [i, [what, , wanted, text, list]] of RESULTS.entries())
    test(`${what}: ${wanted}`, async ({ page }) => {
      await fakeRepos(page, EVERY);
      await page.goto('/check');
      await ask(page, `octo/r${i}`);
      await expect(title(page)).toHaveText(wanted);
      await expect(said(page).first()).toHaveText(text);
      await expect(told(page)).toHaveText(`${wanted} ${text}`);
      await expect(page.locator('.files h2')).toHaveText(
        list.length === 1 ? 'The only workflow file' : `${list.length} workflow files`,
      );
      const rows = await page.locator('.files .about').allInnerTexts();
      expect(rows.map((row) => row.replaceAll(/\s+/g, ' ').trim())).toEqual(list);
    });

  test('shows another file with a key, and says which one is there', async ({ page }) => {
    await fakeRepos(page, EVERY);
    await page.goto('/check');
    await ask(page, MANY);
    await expect(old(page).locator('.name')).toHaveText('deploy.yml');
    const rows = page.locator('.files li');
    await expect(rows.first()).toContainText('Shown above');
    await expect(rows.last().getByRole('button')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show a.yaml' }).click();
    await expect(old(page).locator('.name')).toHaveText('a.yaml');
    await expect(title(page)).toBeFocused();
    await expect(title(page)).toHaveText('2 of 4 workflows store a key.');
    await expect(said(page)).toHaveText([
      'a.yaml gives STELLAR_KEEPER_SECRET to something that this page does not read, such as a script or a reusable workflow.',
      'Look there to see what it signs.',
    ]);
    await expect(rows.nth(2)).toContainText('Shown above');
    await expect(page.getByRole('button', { name: 'Show deploy.yml' })).toBeVisible();
  });

  test('has the line of the key on the paper, also in a long file', async ({ page }) => {
    const before = Array.from({ length: 300 }, (_, i) => `  # comment ${i + 1}`);
    const long = ['on: push', ...before, deploy(), `# ${'x'.repeat(3000)}`].join('\r\n');
    await fakeRepos(page, { 'octo/long': { files: { 'deploy.yml': long } } });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/check?repo=octo/long');
    await expect(title(page)).toHaveText(FOUND);
    await expect(old(page).locator('li.is-key .no')).toHaveText(['307', '311']);
    await expect(old(page).locator('mark')).toHaveText([secret('MY_KEY'), '$KEY']);
    expect(await old(page).locator('li').count()).toBeLessThanOrEqual(15);
    expect(await sideways(page)).toBe(0);
  });

  test('marks a key in every form that a file can give it', async ({ page }) => {
    const forms = [`\${KEY:-none}`, '$env:KEY', value('env.KEY')];
    const text = steps(
      '      - env:',
      `          KEY: ${value(ANY)}`,
      '        run: |',
      ...forms.map((form) => `          stellar contract invoke --source "${form}"`),
    );
    await fakeRepos(page, { 'octo/forms': { files: { 'deploy.yml': text } } });
    await page.goto('/check?repo=octo/forms');
    await expect(old(page).locator('mark')).toHaveText([value(ANY), ...forms]);
  });

  test('marks the command when the file does not show its key', async ({ page }) => {
    await fakeRepos(page, EVERY);
    await page.goto(`/check?repo=${ELSEWHERE}`);
    await expect(old(page).locator('.name')).toHaveText('deploy.yml');
    await expect(old(page).locator('mark')).toHaveText(['stellar contract deploy']);
    await expect(old(page).locator('li.is-key')).toHaveCount(0);
    await expect(said(page).last()).toHaveText(
      'The key can come from a script, an input of the run, or the machine that runs the job.',
    );
    await expect(plan(page)).toHaveText('Plan your install');
  });

  test('marks the line that gives every secret away', async ({ page }) => {
    await fakeRepos(page, EVERY);
    await page.goto(`/check?repo=${GIVEN}`);
    await expect(old(page).locator('.name')).toHaveText('ci.yml');
    await expect(old(page).locator('li.is-good')).toHaveText(/secrets: inherit$/);
    await expect(old(page).locator('li.is-key')).toHaveCount(0);
    await expect(said(page).last()).toHaveText('Look there to see what it signs.');
    await expect(plan(page)).toHaveText('Plan your install');
  });

  test('leaves out a file that is too big for GitHub to run', async ({ page }) => {
    const files = { 'deploy.yml': deploy(), 'a.yml': `${deploy()}\n#`.padEnd(512_001, '#') };
    await fakeRepos(page, { 'octo/big': { files } });
    await page.goto('/check?repo=octo/big');
    await expect(title(page)).toHaveText(FOUND);
    await expect(page.locator('.files h2')).toHaveText('The only workflow file');
  });

  test('a big file cannot stop the page, whatever is in it', async ({ page }) => {
    const many = Array.from({ length: 4000 }, (_, i) => i);
    const files = {
      'a.yml': steps(
        `      - run: stellar contract deploy${many.map((i) => ` --source ${secret(`K${i}`)}`).join('')}`,
      ),
      'b.yml': [
        'env:',
        ...many.map((i) => `  A${i}: ${secret('MY_KEY')}`),
        steps('      - run: |'),
        ...many.map((i) => `          stellar tx sign --sign-with-key $A${i}`),
      ].join('\n'),
    };
    await fakeRepos(page, { 'octo/evil': { files } });
    await page.goto('/check?repo=octo/evil');
    await expect(title(page)).toHaveText('2 of 2 workflows store a key.');
    await expect(old(page).locator('mark').first()).toHaveText(secret('K0'));
    await page.getByRole('button', { name: 'Show b.yml' }).click();
    await expect(old(page).locator('mark').first()).toHaveText(secret('MY_KEY'));
    await expect(old(page).locator('mark', { hasText: /^\$A0$/ })).toBeVisible();
  });

  test('keeps the text of somebody else a text', async ({ page }) => {
    const evil = '<img src=x onerror=alert(1)>';
    const text = steps(
      `      - run: stellar contract deploy --source ${secret('MY_KEY')} "${evil}"`,
    );
    await fakeRepos(page, { 'octo/evil': { files: { [`${evil}.yml`]: text } } });
    await page.goto('/check?repo=octo/evil');
    await expect(title(page)).toHaveText(`${evil}.yml stores a key.`);
    await expect(old(page).locator('code').last()).toContainText(evil);
    await expect(page.locator('main img')).toHaveCount(0);
  });
});

test.describe('no answer', () => {
  const soon = String(Math.floor(Date.now() / 1000) + 590);
  const LIMIT = 'GitHub takes no more questions from your network for now.';
  const HIDDEN = 'GitHub does not show this repository to everyone.';
  const NONE = 'This repository has no workflows.';
  const SILENT = 'GitHub did not answer.';
  const over = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': soon };
  for (const [what, repo, wanted, next] of [
    ['no folder for workflows', {}, NONE, 'the key is there'],
    ['a folder without them', { files: {} }, NONE, 'the key is there'],
    ['private, or not there', { status: 404 }, HIDDEN, 'Check the name.'],
    ['closed by GitHub', { status: 451 }, HIDDEN, 'Check the name.'],
    ['blocked by GitHub', { status: 403 }, HIDDEN, 'Check the name.'],
    ['too many questions', { status: 403, headers: over }, LIMIT, 'Try again in 10 minutes.'],
    [
      'too many at once',
      { status: 429, headers: { 'retry-after': '60' } },
      LIMIT,
      'Try again in 1 minute.',
    ],
    ['too many, no word until when', { status: 429 }, LIMIT, 'Try again in an hour.'],
    ['trouble at GitHub', { status: 502 }, SILENT, 'Try again in a moment.'],
    ['no connection', undefined, SILENT, 'Try again in a moment.'],
    [
      'one of the files is missing',
      { files: { 'a.yml': PLAIN, 'b.yml': null } },
      SILENT,
      'Try again in a moment.',
    ],
  ] satisfies [string, Repo | undefined, string, string][])
    test(`${what}: ${wanted}`, async ({ page }) => {
      await fakeRepos(page, repo ? { 'octo/token': repo } : {});
      await page.goto('/check');
      await ask(page, 'octo/token');
      await expect(title(page)).toHaveText(wanted);
      const notice = page.locator('main .nk-notice');
      await expect(notice).toContainText(next);
      await expect(page.locator('.finding, .files')).toHaveCount(0);
      // An alert speaks for itself
      const isAlert = (await notice.getAttribute('role')) === 'alert';
      expect(isAlert).toBe(wanted === HIDDEN || wanted === SILENT);
      await expect(told(page)).toHaveText(isAlert ? '' : (await notice.innerText()).trim(), {
        useInnerText: false,
      });
      await expect(field(page)).toHaveValue('octo/token');
    });

  test('again, when there was none', async ({ page }) => {
    const repos: Record<string, Repo> = {};
    await fakeRepos(page, repos);
    await page.goto('/check?repo=octo/token');
    await expect(title(page)).toHaveText(SILENT);
    repos['octo/token'] = KEYED;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(title(page)).toHaveText(FOUND);
  });

  test('a slow one says so', async ({ page }) => {
    await page.clock.install();
    await fakeRepos(page, { 'octo/slow': { ...KEYED, wait: 60_000 } });
    await page.goto('/check?repo=octo/slow');
    await expect(title(page)).toHaveText('Reading the workflows of octo/slow');
    await page.clock.runFor(5500);
    await expect(page.locator('.nk-late')).toHaveText(
      'Still waiting. GitHub or your connection may be slow.',
    );
    await page.clock.runFor(10_000);
    await expect(title(page)).toHaveText(SILENT);
  });
});

test.describe('the plan', () => {
  const values = (page: Page) =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLInputElement>('form input:not([type=radio])')].map(
          ({ id, value }) => [id, value],
        ),
      ),
    );
  const KNOWN = {
    repository: 'octo/token',
    branch: 'trunk',
    workflow_file: 'release.yml',
    environment: 'production',
    cargo_package: 'token',
    target: '',
    owner: '',
  };

  test('has what the page knows', async ({ page }) => {
    await fakeRepos(page, { 'octo/token': KEYED });
    await page.goto('/check?repo=octo/token');
    await expect(title(page)).toHaveText(FOUND);
    await without(page).click();
    await expect(said(page).last()).toHaveText(
      'The plan already has your repository. You add the two addresses. When the new file works, remove the key from the old one and delete the secret.',
    );
    await plan(page).click();
    await expect(page).toHaveURL('/install');
    await expect.poll(() => values(page)).toEqual(KNOWN);
  });

  test('gives the new file a name that is free', async ({ page }) => {
    await fakeRepos(page, { 'octo/token': { files: { 'release.yml': deploy() } } });
    await page.goto('/check?repo=octo/token');
    await expect(title(page)).toHaveText('release.yml stores a key.');
    await without(page).click();
    await expect(fresh(page).locator('.name')).toHaveText('nilkey-release.yml');
    await plan(page).click();
    await expect
      .poll(() => values(page))
      .toEqual({
        ...KNOWN,
        workflow_file: 'nilkey-release.yml',
      });
  });

  test('keeps what somebody typed for this repository, and not for another one', async ({
    page,
  }) => {
    await fakeRepos(page, { 'octo/token': KEYED, 'octo/other': { files: { 'ci.yml': PLAIN } } });
    const typed = { environment: 'mainnet', cargo_package: 'my-token', owner: 'GA' };
    for (const repository of ['octo/token', ' Octo/Token', 'https://github.com/octo/token', '']) {
      await page.goto('/install');
      await page.locator('#repository').fill(repository);
      for (const [id, value] of Object.entries(typed)) await page.locator(`#${id}`).fill(value);
      await page.getByRole('link', { name: 'Does your repository store a key?' }).click();
      await ask(page, 'octo/token');
      await without(page).click();
      await plan(page).click();
      await expect.poll(() => values(page), repository).toEqual({ ...KNOWN, ...typed });
    }

    await page.locator('.nk-nav a', { hasText: 'Check' }).click();
    await ask(page, 'octo/other');
    await plan(page).click();
    await expect
      .poll(() => values(page))
      .toEqual({ ...KNOWN, repository: 'octo/other', cargo_package: '' });
  });

  test('replaces what the page filled in before, not what somebody typed', async ({ page }) => {
    const vault = deploy('B_KEY').replace('token.wasm', 'vault.wasm');
    await fakeRepos(page, {
      'octo/token': { files: { 'deploy.yml': deploy(), 'vault.yml': vault } },
    });
    await page.goto('/check?repo=octo/token');
    await expect(title(page)).toHaveText('2 of 2 workflows store a key.');
    await without(page).click();
    await plan(page).click();
    await expect.poll(() => values(page)).toEqual(KNOWN);
    await page.locator('#environment').fill('mainnet');
    await page.goBack();
    await page.getByRole('button', { name: 'Show vault.yml' }).click();
    await without(page).click();
    await plan(page).click();
    await expect
      .poll(() => values(page))
      .toEqual({ ...KNOWN, environment: 'mainnet', cargo_package: 'vault' });
  });
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`${width} px: every state fits, and has no fault that a machine can find`, async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Names without a place to break, as long as real ones
    const long = {
      'deploy_soroban_contracts_to_testnet.yml': deploy('SOROBAN_TESTNET_DEPLOYER_SECRET_KEY'),
    };
    await fakeRepos(page, {
      ...EVERY,
      'octo/long': { files: long },
      'octo/none': {},
      'octo/slow': { wait: 60_000 },
    });
    await page.goto('/check');
    await without(page).click();
    expect(await faults(page), 'the new file').toEqual([]);
    /** The ones that look different from each other. */
    const looks = [MANY, OURS, ELSEWHERE, GIVEN, 'octo/none', 'octo/broken', 'octo/slow'];
    for (const repo of new Set(['octo/long', ...looks, ...Object.keys(EVERY)])) {
      await ask(page, repo);
      if (repo !== 'octo/slow') await expect(page.locator('[aria-busy]')).toHaveCount(0);
      if (looks.includes(repo)) expect(await faults(page), repo).toEqual([]);
      for (const narrow of [320, width]) {
        await page.setViewportSize({ width: narrow, height });
        expect(await sideways(page), `${narrow} px, ${repo}`).toBe(0);
        expect(await beside(page), `${narrow} px, the paper of ${repo}`).toBe(0);
      }
    }
  });

test('the page goes on while the browser translates it', async ({ page }) => {
  await fakeRepos(page, { ...EVERY, 'octo/slow': { ...KEYED, wait: 300 } });
  await page.goto('/check');
  await translate(page);
  await expect(title(page)).toHaveText('THIS IS WHAT IT LOOKS FOR.');
  await without(page).click();
  await page.getByRole('button', { name: 'SHOW THE OLD FILE' }).click();
  await field(page).fill('nilkey');
  await button(page).click();
  await expect(page.locator('.why')).toHaveText('ERROR: USE THE FORM OWNER/NAME.');
  await field(page).fill('');
  await button(page).click();
  await expect(page.locator('.why')).toHaveText('ERROR: ENTER A REPOSITORY.');
  await ask(page, 'octo/slow');
  await expect(title(page)).toHaveText('deploy.yml STORES A KEY.');
  await ask(page, MANY);
  await expect(title(page)).toHaveText('2 OF 4 WORKFLOWS STORE A KEY.');
  await page.getByRole('button', { name: 'SHOW a.yaml' }).click();
  await expect(old(page).locator('.name')).toHaveText('a.yaml');
  await ask(page, 'octo/broken');
  await expect(title(page)).toHaveText('GITHUB DID NOT ANSWER.');
  await ask(page, MADE);
  await expect(told(page)).toContainText('NO STORED KEY FOUND IN THIS WORKFLOW.');
});

test.describe('motion', () => {
  const moving = (page: Page) =>
    page.evaluate(() =>
      document
        .querySelector('main')
        ?.getAnimations({ subtree: true })
        .flatMap((one) => (one instanceof CSSAnimation ? [one.animationName] : [])),
    );

  test('with less motion nothing moves, and everything is there', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fakeRepos(page, { ...EVERY, 'octo/slow': { ...KEYED, wait: 60_000 } });
    await page.goto(`/check?repo=${MANY}`);
    await expect(title(page)).toHaveText('2 of 4 workflows store a key.');
    expect(await moving(page)).toEqual([]);
    await without(page).click();
    expect(await moving(page)).toEqual([]);
    await expect(fresh(page)).toBeVisible();
    await expect(old(page)).toBeHidden();
  });

  test('one title is left, for any number of files', async ({ page }) => {
    // The page deals away five files at most, so after six the wait stays the same
    const numbers = [2, 3, 4, 5, 6];
    const files = (n: number) =>
      Object.fromEntries([
        [`deploy-${n}.yml`, deploy()],
        ...Array.from({ length: n - 1 }, (_, i) => [`${i}.yml`, PLAIN]),
      ]);
    await fakeRepos(
      page,
      Object.fromEntries(numbers.map((n) => [`octo/has-${n}`, { files: files(n) }])),
    );
    await page.goto('/check');
    for (const n of numbers) {
      await ask(page, `octo/has-${n}`);
      await expect(
        page.locator('.say .nk-heading').filter({ visible: true }),
        `${n} files`,
      ).toHaveText([`deploy-${n}.yml stores a key.`]);
    }
  });

  test('the key turns into the holes of the ticket', async ({ page }) => {
    await page.goto('/check');
    await without(page).click();
    /** The key so many milliseconds after the click. */
    const key = (ms: number) =>
      page.locator('.finding').evaluate((finding, time) => {
        for (const one of finding.getAnimations({ subtree: true })) {
          one.pause();
          one.currentTime = time;
        }
        const { visibility, opacity, fill } = getComputedStyle(
          finding.querySelector('.key') as Element,
        );
        return [visibility, opacity, fill];
      }, ms);
    expect(await key(0)).toEqual(['visible', '1', 'rgb(255, 255, 255)']);
    expect(await key(800)).toEqual(['visible', '1', 'rgb(20, 51, 214)']);
    expect(await key(1600)).toEqual(['visible', '0', 'rgb(20, 51, 214)']);
  });

  test('nothing moves for longer than five seconds', async ({ page }) => {
    await fakeRepos(page, { ...EVERY, 'octo/slow': { ...KEYED, wait: 60_000 } });
    const longest = () =>
      page.evaluate(() =>
        Math.max(
          ...(document.querySelector('main')?.getAnimations({ subtree: true }) ?? []).map((one) =>
            Number(one.effect?.getComputedTiming().endTime),
          ),
        ),
      );
    await page.goto('/check?repo=octo/slow');
    await expect(title(page)).toHaveText('Reading the workflows of octo/slow');
    expect(await moving(page)).not.toEqual([]);
    expect(await longest()).toBeLessThanOrEqual(5000);
    await ask(page, MANY);
    await expect(title(page)).toHaveText('2 of 4 workflows store a key.');
    expect(await moving(page)).not.toEqual([]);
    expect(await longest()).toBeLessThanOrEqual(5000);
    await without(page).click();
    expect(await longest()).toBeLessThanOrEqual(5000);
  });
});
