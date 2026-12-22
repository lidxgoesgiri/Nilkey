/**
 * Deploys the contracts to testnet and writes their addresses to contracts/deployments/testnet.json.
 *
 *   npm run deploy -- <folder with the wasm files> <commit that they were built from>
 *
 * After a failure, run it again: it skips what is in the file. If a contract exists by then that is
 * not in the file, delete the file and DEPLOYER_KEY to start over with other addresses. The keys
 * that this makes are only in the local .env file.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  assemble,
  contractAddress,
  fetchIssuerKeys,
  payWith,
  submit,
  testnetFeePayer,
  uploadWasm,
} from '@nilkey/sdk';
import {
  Address,
  contract,
  hash,
  Keypair,
  Operation,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';
import recording from '../testdata/tokens/github.json' with { type: 'json' };
import {
  allowedCalls,
  DEPLOYMENT,
  hex,
  identityOf,
  LEDGERS_PER_DAY,
  node,
  passphrase,
  type Workflow,
} from './testnet.ts';

const [folder = '', commit = ''] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Usage: npm run deploy -- <folder> <commit>');
// Everyone has to be able to build this commit again. This fails when it is not on GitHub.
execFileSync('git', ['merge-base', '--is-ancestor', commit, 'origin/main']);

/** Seconds that proposed signing keys wait. */
const ACTIVATION_DELAY = 600;
/** `npm run verify:deployment` shows how much of this is left. */
const LIFETIME_DAYS = 45;

type Keys = [Keypair, ...Keypair[]];
async function keysFor(name: string, make: () => Promise<Keys>): Promise<Keys> {
  const saved = process.env[name];
  if (saved) return saved.split(',').map((secret) => Keypair.fromSecret(secret)) as Keys;
  const keys = await make();
  // It starts a line of its own, because the file may not end with one.
  appendFileSync('.env', `\n${name}=${keys.map((key) => key.secret()).join(',')}\n`);
  return keys;
}
/** Pays for everything. The contracts give it no rights. */
const [deployer] = await keysFor('DEPLOYER_KEY', async () => [await testnetFeePayer(node)]);
const [owner, ...others] = await keysFor('OWNER_KEYS', async () => [
  Keypair.random(),
  Keypair.random(),
  Keypair.random(),
]);

const saltOf = (name: string) => hash(`${commit} ${name}`);
const idOf = (name: string) => contractAddress(passphrase, deployer.publicKey(), saltOf(name));

const workflow = (environment: string, file: string): Workflow => ({
  repository: 'lidxgoesgiri/Nilkey',
  repository_id: '1506644451',
  repository_owner_id: '232769137',
  environment,
  file,
  ref: 'refs/heads/main',
});
const upgradeRule = (app: string, source: Workflow) => ({
  id: 1,
  target: idOf(app),
  identity: identityOf(source),
  workflow: source,
});
const rotationWorkflow = workflow('key-rotation', 'rotate-keys.yml');
const plan = {
  network: 'testnet',
  source_commit: commit,
  owner: owner.publicKey(),
  owner_keys: [owner, ...others].map((key) => key.publicKey()),
  contracts: {} as Record<string, Deployed>,
  rules: {
    demo_account: upgradeRule('demo_app', workflow('testnet-release', 'demo-release.yml')),
    arena_account: upgradeRule('arena_app', workflow('testnet-e2e', 'e2e.yml')),
  },
  rotation: {
    workflow: rotationWorkflow,
    commit,
    identity: identityOf(rotationWorkflow, commit),
    activation_delay: ACTIVATION_DELAY,
  },
};
interface Deployed {
  id: string;
  /** The name of the file that a build gives. */
  wasm: string;
  wasm_hash: string;
  tx_hash: string;
  ledger: number;
}
const deployment: typeof plan = existsSync(DEPLOYMENT)
  ? JSON.parse(readFileSync(DEPLOYMENT, 'utf8'))
  : plan;
if (deployment.source_commit !== commit) {
  throw new Error(`${DEPLOYMENT} is about commit ${deployment.source_commit}. Delete it first`);
}
const { contracts, rules, rotation } = deployment;

/** For operations that are not calls of contracts. */
async function transactionWith(...operations: xdr.Operation[]) {
  const source = await node.getAccount(deployer.publicKey());
  const options = { fee: '100000', networkPassphrase: passphrase };
  const builder = new TransactionBuilder(source, options).setTimeout(120);
  for (const operation of operations) builder.addOperation(operation);
  return builder;
}

