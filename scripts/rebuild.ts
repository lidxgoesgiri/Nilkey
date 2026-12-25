/**
 * Checks a release of any contract on testnet again. Then it builds the wasm a second time, from the
 * commit that GitHub's token names, and compares the two. It needs git and Docker, but no key.
 *
 *   npm run rebuild -- <transaction>
 *
 * Whoever approves a release builds the wasm before there is a transaction, from the commit that
 * they have read. The run that was refused without their approval has uploaded it:
 *
 *   npm run rebuild -- --repository owner/name --commit <hash> --wasm-sha256 <hash>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Horizon, hash } from '@stellar/stellar-sdk';
import { ask } from '../sdk/src/node.ts';
import { checkRelease, report } from './check.ts';
import { recipeOf } from './recipe.ts';
import { hex, node } from './testnet.ts';

/** The code of a release, as GitHub signed it. */
async function releasedIn(transaction: string) {
  // RPC nodes forget a transaction after a week. Horizon keeps it.
  const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
  const sent = await horizon.transactions().transaction(transaction).call();
  if (!sent.successful) throw new Error('The network refused this transaction');

  const closedAt = Date.parse(sent.created_at) / 1000;
  const { claims, call } = await checkRelease({ envelope: sent.envelope_xdr, closedAt });
  // Only GitHub's signature says which code to run here.
  if (process.exitCode) process.exit();

  const argument = call.args.find((arg) => arg.type === 'scvBytes');
  if (!argument) throw new Error(`${call.function} names no wasm`);
  const { repository, sha: commit } = claims;
  return { repository, commit, 'wasm-sha256': hex(argument.value.toBytes()) };
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    repository: { type: 'string', default: '' },
    commit: { type: 'string', default: '' },
    'wasm-sha256': { type: 'string', default: '' },
  },
});
const {
  repository,
  commit,
  'wasm-sha256': released,
} = positionals[0] ? await releasedIn(positionals[0]) : values;
// Git would take a branch too, and an option in its place.
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Add a transaction, or the full commit');
const { image, options } = recipeOf(
  await ask(() => node.getContractWasmByHash(Buffer.from(released, 'hex')), 'prepare'),
);

const folder = mkdtempSync(join(tmpdir(), 'nilkey-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const [source, home] = [join(folder, 'source'), join(folder, 'home')];
mkdirSync(home);
function run(command: string, ...args: string[]) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, { stdio: 'inherit' });
}
run('git', 'init', '--quiet', source);
const remote = `https://github.com/${repository}`;
run('git', '-C', source, 'fetch', '--quiet', '--depth=1', remote, commit);
// Without this, Git for Windows can write other line ends than the commit has.
run('git', '-C', source, '-c', 'core.autocrlf=input', 'checkout', '--quiet', commit);
// On Linux, files from a container belong to its user, so it gets ours.
const user = process.platform === 'linux' ? [`--user=${process.getuid?.()}`] : [];
const mounts = [`--volume=${home}:/stellar`, `--volume=${source}:/source`];
const build = ['contract', 'build', ...options, '--out-dir=/stellar/out'];
run('docker', 'run', '--rm', ...user, ...mounts, image, ...build);

const [file = ''] = readdirSync(join(home, 'out'));
const rebuilt = hex(hash(readFileSync(join(home, 'out', file))));
console.log(`\nReleased ${released}\nRebuilt  ${rebuilt}\n`);
report(rebuilt === released, 'build', `Commit ${commit} gives this wasm`);
