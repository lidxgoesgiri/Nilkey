/**
 * Keeps the signing keys of our verifiers equal to the ones that GitHub publishes.
 * `.github/workflows/key-watch.yml` runs this.
 *
 *   compare    activates keys whose wait is over, and reports which verifiers need a proposal
 *   submit     sends the proposals that rotate-keys.yml made
 *
 * Nothing here is trusted. A verifier takes only keys that the rotation workflow vouches for.
 */
import { appendFileSync } from 'node:fs';
import { fetchIssuerKeys, payWith, testnetFeePayer } from '@nilkey/sdk';
import { nativeToScVal, Operation, xdr } from '@stellar/stellar-sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { hex, type KeySet, keyStep, node, passphrase, read } from './testnet.ts';

const WATCHED = ['verifier', 'rotation_verifier'] as const;
type Watched = (typeof WATCHED)[number];

async function call(name: Watched, method: string, args: xdr.ScVal[] = []) {
  const network = await payWith(node, passphrase, await testnetFeePayer(node));
  const contract = deployment.contracts[name].id;
  const operation = Operation.invokeContractFunction({ contract, function: method, args });
  const { txHash } = await network.send(operation);
  console.log(`${name}: ${method} https://stellar.expert/explorer/testnet/tx/${txHash}`);
}

async function compare() {
  const published = (await fetchIssuerKeys()).map(({ kidHash, modulus }) => ({
    kid_hash: hex(kidHash),
    modulus: hex(modulus),
  }));
  for (const name of WATCHED) {
    const { id } = deployment.contracts[name];
    const set = (await read(id, 'key_set')) as KeySet;
    const step = keyStep(set, published, Date.now() / 1000);
    console.log(`${name}: ${step}`);
    if (step === 'activate') await call(name, 'activate_key_set');
    if (step !== 'propose') continue;
    const proposal = JSON.stringify({ id, generation: `${set.generation}` });
    appendFileSync(`${process.env.GITHUB_OUTPUT}`, `${name}=${proposal}\n`);
  }
}

/** The results of the other jobs, as GitHub describes them. */
type Needs = Record<string, { outputs: { keys?: string; token?: string } }>;

async function submit() {
  const needs: Needs = JSON.parse(`${process.env.NEEDS}`);
  for (const name of WATCHED) {
    const { keys, token } = needs[`attest_${name}`]?.outputs ?? {};
    if (!keys || !token) continue;
    const proposed: KeySet['keys'] = JSON.parse(keys);
    const list = proposed.map(({ kid_hash, modulus }) => {
      const key = { kid_hash: Buffer.from(kid_hash, 'hex'), modulus: Buffer.from(modulus, 'hex') };
      return nativeToScVal(key, { type: { kid_hash: ['symbol'], modulus: ['symbol'] } });
    });
    const proof = xdr.ScVal.scvBytes(Buffer.from(token, 'hex'));
    await call(name, 'propose_key_set', [xdr.ScVal.scvVec(list), proof]);
  }
}

const steps: Record<string, () => Promise<void>> = { compare, submit };
const step = steps[process.argv[2] ?? ''];
if (!step) throw new Error('Usage: key-watch compare | submit');
await step();
