import { Address, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';

/**
 * What a token has to commit to: one authorization of one account under one rule.
 * `signaturePayload` is the hash the network passes to the account's `__check_auth`.
 */
export function authDigest(
  account: string,
  ruleId: number,
  signaturePayload: Uint8Array,
): Uint8Array {
  const preimage = nativeToScVal(
    {
      account: new Address(account),
      context_rule_ids: [xdr.ScVal.scvU32(ruleId)],
      signature_payload: signaturePayload,
    },
    { type: { account: ['symbol'], context_rule_ids: ['symbol'], signature_payload: ['symbol'] } },
  );
  return hash(preimage.toXdr());
}

/** The audience a release job asks GitHub to sign. */
export const releaseAudience = (digest: Uint8Array): string =>
  `nilkey:release:v1:${Buffer.from(digest).toString('hex')}`;
