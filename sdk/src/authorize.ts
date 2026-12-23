import {
  Address,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { invocationOf } from './call.ts';
import { type AuthDigest, authDigest, authPreimage, releaseAudience } from './digest.ts';

const { scvBytes, scvMap, scvSymbol, scvU32, scvVec, scvVoid } = xdr.ScVal;

/** Fetches a token from GitHub for an audience. */
export type TokenSource = (audience: string) => Promise<string>;

/** A workflow run that signs for a rule of a release account. */
export interface ReleaseSigner {
  account: string;
  ruleId: number;
  verifier: string;
  identity: Uint8Array;
  /** `perchDigest` for a Perch account. */
  digestFor?: AuthDigest;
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
  const { account, ruleId, verifier, identity, digestFor = authDigest } = signer;
  const preimage = buildAuthorizationEntryPreimage(unsigned, validUntilLedger, networkPassphrase);
  const digest = digestFor(account, ruleId, hash(preimage.toXdr()));
  const audience = releaseAudience(digest);
  const token = await signer.getToken(audience);
  const key = scvVec([scvSymbol('External'), new Address(verifier).toScVal(), scvBytes(identity)]);
  const sign = async () => ({ signatureScVal: authPayload(ruleId, key, Buffer.from(token)) });
  const entry = await authorizeEntry(unsigned, sign, validUntilLedger, networkPassphrase);
  return { entry, digest, audience, identity, token };
}

/**
 * Tells the account that `owner` approves an authorization. The account takes nobody's word for
 * that: it asks the owner, who signs the second entry.
 */
export async function delegateToOwner(
  unsigned: xdr.SorobanAuthorizationEntry,
  { account, ruleId, owner }: { account: string; ruleId: number; owner: string },
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<[ofAccount: xdr.SorobanAuthorizationEntry, unsigned: xdr.SorobanAuthorizationEntry]> {
  const preimage = buildAuthorizationEntryPreimage(unsigned, validUntilLedger, networkPassphrase);
  const question = authPreimage(account, ruleId, hash(preimage.toXdr()));
  const key = scvVec([scvSymbol('Delegated'), new Address(owner).toScVal()]);
  const sign = async () => ({ signatureScVal: authPayload(ruleId, key, new Uint8Array()) });
  return [
    await authorizeEntry(unsigned, sign, validUntilLedger, networkPassphrase),
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(owner).toScAddress(),
          nonce: crypto.getRandomValues(new BigInt64Array(1))[0] as bigint,
          signatureExpirationLedger: validUntilLedger,
          signature: scvVoid(),
        }),
      ),
      rootInvocation: invocationOf({
        contract: account,
        function: '__check_auth',
        args: [question],
      }),
    }),
  ];
}

/** The signature that `__check_auth` reads: the rule to use, and what its signer has to show. */
const authPayload = (ruleId: number, key: xdr.ScVal, proof: Uint8Array): xdr.ScVal =>
  nativeToScVal(
    {
      context_rule_ids: [scvU32(ruleId)],
      signers: scvMap([new xdr.ScMapEntry({ key, val: scvBytes(proof) })]),
    },
    { type: { context_rule_ids: ['symbol'], signers: ['symbol'] } },
  );
