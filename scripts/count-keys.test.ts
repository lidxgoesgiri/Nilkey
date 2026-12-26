import { describe, expect, test } from 'vitest';
import { scan } from '../frontend/lib/scan.ts';

// The rule of the website's page "Check", and of `npm run count:keys`.

const job = (...steps: string[]) => ['jobs:', '  a:', '    steps:', ...steps].join('\n');
const value = (expression: string) => `\${{ ${expression} }}`;
const secret = (name: string) => value(`secrets.${name}`);
const isThere = (name: string) => value(`secrets.${name} != ''`);

/** A job that is a workflow of its own, and what it gives to that. */
const call = (uses: string, ...lines: string[]) =>
  ['jobs:', '  a:', `    uses: ${uses}`, ...lines].join('\n');
const PUBLISH = 'acme/stellar-ci/.github/workflows/publish.yml@v1';

/** What it found, with the line numbers that a person sees. */
const found = (text: string) =>
  scan(text).found.map(({ secret, from, by }) => [
    secret,
    from.map((line) => line + 1),
    by.map(({ command, line, use }) => [command, line + 1, use + 1]),
  ]);

describe('names the secret, its line, and the command that gets it', () => {
  test.each([
    [
      'in one command of several lines',
      job(
        '      - run: |',
        '          stellar contract deploy \\',
        '            --wasm a.wasm \\',
        `            --source ${secret('MY_KEY')}`,
      ),
      [['MY_KEY', [7], [['stellar contract deploy', 5, 7]]]],
    ],
    [
      'through a variable of the step',
      job(
        '      - env:',
        `          S: ${secret('MY_KEY')}`,
        '        run: stellar contract invoke --source "$S"',
      ),
      [['MY_KEY', [5], [['stellar contract invoke', 6, 6]]]],
    ],
    [
      'through a variable of the shell, which lives as long as the job',
      job(
        `      - run: echo "S=${secret('MY_KEY')}" >> "$GITHUB_ENV"`,
        '      - run: stellar contract upload --source "$S"',
      ),
      [['MY_KEY', [4], [['stellar contract upload', 5, 5]]]],
    ],
    [
      'with the same variable in two steps',
      job(
        '      - env:',
        `          S: ${secret('FIRST_KEY')}`,
        '        run: stellar contract deploy --source $S',
        '      - env:',
        `          S: ${secret('SECOND_KEY')}`,
        '        run: stellar contract invoke --source $S',
      ),
      [
        ['FIRST_KEY', [5], [['stellar contract deploy', 6, 6]]],
        ['SECOND_KEY', [8], [['stellar contract invoke', 9, 9]]],
      ],
    ],
    [
      'through a variable that the CLI reads itself, in the job that has it',
      [
        'jobs:',
        '  a:',
        '    env:',
        `      STELLAR_ACCOUNT: ${secret('MY_KEY')}`,
        '    steps:',
        '      - run: stellar contract deploy',
        '  b:',
        '    steps:',
        '      - run: stellar contract invoke',
      ].join('\n'),
      [['MY_KEY', [4], [['stellar contract deploy', 6, 6]]]],
    ],
    [
      'into the key store of the CLI',
      job(
        '      - env:',
        `          S: ${secret('MY_KEY')}`,
        '        run: echo "$S" | stellar keys add me --secret-key',
        `      - run: stellar keys add me --secret-key <<< "${secret('NEXT_KEY')}"`,
      ),
      [
        ['MY_KEY', [5], [['stellar keys add', 6, 6]]],
        ['NEXT_KEY', [7], [['stellar keys add', 7, 7]]],
      ],
    ],
    [
      'also where a step first asks whether the secret is there',
      job(
        `      - if: ${isThere('MY_KEY')}`,
        '        env:',
        `          HAS: ${isThere('MY_KEY')}`,
        `          S: ${secret('MY_KEY')}`,
        '        run: stellar contract deploy --source $S',
      ),
      [['MY_KEY', [7], [['stellar contract deploy', 8, 8]]]],
    ],
    [
      'after each of the flags that take a key',
      job(
        `      - run: stellar contract deploy --source=${secret('A_KEY')}`,
        `      - run: stellar contract deploy --source-account '${secret('B_KEY')}'`,
        `      - run: stellar contract deploy -s "${secret('C_KEY')}"`,
        `      - run: stellar tx sign --sign-with-key ${secret('D_KEY')}`,
      ),
      [
        ['A_KEY', [4], [['stellar contract deploy', 4, 4]]],
        ['B_KEY', [5], [['stellar contract deploy', 5, 5]]],
        ['C_KEY', [6], [['stellar contract deploy', 6, 6]]],
        ['D_KEY', [7], [['stellar tx sign', 7, 7]]],
      ],
    ],
    [
      'also when its name sounds like something else',
      job(
        `      - run: stellar contract deploy --source ${secret('CONTRACT_DEPLOYER')}`,
        `      - run: stellar contract asset deploy --source ${secret('TOKEN_ADMIN_SECRET_KEY')}`,
      ),
      [
        ['CONTRACT_DEPLOYER', [4], [['stellar contract deploy', 4, 4]]],
        ['TOKEN_ADMIN_SECRET_KEY', [5], [['stellar contract asset deploy', 5, 5]]],
      ],
    ],
    [
      'when its name depends on the run',
      job(
        `      - run: stellar contract deploy --source ${value("secrets[format('{0}_KEY', inputs.net)]")}`,
        `      - run: stellar contract invoke --source ${value("secrets['MY_KEY']")}`,
      ),
      [
        ["secrets[format('{0}_KEY', inputs.net)]", [4], [['stellar contract deploy', 4, 4]]],
        ['MY_KEY', [5], [['stellar contract invoke', 5, 5]]],
      ],
    ],
    [
      'both, when the run chooses one of two',
      job(
        '      - env:',
        `          S: ${value("inputs.net == 'mainnet' && secrets.MAIN_KEY || secrets.TEST_KEY")}`,
        `        run: stellar contract deploy --source "\${S}"`,
      ),
      [
        ['MAIN_KEY', [5], [['stellar contract deploy', 6, 6]]],
        ['TEST_KEY', [5], [['stellar contract deploy', 6, 6]]],
      ],
    ],
    [
      'in lines that YAML folds into one',
      job(
        '      - run: >-',
        '          stellar contract deploy',
        `          --source ${secret('MY_KEY')}`,
        '      - run: stellar contract invoke',
        `          --source ${secret('MY_KEY')}`,
      ),
      [
        [
          'MY_KEY',
          [6, 8],
          [
            ['stellar contract deploy', 5, 6],
            ['stellar contract invoke', 7, 8],
          ],
        ],
      ],
    ],
    [
      'in each way to write a variable in YAML',
      job(
        `      - env: { NETWORK: testnet, S: "${secret('A_KEY')}" }`,
        '        run: stellar contract deploy --source $S',
        '      - env:',
        `          "S": ${secret('B_KEY')}`,
        `        run: stellar contract deploy --source ${value('env.S')}`,
        '      - env: &keys',
        `          T: ${secret('C_KEY')}`,
        '        run: stellar contract build',
        '      - env: *keys',
        '        run: stellar contract deploy --source $T',
      ),
      [
        ['A_KEY', [4], [['stellar contract deploy', 5, 5]]],
        ['B_KEY', [7], [['stellar contract deploy', 8, 8]]],
        ['C_KEY', [10], [['stellar contract deploy', 13, 13]]],
      ],
    ],
    [
      'with the command that signs, not the one before the pipe',
      job(
        '      - run: |',
        '          stellar contract invoke --source "$ADDRESS" --build-only |',
        `            stellar tx sign --sign-with-key ${secret('MY_KEY')}`,
      ),
      [['MY_KEY', [6], [['stellar tx sign', 6, 6]]]],
    ],
    [
      'in a file with Windows line ends',
      job(`      - run: soroban contract deploy --source ${secret('MY_KEY')}`).replaceAll(
        '\n',
        '\r\n',
      ),
      [['MY_KEY', [4], [['soroban contract deploy', 4, 4]]]],
    ],
  ])('%s', (_, text, expected) => {
    expect(found(text)).toEqual(expected);
  });
});

