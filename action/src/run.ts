import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calls,
  installedWasm,
  NilkeyError,
  newestVersion,
  publishedWasm,
  type ReleaseReceipt,
  release,
  type TokenSource,
  testnetFeePayer,
  uploadWasm,
} from '@nilkey/sdk';
import { evidenceOf, type Outcome, summaryOf } from './evidence.ts';
import { ActionError, type Inputs, readInputs } from './inputs.ts';
import { type Runner, setOutputs, showError, tokenSource } from './runner.ts';

/** One job can upgrade a contract and publish its wasm, so neither may replace the other's file. */
const evidenceFile = (env: Runner) =>
  env.INPUT_CALL === 'registry-publish' ? 'nilkey-publish-evidence.json' : 'nilkey-evidence.json';

/** Releases a wasm and tells the run about it. Returns whether the wasm is released now. */
export async function run(env: Runner): Promise<boolean> {
  let inputs: Inputs | undefined;
  let outcome: Outcome;
  try {
    inputs = readInputs(env);
    const { newContract, publication } = inputs;
    if (newContract && publication) inputs = await withVersion(inputs, publication.name);
    outcome = await releaseWasm(inputs, tokenSource(env));
  } catch (error) {
    outcome = { error };
  }

  const evidence = evidenceOf(inputs, outcome);
  const file = evidenceFile(env);
  writeFileSync(join(env.GITHUB_WORKSPACE, file), JSON.stringify(evidence, null, 2));
  setOutputs(env, {
    'evidence-path': file,
    'wasm-hash': evidence.wasm_hash,
    digest: evidence.digest,
    'tx-hash': evidence.tx_hash,
    ledger: evidence.ledger,
  });
  const summary = summaryOf(evidence);
  appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  if (evidence.error) showError('Not released', evidence.error.message);
  else console.log(summary);
  return !evidence.error;
}

/**
 * Finds the version to deploy. An earlier run may have published this wasm already. A name belongs
 * to whoever used it first, so there can also be code of somebody else.
 */
async function withVersion(inputs: Inputs, name: string): Promise<Inputs> {
  const { node, passphrase, contract, wasmHash } = inputs;
  const newest = await newestVersion({ rpc: node, passphrase, registry: contract, name });
  if (Buffer.compare(newest.wasmHash, wasmHash) !== 0) {
    const message = `The newest version of ${name} in the Registry is not the wasm of this run. Publish it first, or choose another name if somebody else has this one`;
    throw new ActionError('invalid_input', message);
  }
  return { ...inputs, publication: { name, version: newest.version } };
}

function callOf({ call, contract, wasmHash, account, publication }: Inputs) {
  if (publication) {
    const { name, version = '' } = publication;
    return call === 'registry-deploy'
      ? calls.registryDeploy(contract, name, account, version)
      : calls.registryPublish(contract, name, account, wasmHash, version);
  }
  return call === 'upgrade'
    ? calls.upgrade(contract, wasmHash, account)
    : calls.upgradeHashOnly(contract, wasmHash);
}

async function releaseWasm(inputs: Inputs, getToken: TokenSource): Promise<Outcome> {
  const { network, node, passphrase, account, ruleId, contract, wasm, wasmHash } = inputs;
  const { publication, newContract, approval } = inputs;
  /** The wasm that the contract runs, or the newest one that the Registry has under the name. */
  const releasedWasm = () =>
    publication && !newContract
      ? publishedWasm({ rpc: node, passphrase, registry: contract, name: publication.name })
      : installedWasm(node, newContract ?? contract);

  const released = await releasedWasm();
  if (!released && !publication) {
    const message = `${network} has no contract ${contract} that can be upgraded`;
    throw new ActionError('invalid_input', message);
  }
  // Everybody can use a free name of the Registry, and deploy our wasm there with another admin.
  if (released && newContract) {
    const message = `${network} has a contract ${publication?.name} already: ${newContract}. If your own run deployed it, delete \`first-version: true\` from the workflow, so that the next run upgrades it. If not, somebody else controls it, so choose another name`;
    throw new ActionError('invalid_input', message);
  }
  const isReleased = (hash?: Uint8Array) => hash && Buffer.compare(hash, wasmHash) === 0;
  if (isReleased(released)) return {};

  const feePayer = inputs.feePayer ?? (await testnetFeePayer(node));
  await uploadWasm({ rpc: node, passphrase, wasm, feePayer });

  let receipt: Partial<ReleaseReceipt> | undefined;
  let error: unknown;
  try {
    const target = { rpc: node, passphrase, account, ruleId, call: callOf(inputs) };
    receipt = await release({ ...target, feePayer, getToken, approval });
    error = new ActionError('state_mismatch', `${contract} took the call, but nothing changed`);
  } catch (cause) {
    if (!(cause instanceof NilkeyError) || cause.stage !== 'submit' || newContract) throw cause;
    receipt = cause.attempt;
    error = cause;
  }
  // The contract has the last word, because anyone may send a copy of an authorization. The node
  // may need a moment to see the change.
  for (let tries = 1; tries <= 5; tries++) {
    if (isReleased(await releasedWasm().catch(() => undefined))) {
      return { release: receipt };
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return { release: receipt, error };
}
