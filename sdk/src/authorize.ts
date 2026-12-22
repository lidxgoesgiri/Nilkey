import { Address, authorizeEntry, nativeToScVal, xdr } from '@stellar/stellar-sdk';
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

/** Signs an authorization of the release account with the token of the run. */
export function authorizeRelease(
  entry: xdr.SorobanAuthorizationEntry,
  signer: ReleaseSigner,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<xdr.SorobanAuthorizationEntry> {
  const sign = async (_preimage: unknown, signaturePayload: Uint8Array) => {
    const digest = authDigest(signer.account, signer.ruleId, signaturePayload);
    const token = await signer.getToken(releaseAudience(digest));
    return { signatureScVal: authPayload(signer, token) };
  };
  return authorizeEntry(entry, sign, validUntilLedger, networkPassphrase);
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
