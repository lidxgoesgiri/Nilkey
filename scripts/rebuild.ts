/**
 * Checks a release of any contract on testnet again. Then it builds the wasm a second time, from the
 * commit that GitHub's token names, and compares the two. It needs git and Docker, but no key.
 *
 *   npm run rebuild -- <transaction>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Horizon, hash } from '@stellar/stellar-sdk';
import { ask } from '../sdk/src/node.ts';
import { checkRelease, report } from './check.ts';
import { recipeOf } from './recipe.ts';
import { hex, node } from './testnet.ts';

const [transaction = ''] = process.argv.slice(2);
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
const released = argument.value.toBytes();
const { image, options } = recipeOf(
  await ask(() => node.getContractWasmByHash(Buffer.from(released)), 'prepare'),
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
const repository = `https://github.com/${claims.repository}`;
run('git', '-C', source, 'fetch', '--quiet', '--depth=1', repository, claims.sha);
// Without this, Git for Windows can write other line ends than the commit has.
run('git', '-C', source, '-c', 'core.autocrlf=input', 'checkout', '--quiet', claims.sha);
// On Linux, files from a container belong to its user, so it gets ours.
const user = process.platform === 'linux' ? [`--user=${process.getuid?.()}`] : [];
const mounts = [`--volume=${home}:/stellar`, `--volume=${source}:/source`];
const build = ['contract', 'build', ...options, '--out-dir=/stellar/out'];
run('docker', 'run', '--rm', ...user, ...mounts, image, ...build);

const [file = ''] = readdirSync(join(home, 'out'));
const rebuilt = hash(readFileSync(join(home, 'out', file)));
console.log(`\nReleased ${hex(released)}\nRebuilt  ${hex(rebuilt)}\n`);
report(hex(rebuilt) === hex(released), 'build', `Commit ${claims.sha} gives the released wasm`);
