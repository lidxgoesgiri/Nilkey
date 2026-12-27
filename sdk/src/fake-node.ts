import { Keypair, rpc, type Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, vi } from 'vitest';
import { account, finished, nothing, refused, simulated } from './node-answers.ts';

export * from './node-answers.ts';

// A node for tests. It answers over HTTP, so the Stellar SDK takes part in every test.

export const NOW = 1_798_000_000;
export const feePayer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));

const { scvSymbol, scvVec, scvMap, scvVoid } = xdr.ScVal;

/** What `get_context_rule` returns, as far as the SDK reads it. */
export const rule = (...signers: xdr.ScVal[]) =>
  scvMap([new xdr.ScMapEntry({ key: scvSymbol('signers'), val: scvVec(signers) })]);

export const seconds = () => Math.floor(Date.now() / 1000);
export const ledgerTime = () => ({ latestLedger: 0, latestLedgerCloseTime: `${seconds()}` });
export const missing = () => ({ status: 'NOT_FOUND', ...ledgerTime() });
export const included = (status: 'SUCCESS' | 'FAILED') => ({
  ...finished(status, sentTransactions()[0]?.toXdr()),
  ...ledgerTime(),
});

const healthy = {
  account: (): unknown => account(feePayer),
  code: (): unknown => nothing(),
  instance: (): unknown => nothing(),
  upload: (): unknown => simulated(scvVoid()),
  rule: (): unknown => simulated(scvVoid()),
  /** An account of OpenZeppelin has no such function. */
  capabilities: (): unknown => refused(),
  /** The Registry has nothing under this name. */
  published: (): unknown => refused(xdr.ScError.sceContract(1)),
  newest: (): unknown => refused(xdr.ScError.sceContract(1)),
  record: (): unknown => simulated(scvVoid()),
  enforce: (): unknown => simulated(scvVoid()),
  send: (): unknown => ({ status: 'PENDING', ...ledgerTime() }),
  find: (): unknown => included('SUCCESS'),
};
export type FakeNode = typeof healthy;

let requests: { method: keyof FakeNode; transaction?: Transaction }[] = [];
export const count = (method: keyof FakeNode) =>
  requests.filter((request) => request.method === method).length;
export const sentTransactions = () =>
  requests.flatMap((r) => (r.method === 'send' && r.transaction ? [r.transaction] : []));

/** Which of the answers above a request gets. */
function describe(method: string, key?: xdr.LedgerKey, transaction?: Transaction): keyof FakeNode {
  if (key?.type === 'contractCode') return 'code';
  if (key?.type === 'contractData') return 'instance';
  if (method === 'getLedgerEntries') return 'account';
  if (method === 'sendTransaction') return 'send';
  if (method === 'getTransaction') return 'find';
  const [operation] = transaction?.operations ?? [];
  if (operation?.type !== 'invokeHostFunction') throw new Error(`unexpected ${method}`);
  if (operation.func.type === 'hostFunctionTypeUploadContractWasm') return 'upload';
  const invocation = operation.func.value as xdr.InvokeContractArgs;
  if (`${invocation.functionName}` === 'get_context_rule') return 'rule';
  if (`${invocation.functionName}` === 'capabilities') return 'capabilities';
  if (`${invocation.functionName}` === 'fetch_hash') return 'published';
  if (`${invocation.functionName}` === 'xcc_hash_and_version') return 'newest';
  return operation.auth?.length ? 'enforce' : 'record';
}

export const NODE_URL = 'https://node.test';

/** Lets `action` talk to a node that gives these answers until it ends, however long it waits. */
export async function against<T>(
  answers: Partial<FakeNode>,
  passphrase: string,
  action: (node: rpc.Server) => Promise<T>,
  elsewhere?: (url: URL, init?: RequestInit) => Response,
) {
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (elsewhere && url.origin !== NODE_URL) return elsewhere(url, init);
    const { method, params } = JSON.parse(`${init?.body}`);
    const key = params.keys && xdr.LedgerKey.fromXdr(params.keys[0], 'base64');
    const transaction =
      params.transaction &&
      (TransactionBuilder.fromXdr(params.transaction, passphrase) as Transaction);
    const request = { method: describe(method, key, transaction), transaction };
    requests.push(request);
    return Response.json({ result: { ...healthy, ...answers }[request.method]() });
  });
  vi.stubGlobal('fetch', fetch);
  const outcome = action(new rpc.Server(NODE_URL)).then(
    (receipt) => ({ receipt, error: undefined }),
    (error) => ({ receipt: undefined, error }),
  );
  await vi.runAllTimersAsync();
  return outcome;
}

beforeEach(() => {
  requests = [];
  vi.useFakeTimers({ now: NOW * 1000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Every answer, for tests that change all of them. */
export const allAnswers = (answers: Partial<FakeNode>): FakeNode => ({ ...healthy, ...answers });
