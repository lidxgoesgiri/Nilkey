import {
  Account,
  type FeeBumpTransaction,
  type Keypair,
  rpc,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import type { ReleaseAttempt } from './authorize.ts';
import { NilkeyError, type ReleaseStage } from './errors.ts';

/** About five minutes, which is also how long a token lives. */
export const SIGNATURE_LEDGERS = 60;
const TRANSACTION_SECONDS = 120;
/** Stroops. The network takes less than this when it is not busy. */
const MAX_INCLUSION_FEE = '100000';
/** Stroops. This is all that a transaction can pay, but a fee bump can pay more. */
const MAX_FEE = 2n ** 32n - 1n;
const POLL_MS = 2_000;
/** How long after its expiry a transaction may still show up. */
const GRACE_SECONDS = 30;
const MAX_TRIES = 3;

export interface TransactionReceipt {
  txHash: string;
  ledger: number;
  /** Stroops. */
  fee: bigint;
  instructions: number;
}

export interface Network {
  simulate(
    operation: xdr.Operation,
    stage: ReleaseStage,
  ): Promise<rpc.Api.SimulateTransactionSuccessResponse>;
  /** The node checks the operation before it is sent, so a refusal costs nothing. */
  send(operation: xdr.Operation, attempt?: ReleaseAttempt): Promise<TransactionReceipt>;
}

/** Runs operations on the network. `feePayer` pays for them, and approves nothing else. */
export async function payWith(
  node: rpc.Server,
  passphrase: string,
  feePayer: Keypair,
): Promise<Network> {
  const payer = await accountOf(node, feePayer);
  if (!payer) {
    const message = `The fee payer ${feePayer.publicKey()} has no account on this network`;
    throw new NilkeyError('fee_payer_unfunded', 'prepare', message);
  }
  const build = (operation: xdr.Operation) => {
    const source = new Account(feePayer.publicKey(), `${payer.seqNum}`);
    return buildTransaction(source, passphrase, operation);
  };

  return {
    simulate: (operation, stage) => simulate(node, build(operation), stage),
    async send(operation, attempt) {
      const unchecked = build(operation);
      const checked = await simulate(node, unchecked, 'authorize', attempt);
      const transaction = assemble(unchecked, checked, feePayer);
      const { instructions } = checked.transactionData.build().resources;
      return { ...(await submit(node, transaction, attempt)), instructions };
    },
  };
}

/** Adds what the simulation found to a transaction with one operation, and signs it. */
export function assemble(
  unchecked: Transaction,
  checked: rpc.Api.SimulateTransactionSuccessResponse,
  feePayer: Keypair,
): Transaction | FeeBumpTransaction {
  const { networkPassphrase } = unchecked;
  const data = checked.transactionData.build();
  if (data.resourceFee + BigInt(unchecked.fee) <= MAX_FEE) {
    const transaction = rpc.assembleTransaction(unchecked, checked).build();
    transaction.sign(feePayer);
    return transaction;
  }
  // Rent costs this much while a network holds too much data. The fee bump then pays for all of
  // it, and the network does not look at the fee of the transaction inside.
  const transactionData = new SorobanDataBuilder(data).setResourceFee(0);
  const unpaid = rpc.assembleTransaction(unchecked, { ...checked, transactionData }).build();
  const { tx } = unpaid.toEnvelope().value as xdr.TransactionV1Envelope;
  const envelope = new xdr.TransactionV1Envelope({
    tx: new xdr.Transaction({ ...tx, ext: xdr.TransactionExt.sorobanData(data) }),
    signatures: [],
  });
  const inner = new Transaction(
    xdr.TransactionEnvelope.envelopeTypeTx(envelope),
    networkPassphrase,
  );
  inner.sign(feePayer);
  const bump = TransactionBuilder.buildFeeBumpTransaction(
    feePayer,
    MAX_INCLUSION_FEE,
    inner,
    networkPassphrase,
  );
  bump.sign(feePayer);
  return bump;
}

const buildTransaction = (source: Account, passphrase: string, operation: xdr.Operation) =>
  new TransactionBuilder(source, { fee: MAX_INCLUSION_FEE, networkPassphrase: passphrase })
    .addOperation(operation)
    .setTimeout(TRANSACTION_SECONDS)
    .build();

/** Unlike this, `getAccount` of the node reports a node that is down as a missing account. */
export async function accountOf(
  node: rpc.Server,
  owner: Keypair,
): Promise<xdr.AccountEntry | undefined> {
  const accountId = owner.xdrPublicKey();
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
  const { entries } = await ask(() => node.getLedgerEntries(key), 'prepare');
  const data = entries[0]?.val;
  return data?.type === 'account' ? data.value : undefined;
}

/** Simulates a transaction. When it carries an authorization, the node checks that too. */
async function simulate(
  node: rpc.Server,
  transaction: Transaction,
  stage: ReleaseStage,
  attempt?: ReleaseAttempt,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const result = await ask(() => node.simulateTransaction(transaction), stage, attempt);
  if (rpc.Api.isSimulationError(result)) throw refusal(result, stage, attempt);
  return result;
}

export function refusal(
  { error, events }: rpc.Api.SimulateTransactionErrorResponse,
  stage: ReleaseStage,
  attempt?: ReleaseAttempt,
) {
  const [summary = ''] = error.split('\n');
  const contractError = contractErrorIn(events);
  const reason = contractError === undefined ? firstErrorIn(events) : undefined;
  const message = reason ? `${summary}: ${reason}` : summary;
  return new NilkeyError('refused', stage, message, { contractError, attempt });
}

/** Simulates an operation from an account that need not exist, because nothing is sent. */
export function dryRun(node: rpc.Server, passphrase: string, operation: xdr.Operation) {
  const nobody = new Account(StrKey.encodeEd25519PublicKey(new Uint8Array(32)), '0');
  const transaction = buildTransaction(nobody, passphrase, operation);
  return ask(() => node.simulateTransaction(transaction), 'prepare');
}

/** Sends a signed transaction and waits until it is certain what became of it. */
export async function submit(
  node: rpc.Server,
  transaction: Transaction | FeeBumpTransaction,
  attempt?: ReleaseAttempt,
) {
  const txHash = Buffer.from(transaction.hash()).toString('hex');
  const { timeBounds } =
    'innerTransaction' in transaction ? transaction.innerTransaction : transaction;
  const expiry = Number(timeBounds?.maxTime);
  const failed = (message: string, contractError?: number) =>
    new NilkeyError('submit_failed', 'submit', message, { txHash, contractError, attempt });

  let accepted = false;
  let cause: unknown;
  while (Date.now() / 1000 < expiry + GRACE_SECONDS) {
    try {
      const sent: rpc.Api.SendTransactionResponse | undefined = accepted
        ? undefined
        : await node.sendTransaction(transaction);
      accepted ||= sent?.status === 'PENDING' || sent?.status === 'DUPLICATE';

      // Look before believing a rejection: the answer to an earlier attempt may have been lost.
      const found = await node.getTransaction(txHash);
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { txHash, ledger: found.ledger, fee: found.resultXdr.feeCharged };
      }
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) {
        const contractError = contractErrorIn(found.diagnosticEventsXdr ?? []);
        throw failed(`The transaction failed in ledger ${found.ledger}`, contractError);
      }
      if (sent?.status === 'ERROR') {
        throw failed(`The network rejected the transaction: ${sent.errorResult?.result.type}`);
      }
      if (Number(found.latestLedgerCloseTime) > expiry) {
        throw failed('The transaction expired before a ledger included it');
      }
    } catch (error) {
      if (error instanceof NilkeyError) throw error;
      cause = error;
    }
    await sleep(POLL_MS);
  }
  const message = `The RPC node stopped answering, so the result is unknown: ${messageOf(cause)}`;
  throw new NilkeyError('confirm_timeout', 'submit', message, { txHash, attempt, cause });
}

