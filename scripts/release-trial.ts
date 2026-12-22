import { readFileSync, writeFileSync } from 'node:fs';
import { NilkeyError, type ReleaseCall, release } from '@nilkey/sdk';
import { Address, Contract, contract, Keypair, Operation, xdr } from '@stellar/stellar-sdk';
import { hex, node, passphrase, send, sha256 } from './testnet.ts';

const [wasmFile = '', account = '', app = '', output = ''] = process.argv.slice(2);
const wasm = readFileSync(wasmFile);
const wasmHash = sha256(wasm);
const evidence: Record<string, unknown> = {
  run_id: process.env.GITHUB_RUN_ID,
  commit: process.env.GITHUB_SHA,
  account,
  app,
  wasm_hash: hex(wasmHash),
};
const save = () =>
  writeFileSync(
    output,
    JSON.stringify(evidence, (_, value) => (typeof value === 'bigint' ? `${value}` : value), 2),
  );

async function getToken(audience: string) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: secret } = process.env;
  const answer = await fetch(`${url}&audience=${encodeURIComponent(audience)}`, {
    headers: { authorization: `Bearer ${secret}` },
  });
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return ((await answer.json()) as { value: string }).value;
}

const feePayer = Keypair.random();
await node.fundAddress(feePayer.publicKey());
const uploaded = await send(Operation.uploadContractWasm({ wasm }), feePayer);
console.log(`uploaded ${hex(wasmHash)}: ${uploaded.fee} stroops`);
evidence.upload_tx = uploaded.hash;

const ask = (call: ReleaseCall) =>
  release({ rpc: node, passphrase, account, ruleId: 1, call, feePayer, getToken });
const accountValue = new Address(account).toScVal();

try {
  const { token, identity, digest, ...receipt } = await ask({
    contract: app,
    function: 'upgrade',
    args: [xdr.ScVal.scvBytes(wasmHash), accountValue],
  });
  evidence.release = {
    ...receipt,
    digest: hex(digest),
    identity: hex(identity),
    token: token.split('.'),
  };
  console.log(
    `released in ${receipt.txHash}: ${receipt.instructions} instructions, ${receipt.fee} stroops`,
  );
  const { createdAt } = (await node.getTransaction(receipt.txHash)) as { createdAt: number };
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString());
  console.log(
    `token issued ${claims.iat}, ledger closed ${createdAt}: ${createdAt - claims.iat} s`,
  );
  evidence.ledger_time = createdAt;
} catch (error) {
  if (error instanceof NilkeyError) {
    const { code, stage, message, contractError, txHash, attempt } = error;
    evidence.failure = {
      code,
      stage,
      message,
      contractError,
      txHash,
      token: attempt?.token.split('.'),
    };
  }
  save();
  throw error;
}
save();

const { entries } = await node.getLedgerEntries(new Contract(app).getFootprint());
const data = entries[0]?.val;
const instance = data?.type === 'contractData' ? data.value.val : undefined;
const executable = instance?.type === 'scvContractInstance' ? instance.value.executable : undefined;
const installed =
  executable?.type === 'contractExecutableWasm' ? hex(executable.value.toBytes()) : undefined;
if (installed !== hex(wasmHash)) throw new Error(`The app runs ${installed}`);

const client = await contract.Client.from({
  contractId: app,
  networkPassphrase: passphrase,
  rpcUrl: 'https://soroban-testnet.stellar.org',
});
const { result } = await (
  client as unknown as { release(): Promise<{ result: unknown }> }
).release();
console.log('the app says', result);
evidence.app_release = result;

// The same workflow may not do anything else.
try {
  await ask({
    contract: app,
    function: 'set_admin',
    args: [new Address(feePayer.publicKey()).toScVal()],
  });
  throw new Error('set_admin was allowed');
} catch (error) {
  if (!(error instanceof NilkeyError)) throw error;
  const { code, stage, contractError, message } = error;
  console.log(`set_admin: ${code} at ${stage}, contract error ${contractError}, ${message}`);
  evidence.set_admin = { code, stage, contractError, message };
}
save();
