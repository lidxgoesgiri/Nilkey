import { Address, hash, type Keypair, SorobanDataBuilder, xdr } from '@stellar/stellar-sdk';

// What an RPC node answers, in the form in which it arrives over HTTP. Only tests use this.

export const RESOURCE_FEE = 5_000_000;
export const INSTRUCTIONS = 33_000_000;

const { scvSymbol, scvError, scvLedgerKeyContractInstance, scvVoid } = xdr.ScVal;

export const address = (id: string) => new Address(id).toScVal();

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

/** The answer to a question about one ledger entry. */
export const found = (key: xdr.LedgerKey, data: xdr.LedgerEntryData, liveUntil = 1_000_000) => ({
  latestLedger: 0,
  entries: [{ key: key.toXdr('base64'), xdr: data.toXdr('base64'), liveUntilLedgerSeq: liveUntil }],
});
export const nothing = () => ({ latestLedger: 0, entries: [] });

/** An account that has some XLM. */
export function account(owner: Keypair) {
  const accountId = owner.xdrPublicKey();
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
}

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

/** A transaction that is in a ledger. */
export function finished(status: 'SUCCESS' | 'FAILED', envelopeXdr: string | undefined) {
  const { txSuccess, txFailed } = xdr.TransactionResultResult;
  const result = new xdr.TransactionResult({
    feeCharged: 4_321_000n,
    result: status === 'SUCCESS' ? txSuccess([]) : txFailed([]),
    ext: xdr.TransactionResultExt.v0(),
  });
  const meta = new xdr.TransactionMetaV4({
    ext: xdr.ExtensionPoint.v0(),
    txChangesBefore: [],
    operations: [],
    txChangesAfter: [],
    sorobanMeta: null,
    events: [],
    diagnosticEvents: [],
  });
  return {
    ...{ status, ledger: 1234, latestLedger: 0, envelopeXdr },
    resultXdr: result.toXdr('base64'),
    resultMetaXdr: xdr.TransactionMeta.v4(meta).toXdr('base64'),
  };
}
