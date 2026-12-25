/**
 * Calls that only the owner of a release account can make. OWNER_KEYS in .env has the secret keys of
 * the owner, with commas between them.
 *
 *   npm run owner -- test             shows that the keys work, and changes nothing
 *   npm run owner -- revoke           removes the rule of a workflow, which can then release nothing
 *   npm run owner -- update-workflow  makes a rule trust the newest commit of the shared workflow
 *   npm run owner -- allow-publish    lets the workflow of a rule also publish in the Stellar
 *                                     Registry, only as `--name my-contract`
 *   npm run owner -- add-approver     makes a rule want the approval of a person for each release,
 *                                     with `--approver G…`
 *   npm run owner -- remove-approver  lets the workflow release without that person again
 *   npm run owner -- restore          adds the rule of the arena again, under a new number
 *
 * This is about the arena on testnet. For another account, all but `restore` take
 * `--account C… --rule 1`.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { keypairSigner, ownerCall, SHARED_WORKFLOW, testnetFeePayer } from '@nilkey/sdk';
import { contract, Keypair, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import {
  type AllowedCall,
  address,
  allowedCalls,
  allowedPublications,
  allowedUpgrade,
  atNewestCommit,
  DEPLOYMENT,
  node,
  passphrase,
  REGISTRY,
  read,
} from './testnet.ts';

const { contracts, rules } = deployment;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    account: { type: 'string' },
    rule: { type: 'string' },
    name: { type: 'string' },
    approver: { type: 'string' },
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

interface NewRule {
  name: string;
  /** Who signs: the contract that checks tokens, and the workflow in the form of docs/protocol.md. */
  verifier: string;
  identity: string;
  target: string;
  policy: string;
  allowed: { function: string; pinned: Map<number, Uint8Array> }[];
}

/** Lets a workflow make a few calls of one contract. Returns the number of the rule. */
async function addRule(rule: NewRule): Promise<number> {
  const wasm = await node.getContractWasmByContractId(account);
  const spec = contract.Spec.fromWasm(Buffer.from(wasm));
  const elementType = xdr.ScSpecTypeDef.scSpecTypeUdt(
    new xdr.ScSpecTypeUdt({ name: 'AllowedCall' }),
  );
  const calls = xdr.ScSpecTypeDef.scSpecTypeVec(new xdr.ScSpecTypeVec({ elementType }));
  const identity = Buffer.from(rule.identity, 'hex');
  const txHash = await call(
    'add_context_rule',
    spec.funcArgsToScVals('add_context_rule', {
      context_type: { tag: 'CallContract', values: [rule.target] },
      name: rule.name,
      valid_until: undefined,
      signers: [{ tag: 'External', values: [rule.verifier, identity] }],
      policies: new Map([[rule.policy, spec.nativeToScVal(rule.allowed, calls)]]),
    }),
  );
  const sent = await node.getTransaction(txHash);
  if (sent.status !== 'SUCCESS' || !sent.returnValue) throw new Error(`${txHash} is missing`);
  return scValToNative(sent.returnValue).id;
}

/** The rule of a workflow, which has a contract that checks its tokens and a policy. */
async function workflowRule() {
  const found = (await read(account, 'get_context_rule', ruleId)) as {
    context_type: [kind: string, target: string];
    signers: [kind: string, address: string, identity?: string][];
    signer_ids: number[];
    policies: string[];
  };
  const [, verifier, identity] = found.signers.find(([kind]) => kind === 'External') ?? [];
  const [policy] = found.policies;
  if (!verifier || !identity || !policy) throw new Error(`Rule ${rule} is not for a workflow`);
  const place = found.signers.findIndex(([kind]) => kind === 'Delegated');
  const [person, id] = [found.signers[place]?.[1], found.signer_ids[place]];
  // The person whom the rule names besides the workflow. A release can carry one approval.
  const approver = person && id !== undefined ? { person, id } : undefined;
  return { ...found, verifier, identity, policy, approver };
}

const commands: Record<string, () => Promise<unknown>> = {
  async test() {
    const rule = (await read(account, 'get_context_rule', ruleId)) as { name: string };
    await call('update_context_rule_name', [ruleId, xdr.ScVal.scvString(rule.name)]);
  },
  revoke: () => call('remove_context_rule', [ruleId]),
  async 'update-workflow'() {
    const { signers, signer_ids, verifier, identity } = await workflowRule();
    const newest = atNewestCommit(identity);
    const identities = signers.map(([, , other]) => other);
    // With two signers a rule needs both, so nothing can be released between these calls.
    if (!identities.includes(newest)) {
      const parts = [address(verifier), xdr.ScVal.scvBytes(Buffer.from(newest, 'hex'))];
      const signer = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('External'), ...parts]);
      await call('add_signer', [ruleId, signer]);
    }
    const isOld = (other?: string) => other !== newest && other?.startsWith(newest.slice(0, -40));
    for (const id of signer_ids.filter((_, index) => isOld(identities[index]))) {
      await call('remove_signer', [ruleId, xdr.ScVal.scvU32(id)]);
    }
    const { workflowPath, workflowCommit } = SHARED_WORKFLOW;
    console.log(`Rule ${rule} now trusts ${workflowPath}@${workflowCommit}`);
  },
  async 'allow-publish'() {
    const { name } = values;
    if (!name) throw new Error('Add the name in the Registry, such as --name my-contract');
    const { verifier, identity, policy, approver } = await workflowRule();
    const allowed = allowedPublications(name, account);
    const target = REGISTRY;
    const id = await addRule({ name: 'publish', verifier, identity, target, policy, allowed });
    console.log(`The workflow of rule ${rule} can now publish ${name} with rule ${id}`);
    if (approver) console.log(`It needs no approval of ${approver.person} for that`);
  },
  async 'add-approver'() {
    const { approver: person = '' } = values;
    if (!StrKey.isValidEd25519PublicKey(person)) {
      throw new Error('Add the address of the person, such as --approver G…');
    }
    const { approver, policy, context_type } = await workflowRule();
    if (approver) throw new Error(`Rule ${rule} already names ${approver.person}`);
    // An approval is always for an upgrade, so any other rule would allow nothing any more.
    const calls = await read(policy, 'allowed_calls', address(account), ruleId);
    allowedUpgrade(calls as AllowedCall[], context_type[1], new Uint8Array(32), account);
    const parts = [xdr.ScVal.scvSymbol('Delegated'), address(person)];
    await call('add_signer', [ruleId, xdr.ScVal.scvVec(parts)]);
    console.log(`Rule ${rule} now releases only what ${person} approves too`);
  },
  async 'remove-approver'() {
    const { approver } = await workflowRule();
    if (!approver) throw new Error(`Rule ${rule} names no person`);
    await call('remove_signer', [ruleId, xdr.ScVal.scvU32(approver.id)]);
    console.log(`Rule ${rule} releases without ${approver.person} again`);
  },
  async restore() {
    const [verifier, policy] = [contracts.verifier.id, contracts.policy.id];
    const { target, identity } = rules.arena_account;
    const allowed = allowedCalls(account);
    const id = await addRule({ name: 'upgrade', verifier, identity, target, policy, allowed });
    rules.arena_account.id = id;
    writeFileSync(DEPLOYMENT, `${JSON.stringify(deployment, null, 2)}\n`);
    console.log(`The arena now has rule ${id}. Commit ${DEPLOYMENT}`);
  },
};
const command = commands[positionals[0] ?? ''];
if (!command) throw new Error(`Usage: npm run owner -- ${Object.keys(commands).join(' | ')}`);
await command();
