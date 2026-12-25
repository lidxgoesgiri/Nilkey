import { Address, type Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { onTestFinished, vi } from 'vitest';
import { refused, simulated } from '../../../sdk/src/node-answers.ts';
import { PASSPHRASE } from '../platform/chain.ts';

// The outside world for tests. The server reaches it over HTTP, as in production.

export const NODE_URL = 'https://node.test';

type Answer = (body: never, url: URL, init: RequestInit) => unknown;

/** Answers requests by host, until the test ends. No other host can be reached. */
export function stubNetwork(hosts: Record<string, Answer>) {
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    // Like the real one, this refuses headers that are not valid.
    new Headers(init.headers);
    const answer = hosts[url.host];
    if (!answer) throw new Error(`The test does not expect a request to ${url}`);
    const body = init.body ? JSON.parse(`${init.body}`) : undefined;
    const answered = await answer(body as never, url, init);
    return answered instanceof Response ? answered : Response.json(answered);
  });
  onTestFinished(() => void vi.unstubAllGlobals());
}

/** This host leaves the next request without an answer, until the server gives up on it. */
export function ignoreNextRequest(host = 'node.test') {
  const { fetch } = globalThis;
  let isNext = true;
  globalThis.fetch = (input, init = {}) => {
    const { signal } = init;
    if (!isNext || new URL(`${input}`).host !== host) return fetch(input, init);
    isNext = false;
    return new Promise((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason)),
    );
  };
}

interface RpcRequest {
  method: string;
  params: never;
}

/** A node that knows these methods. It passes on an `Error` that they return. */
export const node =
  (methods: Record<string, (params: never) => unknown>): Answer =>
  ({ method, params }: RpcRequest) => {
    const answer = methods[method];
    if (!answer) throw new Error(`The test does not expect ${method}`);
    const result = answer(params);
    if (!(result instanceof Error)) return { jsonrpc: '2.0', id: 1, result };
    return { jsonrpc: '2.0', id: 1, error: { code: -32600, message: result.message } };
  };

/** What contracts answer, by `<address>.<function>`. A number is the code of a refusal. */
export function contracts(
  answers: Record<string, (...args: xdr.ScVal[]) => xdr.ScVal | number>,
  latestLedger = 6_400_000,
) {
  return ({ transaction = '' }: Record<string, string>) => {
    const { operations } = TransactionBuilder.fromXdr(transaction, PASSPHRASE) as Transaction;
    const [operation] = operations;
    if (operation?.type !== 'invokeHostFunction') throw new Error('The test expects a call');
    const { contractAddress, functionName, args } = operation.func.value as xdr.InvokeContractArgs;
    const name = `${Address.fromScAddress(contractAddress)}.${functionName}`;
    const answer = answers[name]?.(...args);
    if (answer === undefined) throw new Error(`The test does not expect ${name}`);
    const result =
      typeof answer === 'number' ? refused(xdr.ScError.sceContract(answer)) : simulated(answer);
    return { ...result, latestLedger };
  };
}
