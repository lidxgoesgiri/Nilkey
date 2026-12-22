import { hash } from '@stellar/stellar-sdk';
import { messageOf, repeat } from './node.ts';

const JWKS_URL = 'https://token.actions.githubusercontent.com/.well-known/jwks';

/** A key that GitHub signs tokens with. */
export interface IssuerKey {
  /** The `kid` in the header of a token. */
  keyId: string;
  kidHash: Uint8Array;
  modulus: Uint8Array;
}

/** The keys that GitHub publishes now, filtered and sorted as a verifier stores them. */
export async function fetchIssuerKeys(): Promise<IssuerKey[]> {
  const { keys } = await repeat(
    fetchJwks,
    (cause) => new Error(`GitHub does not list its keys: ${messageOf(cause)}`, { cause }),
  );
  return keys
    .filter(({ kty, e }) => kty === 'RSA' && e === 'AQAB')
    .map(({ kid = '', n = '' }) => ({
      keyId: kid,
      kidHash: hash(kid),
      modulus: Buffer.from(n, 'base64url'),
    }))
    .filter(({ modulus }) => isUsable(modulus))
    .sort((a, b) => Buffer.compare(a.kidHash, b.kidHash));
}

async function fetchJwks() {
  const answer = await fetch(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return (await answer.json()) as { keys: Record<string, string>[] };
}

/** The contract takes odd numbers of exactly 2048 bits. */
const isUsable = (modulus: Uint8Array) =>
  modulus.length === 256 && (modulus[0] ?? 0) >= 0x80 && (modulus[255] ?? 0) % 2 === 1;