// The CLI takes STELLAR_ACCOUNT as the source of every command, and STELLAR_SECRET_KEY only here:
// stellar-cli v30.1.0, cmd/soroban-cli/src/commands/keys/add.rs
test('knows which commands read STELLAR_SECRET_KEY by themselves', () => {
  const withRun = (run: string) =>
    job('      - env:', `          STELLAR_SECRET_KEY: ${secret('MY_KEY')}`, `        run: ${run}`);
  expect(found(withRun('stellar keys add me'))).toEqual([
    ['MY_KEY', [5], [['stellar keys add', 6, 6]]],
  ]);
  expect(found(withRun('stellar contract deploy --source me'))).toEqual([['MY_KEY', [5], []]]);
});

test('takes STELLAR_ACCOUNT for the key only where no flag says another one', () => {
  const withRun = (run: string) =>
    found(
      job('      - env:', `          STELLAR_ACCOUNT: ${secret('MINE')}`, `        run: ${run}`),
    );
  expect(withRun('stellar contract deploy --wasm a.wasm')).toEqual([
    ['MINE', [5], [['stellar contract deploy', 6, 6]]],
  ]);
  expect(withRun('stellar contract deploy --source me -- --admin $STELLAR_ACCOUNT')).toEqual([]);
});

test('names a key that goes to a script, without a command', () => {
  const text = job(
    '      - env:',
    `          STELLAR_SECRET_KEY: ${secret('STELLAR_SECRET_KEY')}`,
    '        run: node deploy.mjs',
  );
  expect(found(text)).toEqual([['STELLAR_SECRET_KEY', [5], []]]);
});

