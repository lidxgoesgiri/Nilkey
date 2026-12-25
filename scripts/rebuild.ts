/**
 * Checks a release of any contract on testnet again. Then it builds the wasm a second time, from the
 * commit that GitHub's token names, and compares the two. It needs git and Docker, but no key.
 *
 *   npm run rebuild -- <transaction>
 *
 * It also builds a commit that has no release yet. `npm run approve` does the same before it signs,
 * so this is for a person whose key is on another computer:
 *
 *   npm run rebuild -- --repository owner/name --commit <hash> --wasm-sha256 <hash>
 */
import { parseArgs } from 'node:util';
import { Horizon } from '@stellar/stellar-sdk';
import { checkRelease, report } from './check.ts';
import { buildAgain } from './second-build.ts';
import { hex } from './testnet.ts';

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
const asked = positionals[0] ? await releasedIn(positionals[0]) : values;
const { repository, commit } = asked;
const wasmHash = asked['wasm-sha256'].toLowerCase();
if (!/^[0-9a-f]{64}$/.test(wasmHash)) {
  throw new Error('Add a transaction, or a repository, a commit and the hash of its wasm');
}
const { rebuilt, options } = await buildAgain({ repository, commit, wasmHash });
console.log(`\nOn testnet ${wasmHash}\nBuilt here ${rebuilt}\n`);
report(rebuilt === wasmHash, 'build', `Commit ${commit} gives this wasm with ${options}`);
