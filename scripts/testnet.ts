import { isDeepStrictEqual } from 'node:util';
import {
  type ContractCall,
  calls,
  encodeIdentity,
  type ReleaseAttempt,
  readContract,
  SHARED_WORKFLOW,
  submit,
} from '@nilkey/sdk';
import {
  Address,
  FeeBumpTransaction,
  hash,
  inspectAuthEntry,
  type Keypair,
  Networks,
  Operation,
  rpc,
  SignerKey,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { ask } from '../sdk/src/node.ts';

export const passphrase = Networks.TESTNET;
// Most answers come within a second. The SDK repeats a request that gets none.
export const node = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 5_000 });
/** What `deploy.ts` deployed. Everything that needs an address reads it from here. */
export const DEPLOYMENT = 'contracts/deployments/testnet.json';
export const LEDGERS_PER_DAY = 17_280;

export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
export const address = (id: string) => new Address(id).toScVal();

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

/** A node looks through this many ledgers for each question about events. */
const SEARCHED_LEDGERS = 10_000;

/** The last release that an account approved. It is `undefined` when the node has none any more. */
export async function newestRelease(account: string) {
  const { latestLedger, oldestLedger } = await ask(() => node.getHealth(), 'prepare');
  const name = xdr.ScVal.scvSymbol('release_authorized').toXdr('base64');
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [deployment.contracts.policy.id],
      topics: [[name, new Address(account).toScVal().toXdr('base64'), '*']],
    },
  ];
  // The node drops its oldest ledgers while we ask for them.
  const first = oldestLedger + 10;
  for (let endLedger = latestLedger + 1; endLedger > first; endLedger -= SEARCHED_LEDGERS) {
    const startLedger = Math.max(first, endLedger - SEARCHED_LEDGERS);
    const question = { startLedger, endLedger, filters };
    const { events } = await ask(() => node.getEvents(question), 'prepare');
    const event = events.at(-1);
    if (event) return event;
  }
  return undefined;
}

/**
 * Sends a call without asking a node first, so that the network itself has to refuse it. A node
 * gives no resources for a call that fails. This takes those of the last release of the account.
 */
export async function sendUnasked(
  call: ContractCall,
  entry: xdr.SorobanAuthorizationEntry,
  feePayer: Keypair,
  attempt?: ReleaseAttempt,
) {
  const { address, nonce } = inspectAuthEntry(entry);
  if (address === null || nonce === null) throw new Error('No account approves this call');
  const event = await newestRelease(address);
  const last = event && (await ask(() => node.getTransaction(event.txHash), 'prepare'));
  if (last?.status !== 'SUCCESS') throw new Error(`The node has no release of ${address}`);

  const envelope = TransactionBuilder.fromXdr(last.envelopeXdr, passphrase);
  const { ext } = (envelope instanceof FeeBumpTransaction ? envelope.innerTransaction : envelope)
    .tx;
  if (ext.type !== 'sorobanData') throw new Error(`${event?.txHash} calls no contract`);
  const resources = new SorobanDataBuilder(ext.value);
  const written = resources.getReadWrite().filter((key) => !isNonce(key));
  const ownNonce = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(address).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce })),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );

  const payer = await ask(() => node.getAccount(feePayer.publicKey()), 'prepare');
  const transaction = new TransactionBuilder(payer, {
    fee: '100000',
    networkPassphrase: passphrase,
  })
    .addOperation(Operation.invokeContractFunction({ ...call, auth: [entry] }))
    .setSorobanData(resources.setReadWrite([...written, ownNonce]).build())
    .setTimeout(120)
    .build();
  transaction.sign(feePayer);
  return submit(node, transaction, attempt);
}

const isNonce = (key: xdr.LedgerKey) =>
  key.type === 'contractData' && key.value.key.type === 'scvLedgerKeyNonce';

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

/** The Stellar Registry on testnet, where everybody can publish. */
export const REGISTRY = 'CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S';

/** Lets a workflow publish any wasm under one name, with its account as the author. */
export function allowedPublications(name: string, account: string) {
  const call = calls.registryPublish(REGISTRY, name, account, new Uint8Array(32), '');
  const pinned = new Map(call.args.slice(0, 2).map((arg, index) => [index, hash(arg.toXdr())]));
  return [{ function: call.function, pinned }];
}

/** What our release rules allow: an upgrade that names their account as the operator. */
export const allowedCalls = (account: string) => [
  { function: 'upgrade', pinned: new Map([[1, hash(new Address(account).toScVal().toXdr())]]) },
];

/** One of the calls that the policy has stored for a rule. */
export interface AllowedCall {
  function: string;
  /** The hash of each argument that the rule fixes, by its place. */
  pinned: Record<string, string>;
}

/** The upgrade that a rule allows. A plan fixes the operator, when the contract takes one. */
export function allowedUpgrade(
  allowed: AllowedCall[],
  target: string,
  wasmHash: Uint8Array,
  account: string,
): ContractCall {
  const upgrade = allowed.find(({ function: name }) => name === 'upgrade');
  if (!upgrade) throw new Error('This rule allows no upgrade');
  return Object.keys(upgrade.pinned).length > 0
    ? calls.upgrade(target, wasmHash, account)
    : calls.upgradeHashOnly(target, wasmHash);
}

/** How much each key of an account weighs. */
export const weightsOf = ({ accountId, thresholds, signers }: xdr.AccountEntry) =>
  new Map([
    [StrKey.encodeEd25519PublicKey(accountId.value.toBytes()), thresholds.toBytes()[0] ?? 0],
    ...signers.map(({ key, weight }) => [SignerKey.encodeSignerKey(key), weight] as const),
  ]);

/** Whether a contract takes these keys for an account. It refuses one that weighs nothing. */
export function canSign(account: xdr.AccountEntry, keys: Keypair[]) {
  const weights = weightsOf(account);
  const found = keys.map((key) => weights.get(key.publicKey()) ?? 0);
  const [, , middle = 0] = account.thresholds.toBytes();
  const sum = found.reduce((total, weight) => total + weight, 0);
  return keys.length > 0 && !found.includes(0) && sum >= middle;
}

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

/** The identity of a rule that trusts the shared workflow, at the commit that new plans name. */
export function atNewestCommit(identity: string) {
  const { workflowPath, workflowCommit } = SHARED_WORKFLOW;
  // docs/protocol.md has the layout. The path is at byte 51, and the commit is the end.
  if (identity.slice(102, 166) !== hex(hash(workflowPath))) {
    throw new Error('This rule does not trust the shared workflow');
  }
  return identity.slice(0, -40) + workflowCommit;
}