async function createOwner() {
  const source = owner.publicKey();
  const account = await node.getAccountEntry(source).catch(() => undefined);
  if (`${account?.thresholds.toBytes()}` === '1,2,2,2') return;
  const signers = others.map((key) => ({ ed25519PublicKey: key.publicKey(), weight: 1 }));
  const builder = await transactionWith(
    Operation.createAccount({ destination: source, startingBalance: '10' }),
    ...signers.map((signer) => Operation.setOptions({ source, signer })),
    Operation.setOptions({ source, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }),
  );
  const transaction = builder.build();
  transaction.sign(deployer, owner);
  await submit(node, transaction);
  console.log(`owner ${source} needs two of three keys`);
}

async function deploy(name: string, wasmName: string, args?: object) {
  if (contracts[name]) return;
  const wasm = readFileSync(join(folder, `${wasmName}.wasm`));
  await uploadWasm({ rpc: node, passphrase, wasm, feePayer: deployer });
  const spec = contract.Spec.fromWasm(wasm);
  const network = await payWith(node, passphrase, deployer);
  const { txHash, ledger } = await network.send(
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash: hash(wasm),
      salt: saltOf(name),
      constructorArgs: args ? spec.funcArgsToScVals('__constructor', args) : [],
    }),
  );
  const about = { id: idOf(name), wasm: wasmName, wasm_hash: hex(hash(wasm)) };
  contracts[name] = { ...about, tx_hash: txHash, ledger };
  mkdirSync(dirname(DEPLOYMENT), { recursive: true });
  writeFileSync(DEPLOYMENT, `${JSON.stringify(deployment, null, 2)}\n`);
  console.log(`${name} ${idOf(name)}`);
}

/** Pays the rent of everything that a deployment created, so that releases do not have to. */
async function keepAlive(name: string, { tx_hash }: Deployed) {
  const found = await node.getTransaction(tx_hash);
  if (found.status !== 'SUCCESS') throw new Error(`The node no longer has ${tx_hash}`);
  const envelope = found.envelopeXdr;
  const { ext } = (envelope.type === 'envelopeTypeTxFeeBump' ? envelope.value.tx.innerTx : envelope)
    .value.tx;
  if (!('sorobanData' in ext)) throw new Error(`${tx_hash} deployed nothing`);
  const { readOnly, readWrite } = ext.sorobanData.resources.footprint;
  const footprint = new SorobanDataBuilder().setReadOnly([...readOnly, ...readWrite]).build();
  const builder = await transactionWith(
    Operation.extendFootprintTtl({ extendTo: LIFETIME_DAYS * LEDGERS_PER_DAY }),
  );
  const unchecked = builder.setSorobanData(footprint).build();
  const checked = await node.simulateTransaction(unchecked);
  if (rpc.Api.isSimulationError(checked)) throw new Error(checked.error);
  await submit(node, assemble(unchecked, checked, deployer));
  console.log(`${name} stays for ${LIFETIME_DAYS} days`);
}

const keys = (await fetchIssuerKeys()).map(({ keyId, kidHash, modulus }) => ({
  keyId,
  kid_hash: kidHash,
  modulus,
}));
// Without one key there is something to rotate. GitHub must not sign the rotation with that key.
const [header = ''] = recording.token;
const { kid } = JSON.parse(Buffer.from(header, 'base64url').toString());
const missing = keys.find(({ keyId }) => keyId !== kid);
const someKeys = keys.filter((key) => key !== missing);

const rotatesWith = Buffer.from(rotation.identity, 'hex');
const delay = BigInt(rotation.activation_delay);
const accountArgs = (account: keyof typeof rules) => ({
  owner: deployment.owner,
  verifier: idOf('verifier'),
  policy: idOf('policy'),
  rules: [
    {
      name: 'upgrade',
      target: rules[account].target,
      identity: Buffer.from(rules[account].identity, 'hex'),
      calls: allowedCalls(idOf(account)),
    },
  ],
});

await createOwner();
await deploy('verifier', 'oidc_verifier', {
  keys,
  rotation: rotatesWith,
  activation_delay: delay,
});
await deploy('lab_verifier', 'oidc_verifier', {
  keys,
  rotation: undefined,
  activation_delay: 0n,
});
await deploy('rotation_verifier', 'oidc_verifier', {
  keys: someKeys,
  rotation: rotatesWith,
  activation_delay: delay,
});
await deploy('policy', 'release_policy');
await deploy('demo_account', 'release_account', accountArgs('demo_account'));
await deploy('arena_account', 'release_account', accountArgs('arena_account'));
await deploy('demo_app', 'demo_app', { admin: idOf('demo_account') });
await deploy('arena_app', 'demo_app', { admin: idOf('arena_account') });
for (const [name, deployed] of Object.entries(contracts)) await keepAlive(name, deployed);
