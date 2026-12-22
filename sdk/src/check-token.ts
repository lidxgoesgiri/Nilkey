import { Contract, rpc, xdr } from '@stellar/stellar-sdk';
import { dryRun, refusal } from './node.ts';

export interface TokenCheck {
  rpc: rpc.Server;
  passphrase: string;
  verifier: string;
  /** The hash that the token has to be for. */
  hash: Uint8Array;
  identity: Uint8Array;
  token: string;
}

/** What the contract answered, and at which ledger. */
export type TokenVerdict =
  { accepted: true; ledger: number } | { accepted: false; code: number; ledger: number };

/** Asks a deployed verifier about a token. It sends no transaction, so it needs no account. */
export async function checkToken(check: TokenCheck): Promise<TokenVerdict> {
  const args = [check.hash, check.identity, Buffer.from(check.token)].map(xdr.ScVal.scvBytes);
  const operation = new Contract(check.verifier).call('verify', ...args);
  const result = await dryRun(check.rpc, check.passphrase, operation);
  const ledger = result.latestLedger;
  if (!rpc.Api.isSimulationError(result)) return { accepted: true, ledger };

  const refused = refusal(result, 'prepare');
  if (refused.contractError === undefined) throw refused;
  return { accepted: false, code: refused.contractError, ledger };
}
