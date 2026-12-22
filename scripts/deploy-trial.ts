import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeIdentity } from '@nilkey/sdk';
import { Address, contract, Keypair, Operation, StrKey, xdr } from '@stellar/stellar-sdk';
import { hex, node, passphrase, send, sha256 } from './testnet.ts';

const [directory = '', output = ''] = process.argv.slice(2);
const names = ['oidc_verifier', 'release_policy', 'release_account', 'demo_app'] as const;
const wasm = Object.fromEntries(
  names.map((name) => [name, readFileSync(join(directory, `${name}.wasm`))]),
) as Record<(typeof names)[number], Buffer>;

const jwks = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks');
const { keys } = (await jwks.json()) as { keys: { kty: string; kid: string; n: string }[] };
const issuerKeys = keys
  .filter(({ kty, n }) => kty === 'RSA' && Buffer.from(n, 'base64url').length === 256)
  .map(({ kid, n }) => ({ kid_hash: sha256(kid), modulus: Buffer.from(n, 'base64url') }))
  .sort((a, b) => Buffer.compare(a.kid_hash, b.kid_hash));
console.log(`${issuerKeys.length} GitHub keys`);

// One account per upload, so that they can go into the same ledger.
const owner = Keypair.random();
const uploaders = names.map(() => Keypair.random());
await Promise.all([owner, ...uploaders].map((key) => node.fundAddress(key.publicKey())));
await Promise.all(
  names.map(async (name, i) => {
    const { fee, instructions } = await send(
      Operation.uploadContractWasm({ wasm: wasm[name] }),
      uploaders[i] as Keypair,
    );
    console.log(
      `uploaded ${name}: ${wasm[name].length} bytes, ${instructions} instructions, ${fee} stroops`,
    );
  }),
);

const deployer = new Address(owner.publicKey());
const salts = Object.fromEntries(
  names.map((name) => [name, sha256(`${name} ${owner.publicKey()}`)]),
);
const idOf = (name: (typeof names)[number]) => {
  const fromAddress = new xdr.ContractIdPreimageFromAddress({
    address: deployer.toScAddress(),
    salt: salts[name] as Uint8Array,
  });
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: sha256(passphrase),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(fromAddress),
    }),
  );
  return StrKey.encodeContract(sha256(preimage.toXdr()));
};
async function deploy(name: (typeof names)[number], args?: object) {
  const spec = contract.Spec.fromWasm(wasm[name]);
  const constructorArgs = args ? spec.funcArgsToScVals('__constructor', args) : [];
  const operation = Operation.createCustomContract({
    address: deployer,
    wasmHash: sha256(wasm[name]),
    salt: salts[name] as Uint8Array,
    constructorArgs,
  });
  const { hash, ledger, fee, instructions, returnValue } = await send(operation, owner);
  const id = returnValue && Address.fromScVal(returnValue).toString();
  if (id !== idOf(name)) throw new Error(`${name} is at ${id}, not at ${idOf(name)}`);
  console.log(`deployed ${name}: ${id}, ${instructions} instructions, ${fee} stroops`);
  return { id, wasm_hash: hex(sha256(wasm[name])), tx_hash: hash, ledger };
}

const repository = 'lidxgoesgiri/Nilkey';
const identity = encodeIdentity({
  repositoryId: 1506644451n,
  repositoryOwnerId: 232769137n,
  environment: 'testnet-release',
  workflowPath: `${repository}/.github/workflows/release-trial.yml`,
  ref: 'refs/heads/chore/release-trial',
  workflowCommit: null,
});
const account = idOf('release_account');
const operator = sha256(new Address(account).toScVal().toXdr());

const verifier = await deploy('oidc_verifier', { keys: issuerKeys });
const policy = await deploy('release_policy');
const releaseAccount = await deploy('release_account', {
  owner: owner.publicKey(),
  verifier: verifier.id,
  policy: policy.id,
  rules: [
    {
      name: 'upgrade',
      target: idOf('demo_app'),
      identity: Buffer.from(identity),
      calls: [{ function: 'upgrade', pinned: new Map([[1, operator]]) }],
    },
  ],
});
const app = await deploy('demo_app', { admin: account });
writeFileSync(
  output,
  `${JSON.stringify({ owner: owner.publicKey(), verifier, policy, account: releaseAccount, app }, null, 2)}\n`,
);
