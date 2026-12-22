import {
  Account,
  Address,
  Contract,
  inspectAuthEntry,
  type Keypair,
  Operation,
  rpc,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { authorizeRelease, type ReleaseAttempt, type TokenSource } from './authorize.ts';
import { NilkeyError, type ReleaseStage } from './errors.ts';

/** About five minutes, which is also how long a token lives. */
const SIGNATURE_LEDGERS = 60;
const TRANSACTION_SECONDS = 120;
/** Stroops. The network takes less than this when it is not busy. */
const MAX_INCLUSION_FEE = '100000';
const POLL_MS = 2_000;
/** How long after its expiry a transaction may still show up. */
const GRACE_SECONDS = 30;
const MAX_TRIES = 3;

export interface ReleaseCall {
  contract: string;
  function: string;
  args: xdr.ScVal[];
}

export interface ReleaseInput {
  rpc: rpc.Server;
  passphrase: string;
  /** The release account, and the rule that lets this workflow make the call. */
  account: string;
  ruleId: number;
  call: ReleaseCall;
  /** Pays for the transaction. It needs no rights over the account or the contract. */
  feePayer: Keypair;
  getToken: TokenSource;
}

export interface ReleaseReceipt extends ReleaseAttempt {
  txHash: string;
  ledger: number;
  /** Stroops. */
  fee: bigint;
  instructions: number;
}

/**
 * Makes one call of a contract, signed by the token of a workflow run.
 *
 * The node checks the signed call before it is sent, so a refusal costs nothing. A release that
 * fails throws a `NilkeyError`. This does not look at what the call changed.
 */
export async function release(input: ReleaseInput): Promise<ReleaseReceipt> {
  const { rpc: node, passphrase, account, ruleId, call, feePayer } = input;
  const sequence = await sequenceOf(node, feePayer);
  const build = (operation: xdr.Operation) =>
    new TransactionBuilder(new Account(feePayer.publicKey(), sequence), {
      fee: MAX_INCLUSION_FEE,
      networkPassphrase: passphrase,
    })
      .addOperation(operation)
      .setTimeout(TRANSACTION_SECONDS)
      .build();

  const readRule = new Contract(account).call('get_context_rule', xdr.ScVal.scvU32(ruleId));
  const rule = await simulate(node, build(readRule), 'prepare');
  const workflow = workflowOf(rule);

  const recorded = await simulate(node, build(Operation.invokeContractFunction(call)), 'prepare');
  const { entry, ...attempt } = await authorizeRelease(
    onlyAuthorization(recorded, account, call),
    { account, ruleId, ...workflow, getToken: orTokenUnavailable(input.getToken) },
    recorded.latestLedger + SIGNATURE_LEDGERS,
    passphrase,
  );

  const signed = build(Operation.invokeContractFunction({ ...call, auth: [entry] }));
  const checked = await simulate(node, signed, 'authorize', attempt);
  const transaction = rpc.assembleTransaction(signed, checked).build();
  transaction.sign(feePayer);
  const result = await submit(node, transaction, attempt);
  const { instructions } = checked.transactionData.build().resources;
  return { ...result, ...attempt, instructions };
}

async function sequenceOf(node: rpc.Server, feePayer: Keypair): Promise<string> {
  const accountId = feePayer.xdrPublicKey();
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
  // Unlike this, `getAccount` reports a node that is down as a missing account.
  const { entries } = await ask(() => node.getLedgerEntries(key), 'prepare');
  const data = entries[0]?.val;
  if (data?.type !== 'account') {
    const message = `The fee payer ${feePayer.publicKey()} has no account on this network`;
    throw new NilkeyError('fee_payer_unfunded', 'prepare', message);
  }
  return `${data.value.seqNum}`;
}

/** The only signer of a rule. */
function workflowOf(rule: rpc.Api.SimulateTransactionSuccessResponse) {
  const { signers } = scValToNative(rule.result?.retval ?? xdr.ScVal.scvVoid()) as {
    signers: [kind: string, verifier: string, identity: Uint8Array][];
  };
  const [signer, ...others] = signers;
  if (signer?.[0] !== 'External' || others.length > 0) {
    const message = 'Only a rule with exactly one signer, a workflow, can be used to release';
    throw new NilkeyError('rule_unsupported', 'prepare', message);
  }
  return { verifier: signer[1], identity: signer[2] };
}

/** The authorization to sign. The token must not approve anything besides the call. */
function onlyAuthorization(
  { result }: rpc.Api.SimulateTransactionSuccessResponse,
  account: string,
  call: ReleaseCall,
): xdr.SorobanAuthorizationEntry {
  const [entry, ...others] = result?.auth ?? [];
  const invocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(call.contract).toScAddress(),
        functionName: call.function,
        args: call.args,
      }),
    ),
    subInvocations: [],
  });
  const asked = entry && inspectAuthEntry(entry);
  const isExpected = asked?.address === account && asked.invocation.equals(invocation);
  if (!entry || !isExpected || others.length > 0) {
    const message = `${call.function} must need the release account's approval of this call, and nothing else`;
    throw new NilkeyError('unexpected_authorization', 'prepare', message);
  }
  return entry;
}

const orTokenUnavailable =
  (getToken: TokenSource): TokenSource =>
  async (audience) => {
    try {
      return await getToken(audience);
    } catch (cause) {
      const message = `GitHub gave no token: ${messageOf(cause)}`;
      throw new NilkeyError('token_unavailable', 'token', message, { cause });
    }
  };

/** Simulates a transaction. When it carries an authorization, the node checks that too. */
async function simulate(
  node: rpc.Server,
  transaction: Transaction,
  stage: ReleaseStage,
  attempt?: ReleaseAttempt,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const result = await ask(() => node.simulateTransaction(transaction), stage, attempt);
  if (rpc.Api.isSimulationError(result)) {
    const [message = ''] = result.error.split('\n');
    const contractError = contractErrorIn(result.events);
    throw new NilkeyError('refused_onchain', stage, message, { contractError, attempt });
  }
  return result;
}

/** Sends a transaction and waits until it is certain what became of it. */
async function submit(node: rpc.Server, transaction: Transaction, attempt: ReleaseAttempt) {
  const txHash = Buffer.from(transaction.hash()).toString('hex');
  const expiry = Number(transaction.timeBounds?.maxTime);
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

/** Repeats a request that fails, because the contract refuses a second attempt of the same run. */
async function ask<T>(
  request: () => Promise<T>,
  stage: ReleaseStage,
  attempt?: ReleaseAttempt,
): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await request();
    } catch (cause) {
      if (tries === MAX_TRIES) {
        const message = `The RPC node does not answer: ${messageOf(cause)}`;
        throw new NilkeyError('rpc_unavailable', stage, message, { attempt, cause });
      }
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const messageOf = (cause: unknown) => (cause as Error | undefined)?.message ?? String(cause);