// The command is in another repository, so the file does not show it
describe('names a key that goes to a reusable workflow or an action', () => {
  const BY_NETWORK = "secrets[format('{0}_SECRET_KEY', inputs.network)]";
  test.each([
    [
      'for Stellar, by the name of the secret',
      call(PUBLISH, '    secrets:', `      key: ${secret('CI_SECRET_KEY')}`),
      ['CI_SECRET_KEY', [5], []],
    ],
    [
      'for Stellar, by the part of the name that the file shows',
      call(PUBLISH, '    secrets:', `      key: ${value(BY_NETWORK)}`),
      [BY_NETWORK, [5], []],
    ],
    [
      'for Stellar, by the input that says which secret',
      call(PUBLISH, '    secrets:', `      key: ${value('secrets[inputs.signing_key]')}`),
      ['secrets[inputs.signing_key]', [5], []],
    ],
    [
      'for Stellar, by the name of the input',
      call(PUBLISH, '    secrets:', `      signing_key: ${secret('CI')}`),
      ['CI', [5], []],
    ],
    [
      'for Stellar, in one line with a token',
      call(
        PUBLISH,
        `    secrets: { t: "${secret('GITHUB_TOKEN')}", signing-key: "${secret('CI')}" }`,
      ),
      ['CI', [4], []],
    ],
    [
      'for Stellar, in a step',
      job(
        '      - name: Deploy',
        '        uses: acme/soroban-deploy@v1',
        '        with:',
        `          secret-key: ${secret('CI')}`,
      ),
      ['CI', [7], []],
    ],
    [
      'for anything, by an input with the name of Stellar',
      job(
        '      - uses: acme/deploy@v1',
        '        with:',
        `          stellar-secret-key: ${secret('CI')}`,
      ),
      ['CI', [6], []],
    ],
  ])('%s', (_, text, expected) => {
    expect(found(text)).toEqual([expected]);
  });

  test.each([
    ['a token', call(PUBLISH, '    secrets:', `      release_token: ${secret('RELEASE_TOKEN')}`)],
    [
      'the key of a GitHub App',
      job(
        '      - uses: acme/stellar-bot@v1',
        '        with:',
        `          private-key: ${secret('BOT_PRIVATE_KEY')}`,
      ),
    ],
    [
      'the key for an Android app',
      job(
        '      - run: stellar --version',
        '      - uses: acme/sign@v1',
        '        with:',
        `          signing-key: ${secret('ANDROID_SIGNING_KEY')}`,
      ),
    ],
    [
      'a key for something with stellar inside another word',
      call(
        'acme/interstellar/.github/workflows/sign.yml@v1',
        '    secrets:',
        `      signing_key: ${secret('CI')}`,
      ),
    ],
  ])('but not %s', (_, text) => {
    expect(found(text)).toEqual([]);
  });
});

test('names the line that gives secrets to a workflow in another repository', () => {
  const gives = (uses: string, ...lines: string[]) => scan(call(uses, ...lines)).gives;
  const RELEASE = 'acme/ci/.github/workflows/release.yml@v1';
  expect(gives(RELEASE, '    secrets: inherit')).toBe(3);
  expect(gives(RELEASE, '    secrets:', `      key: ${secret('CI')}`)).toBe(4);
  expect(gives(RELEASE, '    secrets:', `      key: ${value('secrets[inputs.network]')}`)).toBe(4);
  expect(gives(RELEASE, '    # secrets: inherit')).toBe(-1);
  const others = [
    `      a: ${secret('GITHUB_TOKEN')}`,
    `      b: ${secret('CODECOV_TOKEN')}`,
    `      c: ${value("secrets[format('{0}_RPC_URL', inputs.network)]")}`,
  ];
  expect(gives(RELEASE, '    secrets:', ...others), 'they say what they are').toBe(-1);
  // The website reads this one too
  expect(gives('./.github/workflows/release.yml', '    secrets: inherit')).toBe(-1);
  const login = ['      - uses: acme/login@v1', '        with:', `          pass: ${secret('CI')}`];
  expect(scan(job(...login)).gives, 'an action does one thing').toBe(-1);
});

