/**
 * Shows on testnet what the release rules let through and what they refuse, with fresh tokens.
 * Only a run on GitHub gets those, so `.github/workflows/e2e.yml` starts this.
 *
 *   arena             a release of the arena contract, then three attacks on it
 *   revoked           the same workflow after `npm run owner -- revoke`
 *   wrong-workflow    this workflow tries to release the demo contract, which is not its own
 *
 * What each of them did goes to evidence/, in the same form as the action writes it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  authorizeRelease,
  type ContractCall,
  calls,
  describeError,
  payWith,
  type ReleaseReceipt,
  release,
  testnetFeePayer,
  uploadWasm,
} from '@nilkey/sdk';
import { Address, hash, Operation, xdr } from '@stellar/stellar-sdk';
import { evidenceOf } from '../action/src/evidence.ts';
import { type Runner, tokenSource } from '../action/src/runner.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { node, passphrase } from './testnet.ts';

const { contracts, rules } = deployment;
const getToken = tokenSource(process.env as Runner);
const feePayer = await testnetFeePayer(node);

type Attempt = Partial<ReleaseReceipt>;
interface Scenario {
  name: string;
  /** Part of the error that has to come. Without it the call has to succeed. */
  refusal?: string;
  signer: keyof typeof rules;
  call: ContractCall;
  run: () => Promise<Attempt>;
}

async function play({ name, refusal, signer, call, run }: Scenario): Promise<Attempt> {
  const outcome = await run().then(
    (receipt) => ({ release: receipt }),
    (error: unknown) => ({ error }),
  );
  const what = 'error' in outcome ? describeError(outcome.error) : 'The network accepted it.';
  const isExpected = refusal ? 'error' in outcome && what.includes(refusal) : 'release' in outcome;
  console.log(`${isExpected ? 'ok    ' : 'FAILED'} ${name}: ${what}`);
  if (!isExpected) process.exitCode = 1;

  const about = {
    network: 'testnet' as const,
    account: contracts[signer].id,
    ruleId: rules[signer].id,
    contract: call.contract,
    call: call.function,
  };
  mkdirSync('evidence', { recursive: true });
  writeFileSync(`evidence/${name}.json`, JSON.stringify(evidenceOf(about, outcome), null, 2));
  return 'release' in outcome ? outcome.release : {};
}

const releaseOf = (signer: keyof typeof rules, call: ContractCall) => {
  const [account, ruleId] = [contracts[signer].id, rules[signer].id];
  return release({ rpc: node, passphrase, account, ruleId, call, feePayer, getToken });
};

/** The same contract with the number of this run in it, so that there is something to release. */
function stamped(wasm: Uint8Array): Uint8Array {
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  // A section of the kind 0 has a name and a content that nothing runs. Both numbers are lengths.
  const section = Buffer.from(`\x03run${run}-${attempt}`);
  return Buffer.concat([wasm, Buffer.from([0, section.length]), section]);
}

async function arena() {
  const [app, account] = [contracts.arena_app.id, contracts.arena_account.id];
  const deployed = Buffer.from(contracts.arena_app.wasm_hash, 'hex');
  const wasm = stamped(await node.getContractWasmByHash(deployed));
  await uploadWasm({ rpc: node, passphrase, wasm, feePayer });
  const upgrade = calls.upgrade(app, hash(wasm), account);

  const { txHash } = await play({
    name: 'release',
    signer: 'arena_account',
    call: upgrade,
    run: () => releaseOf('arena_account', upgrade),
  });

  await play({
    name: 'replay',
    refusal: 'nonce already exists',
    signer: 'arena_account',
    call: upgrade,
    // Everyone can read the approval on the chain, and send it once more.
    async run() {
      const sent = await node.getTransaction(`${txHash}`);
      if (sent.status !== 'SUCCESS') throw new Error(`The node does not have ${txHash}`);
      const { tx } = sent.envelopeXdr.value;
      const [operation] = 'operations' in tx ? tx.operations : [];
      if (operation?.body.type !== 'invokeHostFunction') throw new Error(`${txHash} calls nothing`);
      const { hostFunction, auth } = operation.body.value;
      const network = await payWith(node, passphrase, feePayer);
      return network.send(Operation.invokeHostFunction({ func: hostFunction, auth }));
    },
  });

  const downgrade = calls.upgrade(app, deployed, account);
  await play({
    name: 'swapped-wasm',
    refusal: 'AudienceMismatch (4009)',
    signer: 'arena_account',
    call: downgrade,
    // GitHub approves one wasm, and the approval is sent with the hash of another.
    async run() {
      const network = await payWith(node, passphrase, feePayer);
      const approvalOf = async (call: ContractCall) => {
        const operation = Operation.invokeContractFunction(call);
        const { result, latestLedger } = await network.simulate(operation, 'prepare');
        const [unsigned] = result?.auth ?? [];
        if (!unsigned) throw new Error(`${call.function} needs no approval`);
        return { unsigned, latestLedger };
      };
      const { unsigned, latestLedger } = await approvalOf(upgrade);
      const { rootInvocation } = (await approvalOf(downgrade)).unsigned;
      const { id: ruleId, identity } = rules.arena_account;
      const { entry, ...attempt } = await authorizeRelease(
        unsigned,
        {
          account,
          ruleId,
          verifier: contracts.verifier.id,
          identity: Buffer.from(identity, 'hex'),
          getToken,
        },
        latestLedger + 60,
        passphrase,
      );
      const { credentials } = entry;
      const auth = [new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation })];
      const operation = Operation.invokeContractFunction({ ...downgrade, auth });
      return { ...(await network.send(operation, attempt)), ...attempt };
    },
  });

  const takeover = {
    contract: app,
    function: 'set_admin',
    args: [new Address(feePayer.publicKey()).toScVal()],
  };
  await play({
    name: 'takeover',
    refusal: 'CallNotAllowed (4106)',
    signer: 'arena_account',
    call: takeover,
    run: () => releaseOf('arena_account', takeover),
  });
}

/** Asks for a release that has to be refused. */
const refused = (name: string, refusal: string, of: 'arena' | 'demo') => async () => {
  const { id, wasm_hash } = contracts[`${of}_app`];
  const signer = `${of}_account` as const;
  const call = calls.upgrade(id, Buffer.from(wasm_hash, 'hex'), contracts[signer].id);
  await play({ name, refusal, signer, call, run: () => releaseOf(signer, call) });
};

const suites: Record<string, () => Promise<void>> = {
  arena,
  revoked: refused('revoked', 'ContextRuleNotFound (3000)', 'arena'),
  'wrong-workflow': refused('other-workflow', 'WorkflowMismatch (4013)', 'demo'),
};
const suite = suites[process.argv[2] ?? ''];
if (!suite) throw new Error(`Usage: e2e ${Object.keys(suites).join(' | ')}`);
await suite();
