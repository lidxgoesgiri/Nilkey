import {
  hash,
  type Keypair,
  Networks,
  rpc,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';

export const passphrase = Networks.TESTNET;
export const node = new rpc.Server('https://soroban-testnet.stellar.org');
export const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
export const sha256 = (data: string | Uint8Array) => hash(Buffer.from(data as string));

/** Sends one operation and waits for its ledger. */
export async function send(operation: xdr.Operation, signer: Keypair) {
  const source = await node.getAccount(signer.publicKey());
  const draft = new TransactionBuilder(source, { fee: '100000', networkPassphrase: passphrase })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const transaction = await node.prepareTransaction(draft);
  transaction.sign(signer);
  const sent = await node.sendTransaction(transaction);
  if (sent.status !== 'PENDING') throw new Error(`${sent.status} ${sent.errorResult?.result.type}`);
  const result = await node.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status !== 'SUCCESS') throw new Error(`${sent.hash}: ${result.status}`);
  const data = transaction.toEnvelope().value.tx.ext;
  const resources = 'sorobanData' in data ? data.sorobanData.resources : undefined;
  return {
    hash: sent.hash,
    ledger: result.ledger,
    fee: result.resultXdr.feeCharged,
    instructions: resources?.instructions,
    returnValue: result.returnValue,
  };
}
