import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash, Keypair, Networks, rpc, StrKey } from '@stellar/stellar-sdk';

const NETWORKS = {
  testnet: { passphrase: Networks.TESTNET, rpcUrl: 'https://soroban-testnet.stellar.org' },
  /** Nobody runs a public node for mainnet that this could count on. */
  mainnet: { passphrase: Networks.PUBLIC, rpcUrl: '' },
};
const CALLS = ['upgrade', 'upgrade-hash-only'] as const;

export interface Inputs {
  network: keyof typeof NETWORKS;
  passphrase: string;
  node: rpc.Server;
  account: string;
  ruleId: number;
  contract: string;
  call: (typeof CALLS)[number];
  wasm: Uint8Array;
  wasmHash: Uint8Array;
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
    contract: input('contract', 'the address of a contract (C…)', contractId),
    call: input('call', CALLS.join(' or '), (text) => CALLS.find((call) => call === text) ?? false),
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
