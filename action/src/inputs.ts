import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registryContract } from '@nilkey/sdk';
import { hash, Keypair, Networks, rpc, StrKey, xdr } from '@stellar/stellar-sdk';

const NETWORKS = {
  testnet: { passphrase: Networks.TESTNET, rpcUrl: 'https://soroban-testnet.stellar.org' },
  /** Nobody runs a public node for mainnet that this could count on. */
  mainnet: { passphrase: Networks.PUBLIC, rpcUrl: '' },
};
const CALLS = ['upgrade', 'upgrade-hash-only', 'registry-publish', 'registry-deploy'] as const;

export interface Inputs {
  network: keyof typeof NETWORKS;
  passphrase: string;
  node: rpc.Server;
  account: string;
  ruleId: number;
  contract: string;
  call: (typeof CALLS)[number];
  /** What the wasm is in the Stellar Registry, which itself tells the version of a deployment. */
  publication: { name: string; version?: string | undefined } | undefined;
  /** Where the Registry will deploy the contract. */
  newContract: string | undefined;
  wasm: Uint8Array;
  wasmHash: Uint8Array;
  /** Of a person, when the rule names one besides the workflow. */
  approval: xdr.SorobanAuthorizationEntry | undefined;
  /** Missing on testnet, where friendbot can make one. */
  feePayer: Keypair | undefined;
}

/** An error that the SDK does not know. */
export class ActionError extends Error {
  readonly code: 'invalid_input' | 'state_mismatch';
  constructor(code: ActionError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/** Reads and checks what the workflow passes with `with:`. */
export function readInputs(env: NodeJS.ProcessEnv): Inputs {
  /** An input is unusable when `parse` throws or finds nothing. */
  function input<T>(name: string, expected: string, parse: (text: string) => T | false): T {
    let value: T | false = false;
    try {
      value = parse(env[`INPUT_${name.toUpperCase()}`]?.trim() ?? '');
    } catch {
      // The reason stays out of the message, because it may repeat a secret.
    }
    if (value === false) {
      throw new ActionError('invalid_input', `The input \`${name}\` must be ${expected}`);
    }
    return value;
  }
  const contractId = (text: string) => StrKey.isValidContract(text) && text;
  const anyText = (text: string) => text !== '' && text;

  const network = input('network', 'testnet or mainnet', (text) =>
    text === 'testnet' || text === 'mainnet' ? text : false,
  );
  const { passphrase, rpcUrl } = NETWORKS[network];
  const wasm = input('wasm', 'the path of a file', (path) =>
    readFileSync(resolve(env.GITHUB_WORKSPACE ?? '', path)),
  );
  const wasmHash = hash(wasm);
  const found = Buffer.from(wasmHash).toString('hex');
  input(
    'wasm-sha256',
    `the SHA-256 that the build job computed. That of the file is ${found}`,
    (text) => text.toLowerCase() === found,
  );
  const call = input(
    'call',
    CALLS.join(' or '),
    (text) => CALLS.find((call) => call === text) ?? false,
  );
  const contract = input('contract', 'the address of a contract (C…)', contractId);
  const publication = call.startsWith('registry-')
    ? {
        name: input('registry-name', 'the name of the wasm in the Registry', anyText),
        version:
          call === 'registry-publish'
            ? input('registry-version', 'the new version, such as 1.2.0', anyText)
            : undefined,
      }
    : undefined;
  return {
    network,
    passphrase,
    wasm,
    wasmHash,
    account: input('account', 'the address of a release account (C…)', contractId),
    ruleId: input(
      'rule-id',
      'the number of a release rule, such as 1',
      (text) => /^[1-9]\d{0,8}$/.test(text) && Number(text),
    ),
    contract,
    call,
    publication,
    newContract:
      publication && call === 'registry-deploy'
        ? registryContract(passphrase, contract, publication.name)
        : undefined,
    approval: input('approval', 'what `npm run approve` printed', (text) =>
      text ? xdr.SorobanAuthorizationEntry.fromXdr(text, 'base64') : undefined,
    ),
    node: input(
      'rpc-url',
      'the https address of a node',
      (url) => new rpc.Server(url || rpcUrl, { timeout: 10_000 }),
    ),
    feePayer: input('fee-secret', 'the secret key of an account (S…)', (secret) =>
      secret || network === 'mainnet' ? Keypair.fromSecret(secret) : undefined,
    ),
  };
}
