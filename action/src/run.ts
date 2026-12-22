import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calls,
  installedWasm,
  NilkeyError,
  type ReleaseReceipt,
  release,
  type TokenSource,
  testnetFeePayer,
  uploadWasm,
} from '@nilkey/sdk';
import { evidenceOf, type Outcome, summaryOf } from './evidence.ts';
import { ActionError, type Inputs, readInputs } from './inputs.ts';
import { type Runner, setOutputs, showError, tokenSource } from './runner.ts';

const EVIDENCE_FILE = 'nilkey-evidence.json';

/** Releases a wasm and tells the run about it. Returns whether the contract runs the wasm now. */
export async function run(env: Runner): Promise<boolean> {
  let inputs: Inputs | undefined;
  let outcome: Outcome;
  try {
    inputs = readInputs(env);
    outcome = await releaseWasm(inputs, tokenSource(env));
  } catch (error) {
    outcome = { error };
  }

  const evidence = evidenceOf(inputs, outcome);
  writeFileSync(join(env.GITHUB_WORKSPACE, EVIDENCE_FILE), JSON.stringify(evidence, null, 2));
  setOutputs(env, {
    'evidence-path': EVIDENCE_FILE,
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

async function releaseWasm(inputs: Inputs, getToken: TokenSource): Promise<Outcome> {
  const { network, node, passphrase, account, ruleId, contract, call, wasm, wasmHash } = inputs;
  const installed = await installedWasm(node, contract);
  if (!installed) {
    const message = `${network} has no contract ${contract} that can be upgraded`;
    throw new ActionError('invalid_input', message);
  }
  const isReleased = (hash?: Uint8Array) => hash && Buffer.compare(hash, wasmHash) === 0;
  if (isReleased(installed)) return {};

  const feePayer = inputs.feePayer ?? (await testnetFeePayer(node));
  await uploadWasm({ rpc: node, passphrase, wasm, feePayer });

  let receipt: Partial<ReleaseReceipt> | undefined;
  let error: unknown;
  try {
    const upgrade =
      call === 'upgrade'
        ? calls.upgrade(contract, wasmHash, account)
        : calls.upgradeHashOnly(contract, wasmHash);
    const target = { rpc: node, passphrase, account, ruleId, call: upgrade };
    receipt = await release({ ...target, feePayer, getToken });
    error = new ActionError('state_mismatch', `${contract} took the call but kept its wasm`);
  } catch (cause) {
    if (!(cause instanceof NilkeyError) || cause.stage !== 'submit') throw cause;
    receipt = cause.attempt;
    error = cause;
  }
  // The contract has the last word, because anyone may send a copy of an authorization. The node
  // may need a moment to see the change.
  for (let tries = 1; tries <= 5; tries++) {
    if (isReleased(await installedWasm(node, contract).catch(() => undefined))) {
      return { release: receipt };
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return { release: receipt, error };
}
