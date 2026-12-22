import { checkToken, explainError } from '@nilkey/sdk';
import type { rpc } from '@stellar/stellar-sdk';
import { deployment, hex, PASSPHRASE } from '../platform/chain.ts';
import type { Scenario } from './scenarios.ts';

const UNKNOWN_KEY = 4006;

/** Shows the token of a scenario to the contract on testnet, and reports what it said. */
export async function runScenario(node: rpc.Server, { id, code, attempt }: Scenario) {
  const { hash, identity, token } = attempt();
  const ask = (verifier: string) =>
    checkToken({ rpc: node, passphrase: PASSPHRASE, verifier, hash, identity, token });

  let verifier = deployment.contracts.verifier.id;
  let verdict = await ask(verifier);
  if (!verdict.accepted && verdict.code === UNKNOWN_KEY && code !== UNKNOWN_KEY) {
    // GitHub no longer uses the key of our recordings, and the contract has followed.
    verifier = deployment.contracts.lab_verifier.id;
    verdict = await ask(verifier);
  }

  const found = verdict.accepted ? undefined : verdict.code;
  const [header = '', claims = '', signature = ''] = token.split('.');
  return {
    attack_id: id,
    outcome: verdict.accepted ? ('accepted' as const) : ('rejected' as const),
    error: found === undefined ? null : { code: found, ...describe(found) },
    matches_expected: found === code,
    verifier,
    ledger: verdict.ledger,
    ran_at: new Date().toISOString(),
    input: {
      hash: hex(hash),
      identity: hex(identity),
      token: { header: decode(header), claims: decode(claims), signature },
    },
  };
}

export function describe(code: number) {
  const explanation = explainError(code);
  return { name: explanation?.name ?? 'Unknown', message: explanation?.title ?? '' };
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());
