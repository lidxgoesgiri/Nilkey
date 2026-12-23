import { inspectRelease, type ReleaseRecord } from '@nilkey/sdk';
import { type rpc, scValToNative, type xdr } from '@stellar/stellar-sdk';
import {
  ask,
  type ChainKey,
  deployment,
  hex,
  PASSPHRASE,
  transactionUrl,
} from '../platform/chain.ts';
import type { Release } from './schemas.ts';

const { verifier, lab_verifier } = deployment.contracts;

/** The keys of GitHub that our verifiers trust, and older ones. */
export async function readIssuerKeys(node: rpc.Server): Promise<ChainKey[]> {
  // The second verifier never changes its keys, so it still has those of older tokens.
  const sets = await Promise.all(
    [verifier, lab_verifier].map(({ id }) => ask<{ keys: ChainKey[] }>(node, id, 'key_set')),
  );
  const keys = sets.flatMap(({ value }) => value.keys);
  return [...new Map(keys.map((key) => [hex(key.modulus), key])).values()];
}

interface Transaction extends Pick<ReleaseRecord, 'envelope' | 'event' | 'closedAt'> {
  txHash: string;
  ledger: number;
}

/** Checks the release in a transaction again, and describes it. It throws when there is none. */
export async function inspect(
  { txHash, ledger, ...record }: Transaction,
  keys: ChainKey[],
): Promise<Omit<Release, 'id'>> {
  const issuerKeys = keys.map((key) => ({ kidHash: key.kid_hash, modulus: key.modulus }));
  const { account, ruleId, call, claims, keyId, checks } = await inspectRelease({
    ...{ ...record, passphrase: PASSPHRASE, issuerKeys },
  });

  const results = Object.entries(checks) as [Release['checks'][number]['id'], boolean][];
  const repository = `https://github.com/${claims.repository}`;
  return {
    tx_hash: txHash,
    ledger,
    closed_at: timeOf(record.closedAt),
    account,
    rule_id: ruleId,
    call: { ...call, args: call.args.map(describeArgument) },
    source: {
      repository: claims.repository,
      repository_id: claims.repository_id,
      ref: claims.ref,
      commit: claims.sha,
      workflow: claims.job_workflow_ref.split('@')[0] ?? '',
      environment: claims.environment,
      event: claims.event_name,
      run_id: claims.run_id,
      run_attempt: Number(claims.run_attempt),
      actor: claims.actor,
    },
    token: { key_id: keyId, issued_at: timeOf(claims.iat), expires_at: timeOf(claims.exp) },
    checks: results.map(([id, passed]) => ({ id, passed })),
    verified: results.every(([, passed]) => passed),
    links: {
      transaction: transactionUrl(txHash),
      run: `${repository}/actions/runs/${claims.run_id}`,
      commit: `${repository}/commit/${claims.sha}`,
    },
  };
}

const timeOf = (seconds: number) => new Date(seconds * 1000).toISOString();

function describeArgument(argument: xdr.ScVal): Release['call']['args'][number] {
  if (argument.type === 'scvBytes') return { type: 'bytes', value: hex(scValToNative(argument)) };
  if (argument.type === 'scvAddress') return { type: 'address', value: scValToNative(argument) };
  return { type: 'xdr', value: argument.toXdr('base64') };
}
