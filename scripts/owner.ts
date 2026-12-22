/**
 * Calls that only the owner of a release account can make. OWNER_KEYS in .env has the secret keys of
 * the owner, with commas between them.
 *
 *   npm run owner -- test       shows that the keys work, and changes nothing
 *   npm run owner -- revoke     removes the rule of a workflow, which can then release nothing
 *   npm run owner -- restore    adds the rule of the arena again, under a new number
 *
 * This is about the arena on testnet. For another account, `test` and `revoke` take
 * `--account C… --rule 1`.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { keypairSigner, ownerCall, testnetFeePayer } from '@nilkey/sdk';
import { contract, Keypair, scValToNative, xdr } from '@stellar/stellar-sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { allowedCalls, DEPLOYMENT, node, passphrase, read } from './testnet.ts';

const { contracts, rules } = deployment;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    account: { type: 'string' },
    rule: { type: 'string' },
  },
});
const { account = contracts.arena_account.id, rule = rules.arena_account.id } = values;
const ruleId = xdr.ScVal.scvU32(Number(rule));
const keys = process.env.OWNER_KEYS?.split(',').map((secret) => Keypair.fromSecret(secret)) ?? [];

async function call(name: string, args: xdr.ScVal[]) {
  const { txHash } = await ownerCall({
    rpc: node,
    passphrase,
    account,
    call: { contract: account, function: name, args },
    signEntry: keypairSigner(passphrase, ...keys),
    feePayer: await testnetFeePayer(node),
  });
  console.log(`${name}: https://stellar.expert/explorer/testnet/tx/${txHash}`);
  return txHash;
}

const commands: Record<string, () => Promise<unknown>> = {
  async test() {
    const rule = (await read(account, 'get_context_rule', ruleId)) as { name: string };
    await call('update_context_rule_name', [ruleId, xdr.ScVal.scvString(rule.name)]);
  },
  revoke: () => call('remove_context_rule', [ruleId]),
  async restore() {
    const wasm = await node.getContractWasmByContractId(account);
    const spec = contract.Spec.fromWasm(Buffer.from(wasm));
    const { target, identity } = rules.arena_account;
    const elementType = xdr.ScSpecTypeDef.scSpecTypeUdt(
      new xdr.ScSpecTypeUdt({ name: 'AllowedCall' }),
    );
    const calls = xdr.ScSpecTypeDef.scSpecTypeVec(new xdr.ScSpecTypeVec({ elementType }));
    const txHash = await call(
      'add_context_rule',
      spec.funcArgsToScVals('add_context_rule', {
        context_type: { tag: 'CallContract', values: [target] },
        name: 'upgrade',
        valid_until: undefined,
        signers: [
          { tag: 'External', values: [contracts.verifier.id, Buffer.from(identity, 'hex')] },
        ],
        policies: new Map([
          [contracts.policy.id, spec.nativeToScVal(allowedCalls(account), calls)],
        ]),
      }),
    );
    const sent = await node.getTransaction(txHash);
    if (sent.status !== 'SUCCESS' || !sent.returnValue) throw new Error(`${txHash} is missing`);
    rules.arena_account.id = scValToNative(sent.returnValue).id;
    writeFileSync(DEPLOYMENT, `${JSON.stringify(deployment, null, 2)}\n`);
    console.log(`The arena now has rule ${rules.arena_account.id}. Commit ${DEPLOYMENT}`);
  },
};
const command = commands[positionals[0] ?? ''];
if (!command) throw new Error('Usage: npm run owner -- test | revoke | restore');
await command();
