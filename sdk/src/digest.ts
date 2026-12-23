import { Address, hash, nativeToScVal, StrKey, xdr } from '@stellar/stellar-sdk';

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
export type AuthDigest = (
  account: string,
  ruleId: number,
  signaturePayload: Uint8Array,
) => Uint8Array;

export const authDigest: AuthDigest = (account, ruleId, signaturePayload) =>
  hash(authPreimage(account, ruleId, signaturePayload).toXdr());

/** A Perch account puts the same three values together in another way. */
export const perchDigest: AuthDigest = (account, ruleId, signaturePayload) => {
  const domain = Buffer.from('perch/account/auth-addr-v1');
  const bound = hash(Buffer.concat([domain, StrKey.decodeContract(account), signaturePayload]));
  const ruleIds = xdr.ScVal.scvVec([xdr.ScVal.scvU32(ruleId)]);
  return hash(Buffer.concat([bound, ruleIds.toXdr()]));
};

/** The audience a release job asks GitHub to sign. */
export const releaseAudience = (digest: Uint8Array): string =>
  `nilkey:release:v1:${Buffer.from(digest).toString('hex')}`;