export const ask = <T>(
  request: () => Promise<T>,
  stage: ReleaseStage,
  attempt?: ReleaseAttempt,
): Promise<T> =>
  repeat(request, (cause) => {
    const message = `The RPC node does not answer: ${messageOf(cause)}`;
    return new NilkeyError('rpc_unavailable', stage, message, { attempt, cause });
  });

/** Repeats a request that fails, because the contract refuses a second attempt of the same run. */
export async function repeat<T>(
  request: () => Promise<T>,
  giveUp: (cause: unknown) => Error,
): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await request();
    } catch (cause) {
      if (tries === MAX_TRIES) throw giveUp(cause);
      await sleep(tries * 1_000);
    }
  }
}

/** The host itself only reports that an authorization failed. The reason is in the events. */
function contractErrorIn(events: xdr.DiagnosticEvent[]): number | undefined {
  const topics = events.flatMap(({ event }) => event.body.value.topics);
  const codes = topics.flatMap((topic) =>
    topic.type === 'scvError' && topic.value.type === 'sceContract' ? [topic.value.value] : [],
  );
  return codes.at(-1);
}

/** What the host noted first. Its later errors only repeat that something failed. */
function firstErrorIn(events: xdr.DiagnosticEvent[]): string | undefined {
  for (const { event } of events) {
    const { topics, data } = event.body.value;
    const [note] = data.type === 'scvVec' ? (data.value ?? []) : [data];
    const isError = topics.some(({ type }) => type === 'scvError');
    if (isError && note?.type === 'scvString') return `${note.value}`;
  }
  return undefined;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const messageOf = (cause: unknown) => (cause as Error | undefined)?.message ?? String(cause);
