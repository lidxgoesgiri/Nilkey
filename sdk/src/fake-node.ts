import {
  Address,
  hash,
  Keypair,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, beforeEach, vi } from 'vitest';

// A node for tests. It answers over HTTP, so the Stellar SDK takes part in every test.

export const NOW = 1_798_000_000;
export const RESOURCE_FEE = 5_000_000;
export const INSTRUCTIONS = 33_000_000;
export const feePayer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));

const { scvSymbol, scvVec, scvError, scvLedgerKeyContractInstance, scvMap, scvVoid } = xdr.ScVal;

export const address = (id: string) => new Address(id).toScVal();

/** What `get_context_rule` returns, as far as the SDK reads it. */
export const rule = (...signers: xdr.ScVal[]) =>
  scvMap([new xdr.ScMapEntry({ key: scvSymbol('signers'), val: scvVec(signers) })]);

export const simulated = (
  retval: xdr.ScVal,
  auth: xdr.SorobanAuthorizationEntry[] = [],
  resourceFee = RESOURCE_FEE,
) => ({
  latestLedger: 0,
  transactionData: new SorobanDataBuilder()
    .setResources(INSTRUCTIONS, 0, 0)
    .setResourceFee(resourceFee)
    .build()
    .toXdr('base64'),
  minResourceFee: `${resourceFee}`,
  results: [{ auth: auth.map((entry) => entry.toXdr('base64')), xdr: retval.toXdr('base64') }],
});

export const refused = (...errors: xdr.ScError[]) => ({
  latestLedger: 0,
  error: 'HostError: Error(Auth, InvalidAction)\n\nEvent log (newest first):\n   0: ...',
  events: errors.map((error) => diagnostic(error)),
});

/** What the host notes about an error. */
export function diagnostic(error: xdr.ScError, data: xdr.ScVal = scvVoid()) {
  const topics = [scvSymbol('error'), scvError(error)];
  const event = new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: null,
    type: xdr.ContractEventType.diagnostic,
    body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
  });
  return new xdr.DiagnosticEvent({ inSuccessfulContractCall: false, event }).toXdr('base64');
}

export const seconds = () => Math.floor(Date.now() / 1000);
export const ledgerTime = () => ({ latestLedger: 0, latestLedgerCloseTime: `${seconds()}` });
export const missing = () => ({ status: 'NOT_FOUND', ...ledgerTime() });
export const included = (status: 'SUCCESS' | 'FAILED') => {
  const result =
    status === 'SUCCESS'
      ? xdr.TransactionResultResult.txSuccess([])
      : xdr.TransactionResultResult.txFailed([]);
  return {
    status,
    ledger: 1234,
    ...ledgerTime(),
    envelopeXdr: sentTransactions()[0]?.toXdr(),
    resultXdr: new xdr.TransactionResult({
      feeCharged: 4_321_000n,
      result,
      ext: xdr.TransactionResultExt.v0(),
    }).toXdr('base64'),
    resultMetaXdr: xdr.TransactionMeta.v4(
      new xdr.TransactionMetaV4({
        ext: xdr.ExtensionPoint.v0(),
        txChangesBefore: [],
        operations: [],
        txChangesAfter: [],
        sorobanMeta: null,
        events: [],
        diagnosticEvents: [],
      }),
    ).toXdr('base64'),
  };
};

/** The answer to a question about one ledger entry. */
export const found = (key: xdr.LedgerKey, data: xdr.LedgerEntryData, liveUntil = 1_000_000) => ({
  latestLedger: 0,
  entries: [{ key: key.toXdr('base64'), xdr: data.toXdr('base64'), liveUntilLedgerSeq: liveUntil }],
});
export const nothing = () => ({ latestLedger: 0, entries: [] });

/** The instance of a contract that runs this wasm. */
export function instance(contract: string, wasmHash: Uint8Array) {
  const id = { contract: new Address(contract).toScAddress(), key: scvLedgerKeyContractInstance() };
  const durability = xdr.ContractDataDurability.persistent;
  const val = xdr.ScVal.scvContractInstance(
    new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableWasm(wasmHash),
      storage: null,
    }),
  );
  return found(
    xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ ...id, durability })),
    xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.v0(), ...id, durability, val }),
    ),
  );
}

/** The entry that holds the code of contracts. */
export const code = (wasm: Uint8Array, liveUntil?: number) =>
  found(
    xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: hash(wasm) })),
    xdr.LedgerEntryData.contractCode(
      new xdr.ContractCodeEntry({
        ext: xdr.ContractCodeEntryExt.v0(),
        hash: hash(wasm),
        code: wasm,
      }),
    ),
    liveUntil,
  );

const healthy = {
  account: (): unknown => {
    const accountId = feePayer.xdrPublicKey();
    const entry = new xdr.AccountEntry({
      accountId,
      balance: 10_000_000_000n,
      seqNum: 41n,
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: '',
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
    });
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
    return found(key, xdr.LedgerEntryData.account(entry));
  },
  code: (): unknown => nothing(),
  instance: (): unknown => nothing(),
  upload: (): unknown => simulated(scvVoid()),
  rule: (): unknown => simulated(scvVoid()),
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
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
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
