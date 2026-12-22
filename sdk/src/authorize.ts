import {
  Address,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { authDigest, releaseAudience } from './digest.ts';

/** Fetches a token from GitHub for an audience. */
export type TokenSource = (audience: string) => Promise<string>;

/** A workflow run that signs for a rule of a release account. */
export interface ReleaseSigner {
  account: string;
  ruleId: number;
  verifier: string;
  identity: Uint8Array;
  getToken: TokenSource;
}

/** A token, and what it approves. */
export interface ReleaseAttempt {
  digest: Uint8Array;
  audience: string;
  identity: Uint8Array;
  token: string;
}

/** Signs an authorization of the release account with the token of the run. */
export async function authorizeRelease(
  unsigned: xdr.SorobanAuthorizationEntry,
  signer: ReleaseSigner,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<ReleaseAttempt & { entry: xdr.SorobanAuthorizationEntry }> {
  const preimage = buildAuthorizationEntryPreimage(unsigned, validUntilLedger, networkPassphrase);
  const digest = authDigest(signer.account, signer.ruleId, hash(preimage.toXdr()));
  const audience = releaseAudience(digest);
  const token = await signer.getToken(audience);
  const sign = async () => ({ signatureScVal: authPayload(signer, token) });
  const entry = await authorizeEntry(unsigned, sign, validUntilLedger, networkPassphrase);
  return { entry, digest, audience, identity: signer.identity, token };
}

/** The signature that `__check_auth` reads: the rule to use, and a token for its signer. */
function authPayload({ ruleId, verifier, identity }: ReleaseSigner, token: string): xdr.ScVal {
  const key = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('External'),
    new Address(verifier).toScVal(),
    xdr.ScVal.scvBytes(identity),
  ]);
  const val = xdr.ScVal.scvBytes(Buffer.from(token));
  return nativeToScVal(
    {
      context_rule_ids: [xdr.ScVal.scvU32(ruleId)],
      signers: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key, val })]),
    },
    { type: { context_rule_ids: ['symbol'], signers: ['symbol'] } },
  );
}
