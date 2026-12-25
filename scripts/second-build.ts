import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '@stellar/stellar-sdk';
import { ask } from '../sdk/src/node.ts';
import { recipeOf } from './recipe.ts';
import { hex, node } from './testnet.ts';

interface Source {
  repository: string;
  commit: string;
  /** The hash of a wasm on the network. It says how to build the commit. */
  wasmHash: string;
}

/**
 * Builds a commit again and returns the hash of the wasm. It needs git and Docker, and leaves stdout
 * to the script that asks for it.
 */
export async function buildAgain({ repository, commit, wasmHash }: Source) {
  // Git would take a branch too, and an option in its place.
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Add the full hash of the commit');
  const { image, options, entries } = recipeOf(
    await ask(() => node.getContractWasmByHash(Buffer.from(wasmHash, 'hex')), 'prepare'),
  );

  const folder = mkdtempSync(join(tmpdir(), 'nilkey-'));
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  const [source, home] = [join(folder, 'source'), join(folder, 'home')];
  mkdirSync(home);
  const run = (command: string, ...args: string[]) => {
    console.error(`\n$ ${command} ${args.join(' ')}`);
    execFileSync(command, args, { stdio: ['ignore', process.stderr, process.stderr] });
  };
  run('git', 'init', '--quiet', source);
  const remote = `https://github.com/${repository}`;
  run('git', '-C', source, 'fetch', '--quiet', '--depth=1', remote, commit);
  // Without this, Git for Windows can write other line ends than the commit has.
  run('git', '-C', source, '-c', 'core.autocrlf=input', 'checkout', '--quiet', commit);
  // On Linux, files from a container belong to its user, so it gets ours.
  const user = process.platform === 'linux' ? [`--user=${process.getuid?.()}`] : [];
  const mounts = [`--volume=${home}:/stellar`, `--volume=${source}:/source`];
  const build = ['contract', 'build', ...options, ...entries, '--out-dir=/stellar/out'];
  run('docker', 'run', '--rm', ...user, ...mounts, image, ...build);

  const [file = ''] = readdirSync(join(home, 'out'));
  const rebuilt = hex(hash(readFileSync(join(home, 'out', file))));
  return { rebuilt, options: options.join(' ') };
}
