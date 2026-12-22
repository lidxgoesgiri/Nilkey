import { Address, hash, nativeToScVal, xdr } from '@stellar/stellar-sdk';

/**
 * What a signer of an account approves: one authorization under one rule. OpenZeppelin calls it
 * `AuthDigestPreimage`. `signaturePayload` is the hash the network passes to `__check_auth`.
 */
export const authPreimage = (
  account: string,
  ruleId: number,
  signaturePayload: Uint8Array,
): xdr.ScVal =>
  nativeToScVal(
    {
      account: new Address(account),
      context_rule_ids: [xdr.ScVal.scvU32(ruleId)],
      signature_payload: signaturePayload,
    },
    { type: { account: ['symbol'], context_rule_ids: ['symbol'], signature_payload: ['symbol'] } },
  );

/** What a token has to commit to. */
export const authDigest = (
  account: string,
  ruleId: number,
  signaturePayload: Uint8Array,
): Uint8Array => hash(authPreimage(account, ruleId, signaturePayload).toXdr());

/** The audience a release job asks GitHub to sign. */
export const releaseAudience = (digest: Uint8Array): string =>
  `nilkey:release:v1:${Buffer.from(digest).toString('hex')}`;
