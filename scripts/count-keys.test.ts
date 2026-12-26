import { describe, expect, test } from 'vitest';
import { scan } from '../frontend/lib/scan.ts';

// The rule of the website's page "Check", and of `npm run count:keys`.

const job = (...steps: string[]) => ['jobs:', '  a:', '    steps:', ...steps].join('\n');
const secret = (name: string) => `\${{ secrets.${name} }}`;
const isThere = (name: string) => `\${{ secrets.${name} != '' }}`;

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
      ),
      [['MY_KEY', [5], [['stellar keys add', 6, 6]]]],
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

test('names a key that goes to a script, without a command', () => {
  const text = job(
    '      - env:',
    `          STELLAR_SECRET_KEY: ${secret('STELLAR_SECRET_KEY')}`,
    '        run: node deploy.mjs',
  );
  expect(found(text)).toEqual([['STELLAR_SECRET_KEY', [5], []]]);
});

test.each([
  ['a comment', `      # - run: stellar contract deploy --source ${secret('OLD_KEY')}`],
  [
    'a secret that nobody can sign with',
    `      - run: stellar contract deploy --source me --rpc-url ${secret('RPC_URL')}`,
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