test.each([
  ['a comment', `      # - run: stellar contract deploy --source ${secret('OLD_KEY')}`],
  [
    'the key of a server',
    `      - run: stellar contract deploy --source me --rpc-url https://a.b/${secret('NODE_KEY')}`,
  ],
  [
    'what a contract gets',
    `      - run: S="${secret('THRESHOLD')}"; stellar contract invoke --source me -- set --to "$S"`,
  ],
  [
    'an address',
    `      - run: stellar contract invoke --source ${secret('ADMIN_ADDRESS')} -- balance`,
  ],
  [
    'an account that something else signs for',
    `      - run: stellar contract deploy --source ${secret('ACCOUNT')} --sign-with-ledger`,
  ],
  [
    'what another command gets',
    `      - run: stellar contract deploy --source me && curl -s "${secret('HOOK')}"`,
  ],
  ['a command that is only printed', `      - run: echo "stellar tx sign -s ${secret('X_KEY')}"`],
  ['the name of a step', `      - name: stellar keys add ${secret('MY_KEY')}`],
  [
    'the output of a step with the name secrets',
    `      - run: stellar contract deploy --source ${value('steps.secrets.outputs.key')}`,
  ],
  ['the token of the run', `      - run: stellar contract build ${secret('GITHUB_TOKEN')}`],
  [
    'the key of another chain',
    `      - run: stellar contract build && forge create --private-key ${secret('EVM_DEPLOYER_PRIVATE_KEY')}`,
  ],
  [
    'a module with the name secrets',
    '      - run: stellar --version; python -c "secrets.token_hex()"',
  ],
  ['a question', `      - if: ${isThere('STELLAR_SECRET_KEY')}`],
  [
    'a question with !',
    `      - run: stellar version; echo ${value('!secrets.STELLAR_SECRET_KEY')}`,
  ],
  [
    'a question with two answers',
    `      - run: stellar version; echo ${value("secrets.STELLAR_SECRET_KEY != '' && 'yes' || 'no'")}`,
  ],
  ['a key for SSH', `      - run: stellar version; ./push ${secret('SSH_DEPLOY_KEY')}`],
  [
    'a key in a file that has nothing to do with Stellar',
    `      - run: ./deploy ${secret('DEPLOY_KEY')}`,
  ],
])('does not take %s for a key', (_, line) => {
  expect(found(job(line))).toEqual([]);
});

test('says what else a file does', () => {
  const says = (text: string) => {
    const { stellar, makes, nilkey } = scan(text);
    return { stellar, makes, nilkey };
  };
  for (const uses of ['uses: stellar/stellar-cli@v25.0.0', 'run: cargo install soroban-cli'])
    expect(says(job(`      - ${uses}`, '      - run: make deploy')).stellar, uses).toBe(true);
  const none = { stellar: false, makes: false, nilkey: -1 };
  expect(says('')).toEqual(none);
  expect(says(job('      - run: cargo test'))).toEqual(none);
  expect(says(job('      - run: stellar contract build'))).toEqual({ ...none, stellar: true });
  expect(says(job('      - run: stellar keys generate me --fund'))).toEqual({
    ...{ stellar: true, makes: true, nilkey: -1 },
  });
  const ours = 'uses: lidxgoesgiri/Nilkey/.github/workflows/release.yml@abc';
  expect(says(`jobs:\n  # ${ours}\n  release:\n    ${ours}`)).toEqual({ ...none, nilkey: 3 });
});

test('names the first command that signs, for a file that does not show its key', () => {
  const signs = (...steps: string[]) => scan(job(...steps)).signs;
  expect(signs('      - run: stellar contract build')).toBeUndefined();
  expect(signs('      - run: echo "Next: stellar contract deploy --source me"')).toBeUndefined();
  expect(signs('      - name: stellar contract deploy')).toBeUndefined();
  expect(signs('      - run: stellar contract deploy --help | grep wasm')).toBeUndefined();
  expect(signs('      - run: |', '          ID=$(stellar contract deploy --source me)')).toEqual({
    command: 'stellar contract deploy',
    line: 4,
  });
  expect(signs('      - run: echo "ID=$(soroban contract deploy --source me)" >> out')).toEqual({
    command: 'soroban contract deploy',
    line: 3,
  });
});

test.each([
  ['an expression that never ends', '${{'],
  ['a secret in each line', `      - run: stellar tx sign --sign-with-key ${secret('A')}\n`],
  ['a secret after the other', `--source ${secret('A')} `],
  ['a command after the other', 'echo $A | stellar keys add me ; '],
  [
    'an action after the other',
    `\n      - uses: a/stellar@v1\n        with: { k: ${secret('A')} }`,
  ],
  [
    'a workflow after the other',
    `\n    uses: a/stellar/.github/workflows/b.yml@v1\n    secrets: { k: ${secret('A')} }`,
  ],
])('reads a big file with %s in a moment', (_, part) => {
  const text = `      - run: stellar contract deploy ${part.repeat(300_000 / part.length)}`;
  const start = performance.now();
  scan(text);
  expect(performance.now() - start).toBeLessThan(1500);
});
