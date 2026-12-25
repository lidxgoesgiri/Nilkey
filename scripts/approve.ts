/**
 * Approves a release as the person whom a rule names besides its workflow. APPROVER_KEYS in .env has
 * the secret key of that person.
 *
 *   npm run approve -- --account C… --rule 1 --repository owner/name --commit … --wasm-sha256 …
 *
 * It builds the commit again, with git and Docker, and signs only when that gives the same wasm.
 * With a hash alone it builds nothing: that is for the hash of a build of your own.
 *
 * This sends nothing. It prints the approval, which a run can use once and within a day.
 */
import { parseArgs } from 'node:util';
import { approveRelease, keypairSigner } from '@nilkey/sdk';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { ask } from '../sdk/src/node.ts';
import { buildAgain } from './second-build.ts';
import {
  type AllowedCall,
  address,
  allowedUpgrade,
  canSign,
  LEDGERS_PER_DAY,
  node,
  passphrase,
  read,
} from './testnet.ts';

const { values } = parseArgs({
  options: {
    account: { type: 'string', default: '' },
    rule: { type: 'string', default: '1' },
    repository: { type: 'string', default: '' },
    commit: { type: 'string', default: '' },
    'wasm-sha256': { type: 'string', default: '' },
  },
});
const { account, rule, repository, commit } = values;
const [ruleId, wasmHash] = [Number(rule), values['wasm-sha256'].toLowerCase()];
if (!/^[0-9a-f]{64}$/.test(wasmHash)) throw new Error('Add the hash of the wasm: --wasm-sha256 …');
// Under rule 0 this would be the signature of the owner, who needs no workflow.
if (!(ruleId > 0))
  throw new Error('Rule 0 is for the owner. Add the rule that names you: --rule 1');
const keys = process.env.APPROVER_KEYS?.split(',').map((secret) => Keypair.fromSecret(secret));
if (!keys) throw new Error('Add your secret key to .env as APPROVER_KEYS');

const {
  context_type: [, target],
  signers,
  policies: [policy],
} = (await read(account, 'get_context_rule', xdr.ScVal.scvU32(ruleId))) as {
  context_type: [kind: string, target: string];
  signers: [kind: string, address: string][];
  policies: [string];
};
const [, approver] = signers.find(([kind]) => kind === 'Delegated') ?? [];
if (!approver) throw new Error(`Rule ${rule} names no person`);
if (!canSign(await ask(() => node.getAccountEntry(approver), 'prepare'), keys)) {
  throw new Error(`Rule ${rule} names ${approver}. APPROVER_KEYS cannot sign for that account`);
}
const calls = await read(policy, 'allowed_calls', address(account), xdr.ScVal.scvU32(ruleId));
const call = allowedUpgrade(calls as AllowedCall[], target, Buffer.from(wasmHash, 'hex'), account);

let source = 'from a build of your own';
if (repository || commit) {
  const { rebuilt, options } = await buildAgain({ repository, commit, wasmHash });
  if (rebuilt !== wasmHash) {
    throw new Error(`Not approved. The commit gives another wasm here: ${rebuilt}`);
  }
  source = `from commit ${commit} of ${repository}\nbuilt with ${options}`;
}
const { sequence } = await ask(() => node.getLatestLedger(), 'prepare');
const validUntilLedger = sequence + LEDGERS_PER_DAY;
const approval = await approveRelease({
  ...{ passphrase, account, ruleId, call, approver, validUntilLedger },
  signEntry: keypairSigner(passphrase, ...keys),
});
// Not on stdout, so that a command can take the approval from there.
console.error(`
${approver} approves
the wasm ${wasmHash}
${source}
for the contract ${target}
under rule ${rule} of ${account}
until ledger ${validUntilLedger}, in about a day
`);
console.log(approval.toXdr('base64'));
