/**
 * Approves a release as the person whom a rule names besides its workflow. APPROVER_KEYS in .env has
 * the secret keys of that person, with commas between them.
 *
 *   npm run approve -- --account C… --rule 1 --wasm-sha256 <hash>
 *
 * Take the hash from a build of your own, because the one on the page of a run comes from GitHub.
 * This sends nothing. It prints the approval, which a run can use once and within a day.
 */
import { parseArgs } from 'node:util';
import { approveRelease, keypairSigner } from '@nilkey/sdk';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { ask } from '../sdk/src/node.ts';
import {
  type AllowedCall,
  address,
  allowedUpgrade,
  LEDGERS_PER_DAY,
  node,
  passphrase,
  read,
} from './testnet.ts';

const { values } = parseArgs({
  options: {
    account: { type: 'string', default: '' },
    rule: { type: 'string', default: '1' },
    'wasm-sha256': { type: 'string', default: '' },
  },
});
const { account, rule, 'wasm-sha256': wasm } = values;
if (!/^[0-9a-f]{64}$/i.test(wasm)) throw new Error('Add the hash of your build: --wasm-sha256 …');
const keys = process.env.APPROVER_KEYS?.split(',').map((secret) => Keypair.fromSecret(secret));
if (!keys) throw new Error('Add your secret key to .env as APPROVER_KEYS');

const ruleId = Number(rule);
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

const calls = await read(policy, 'allowed_calls', address(account), xdr.ScVal.scvU32(ruleId));
const call = allowedUpgrade(calls as AllowedCall[], target, Buffer.from(wasm, 'hex'), account);
const { sequence } = await ask(() => node.getLatestLedger(), 'prepare');
const approval = await approveRelease({
  ...{ passphrase, account, ruleId, call, approver },
  signEntry: keypairSigner(passphrase, ...keys),
  validUntilLedger: sequence + LEDGERS_PER_DAY,
});
// Not on stdout, so that a command can take the approval from there.
console.error(
  `${approver} approves\nthe wasm ${wasm}\nfor ${target}\nunder rule ${rule} of ${account}\n`,
);
console.log(approval.toXdr('base64'));
