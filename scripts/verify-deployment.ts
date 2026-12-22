/**
 * Compares testnet with contracts/deployments/testnet.json: the code of the contracts, who owns the
 * accounts, what their rules allow, and which signing keys the verifiers trust.
 *
 *   npm run verify:deployment
 */
import { isDeepStrictEqual } from 'node:util';
import { fetchIssuerKeys, installedWasm } from '@nilkey/sdk';
import { Address, Contract, hash, SignerKey, xdr } from '@stellar/stellar-sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { ask } from '../sdk/src/node.ts';
import { hex, identityOf, type KeySet, LEDGERS_PER_DAY, node, read } from './testnet.ts';

const { contracts, owner, owner_keys, rotation, rules } = deployment;

function check(what: string, found: unknown, expected: unknown) {
  const isSame = isDeepStrictEqual(found, expected);
  console.log(`${isSame ? 'ok    ' : 'FAILED'} ${what}`);
  if (isSame) return;
  console.log(
    `       expected ${JSON.stringify(expected)}\n       found    ${JSON.stringify(found)}`,
  );
  process.exitCode = 1;
}

/** Days until the network archives a contract or its code. Anyone can pay for more. */
async function daysLeft(id: string, wasmHash: string) {
  const code = new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, 'hex') });
  const keys = [new Contract(id).getFootprint(), xdr.LedgerKey.contractCode(code)];
  const { entries, latestLedger } = await ask(() => node.getLedgerEntries(...keys), 'prepare');
  const ends = entries.map(({ liveUntilLedgerSeq = 0 }) => liveUntilLedgerSeq);
  return Math.floor((Math.min(...ends) - latestLedger) / LEDGERS_PER_DAY);
}

for (const [name, { id, wasm_hash }] of Object.entries(contracts)) {
  const installed = hex((await installedWasm(node, id)) ?? new Uint8Array());
  // Releases replace the code of the demo contracts, and of nothing else.
  if (name.endsWith('_app')) console.log(`       ${name} runs the code ${installed}`);
  else check(`${name} runs the code ${wasm_hash}`, installed, wasm_hash);
  console.log(`       ${name} has paid its rent for ${await daysLeft(id, installed)} days`);
}

const github = (await fetchIssuerKeys()).map(({ kidHash, modulus }) => ({
  kid_hash: hex(kidHash),
  modulus: hex(modulus),
}));
const { file, ref, environment } = rotation.workflow;
check(
  `keys change through ${file} at ${rotation.commit}, on ${ref} in ${environment}`,
  rotation.identity,
  identityOf(rotation.workflow, rotation.commit),
);
const verifiers = {
  verifier: rotation,
  rotation_verifier: rotation,
  lab_verifier: { identity: null, activation_delay: 0 },
};
for (const [name, expected] of Object.entries(verifiers)) {
  const set = (await read(contracts[name as keyof typeof verifiers].id, 'key_set')) as KeySet;
  // Only the first one guards something. The others show old tokens and a rotation.
  if (name === 'verifier') check(`${name} trusts the keys that GitHub publishes`, set.keys, github);
  else console.log(`       ${name} trusts ${set.keys.length} keys`);
  if (set.pending_keys) {
    const time = new Date(Number(set.activates_at) * 1000).toISOString();
    check(`${name} gets the keys that GitHub publishes at ${time}`, set.pending_keys, github);
  }
  check(
    `${name} changes its keys ${expected.identity ? 'only through the rotation workflow' : 'never'}`,
    [set.rotation, set.activation_delay],
    [expected.identity, `${expected.activation_delay}`],
  );
}

const account = await ask(() => node.getAccountEntry(owner), 'prepare');
const [master, ...thresholds] = account.thresholds.toBytes();
const weights = Object.fromEntries([
  [owner, master],
  ...account.signers.map(({ key, weight }) => [SignerKey.encodeSignerKey(key), weight]),
]);
const equal = Object.fromEntries(owner_keys.map((key) => [key, 1]));
check('the owner has three keys of the same weight', weights, equal);
check('the owner needs two of them', thresholds, [2, 2, 2]);

for (const [name, rule] of Object.entries(rules)) {
  const { id } = contracts[name as keyof typeof rules];
  const describe = (number: number) =>
    read(id, 'get_context_rule', xdr.ScVal.scvU32(number)).then(
      (found) => {
        const { context_type, signers, policies, valid_until } = found as ContextRule;
        return { context_type, signers, policies, valid_until };
      },
      (error: Error) => error.message,
    );
  check(`${name} has no rules besides these two`, await read(id, 'get_context_rules_count'), 2);
  check(`${name} rule 0 lets only the owner make any call`, await describe(0), {
    context_type: ['Default'],
    signers: [['Delegated', owner]],
    policies: [],
    valid_until: null,
  });

  const { workflow, target, identity } = rule;
  const what = `${workflow.file} on ${workflow.ref} in ${workflow.environment}`;
  check(`${name} rule ${rule.id} is for ${what}`, identity, identityOf(workflow));
  check(`${name} rule ${rule.id} lets only that workflow sign`, await describe(rule.id), {
    context_type: ['CallContract', target],
    signers: [['External', contracts.verifier.id, identity]],
    policies: [contracts.policy.id],
    valid_until: null,
  });
  const operator = new Address(id).toScVal();
  const allowed = await read(
    contracts.policy.id,
    'allowed_calls',
    operator,
    xdr.ScVal.scvU32(rule.id),
  );
  check(`${name} rule ${rule.id} allows an upgrade and nothing else`, allowed, [
    { function: 'upgrade', pinned: { 1: hex(hash(operator.toXdr())) } },
  ]);
  check(`${name} is the only admin of ${target}`, await read(target, 'admin'), id);
}

interface ContextRule {
  context_type: unknown[];
  signers: unknown[];
  policies: string[];
  valid_until: number | null;
}
