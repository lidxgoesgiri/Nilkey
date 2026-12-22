import { isDeepStrictEqual } from 'node:util';
import { type ContractCall, encodeIdentity, readContract } from '@nilkey/sdk';
import { Address, hash, Networks, rpc } from '@stellar/stellar-sdk';

export const passphrase = Networks.TESTNET;
// Most answers come within a second. The SDK repeats a request that gets none.
export const node = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 5_000 });
/** What `deploy.ts` deployed. Everything that needs an address reads it from here. */
export const DEPLOYMENT = 'contracts/deployments/testnet.json';
export const LEDGERS_PER_DAY = 17_280;

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** Asks a contract something. The answer has the same form as in a JSON file. */
export async function read(contract: string, name: string, ...args: ContractCall['args']) {
  const call = { contract, function: name, args };
  const { value } = await readContract({ rpc: node, passphrase, call });
  return plain(value);
}

function plain(value: unknown): unknown {
  if (value instanceof Uint8Array) return hex(value);
  if (typeof value === 'bigint') return `${value}`;
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, plain(part)]));
}

/** The answer of `key_set`. */
export interface KeySet {
  generation: number;
  keys: { kid_hash: string; modulus: string }[];
  pending_keys: KeySet['keys'] | null;
  activates_at: string | null;
  rotation: string | null;
  activation_delay: string;
}

/** What a verifier needs so that it trusts the keys that GitHub publishes at this second. */
export function keyStep(
  { keys, pending_keys, activates_at }: KeySet,
  github: unknown,
  now: number,
) {
  // Keys that GitHub has withdrawn since then must not become active, however long they waited.
  if (!isDeepStrictEqual(pending_keys ?? keys, github)) return 'propose';
  if (activates_at === null) return 'up-to-date';
  return now < Number(activates_at) ? 'wait' : 'activate';
}

/** What our release rules allow: an upgrade that names their account as the operator. */
export const allowedCalls = (account: string) => [
  { function: 'upgrade', pinned: new Map([[1, hash(new Address(account).toScVal().toXdr())]]) },
];

/** A workflow in the words of the deployment file. */
export interface Workflow {
  repository: string;
  repository_id: string;
  repository_owner_id: string;
  environment: string;
  file: string;
  ref: string;
}

export const identityOf = (workflow: Workflow, commit: string | null = null) =>
  hex(
    encodeIdentity({
      repositoryId: BigInt(workflow.repository_id),
      repositoryOwnerId: BigInt(workflow.repository_owner_id),
      environment: workflow.environment,
      workflowPath: `${workflow.repository}/.github/workflows/${workflow.file}`,
      ref: workflow.ref,
      workflowCommit: commit,
    }),
  );
