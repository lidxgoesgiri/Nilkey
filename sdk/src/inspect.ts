import {
  Address,
  buildAuthorizationEntryPreimage,
  FeeBumpTransaction,
  hash,
  inspectAuthEntry,
  type rpc,
  scValToNative,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';
import { type ContractCall, invocationOf } from './call.ts';
import { type AuthDigest, authDigest, perchDigest, releaseAudience } from './digest.ts';
import { encodeIdentity } from './identity.ts';
import type { IssuerKey } from './issuer-keys.ts';

/** What a release leaves on the network. Nobody has to trust us to check it. */
export interface ReleaseRecord {
  passphrase: string;
  /** The transaction. Someone else may have sent it, with a copy of the authorization. */
  envelope: xdr.TransactionEnvelope | string;
  /**
   * The `release_authorized` event of the policy, which nodes keep for a week. Without it, the call
   * has to be the one that the transaction makes itself.
   */
  event?: Pick<rpc.Api.EventResponse, 'topic' | 'value'>;
  /** When the ledger closed, in seconds. */
  closedAt: number;
  issuerKeys: Pick<IssuerKey, 'kidHash' | 'modulus'>[];
}

export interface InspectedRelease extends InspectedToken {
  account: string;
  ruleId: number;
  call: ContractCall;
  /** The workflow that the rule accepts. */
  identity: Uint8Array;
  token: string;
  checks: InspectedToken['checks'] & { call: boolean };
}

/** What an authorization has to be for. An event also tells the account and its rule. */
interface Expected {
  account?: string;
  ruleId?: number;
  call: ContractCall;
}

/**
 * Checks a release again, without the contracts that let it pass. It throws when the transaction has
 * no authorization of a workflow, or none that belongs to the event.
 */
export async function inspectRelease(record: ReleaseRecord): Promise<InspectedRelease> {
  const { auth, call } = operationIn(record);
  const expected: Expected | undefined = record.event ? readEvent(record.event) : call && { call };
  // The network ignores entries that no call needs, so whoever sent this may have added some.
  const results = await Promise.allSettled(
    expected ? auth.map((entry) => inspectEntry(entry, expected, record)) : [],
  );
  const found = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  const release =
    found.find(({ checks }) => Object.values(checks).every((passed) => passed)) ?? found[0];
  if (release) return release;
  const { account, ruleId } = expected ?? {};
  const who = account ? `rule ${ruleId} of ${account}` : 'a workflow';
  throw new Error(`The transaction has no authorization of ${who}`);
}

function readEvent({ topic, value }: NonNullable<ReleaseRecord['event']>) {
  const [, account, contract] = topic.map((part) => scValToNative(part));
  const { context_rule_id, function: name, args } = fieldsOf(value);
  if (!context_rule_id || !name || args?.type !== 'scvVec') throw new Error('Not a release event');
  const call: ContractCall = {
    contract,
    function: scValToNative(name),
    args: [...(args.value ?? [])],
  };
  return { account, ruleId: scValToNative(context_rule_id), call };
}

/** Checks the token in one authorization. It throws when that is not of a workflow, or of this rule. */
async function inspectEntry(
  entry: xdr.SorobanAuthorizationEntry,
  { call, ...expected }: Expected,
  { passphrase, closedAt, issuerKeys }: ReleaseRecord,
): Promise<InspectedRelease> {
  const { address: account, signatureExpirationLedger: expiry, signers } = inspectAuthEntry(entry);
  const payload = fieldsOf(signers[0]?.rawSignature);
  // A workflow signs for one call, so it names one rule.
  const [ruleId, ...more] = payload.context_rule_ids ? scValToNative(payload.context_rule_ids) : [];
  const [key, proof] =
    entriesOf(payload.signers).find(([key]) => scValToNative(key)[0] === 'External') ?? [];
  const isOfRule = ruleId === (expected.ruleId ?? ruleId) && more.length === 0;
  if (!account || account !== (expected.account ?? account) || !isOfRule) {
    throw new Error('Not an authorization of this rule');
  }
  if (expiry === null || !key || !proof) throw new Error('Not an authorization of a workflow');

  const identity: Uint8Array = scValToNative(key)[2];
  const token = Buffer.from(scValToNative(proof)).toString();
  const preimage = buildAuthorizationEntryPreimage(entry, expiry, passphrase);
  const signaturePayload = hash(preimage.toXdr());
  const inspect = (digestFor: AuthDigest) => {
    const digest = digestFor(account, ruleId, signaturePayload);
    return inspectToken({ token, identity, hash: digest, closedAt, issuerKeys });
  };
  // The transaction does not tell which kind of account it is. Both digests are for this call only.
  const usual = await inspect(authDigest);
  const inspected = usual.checks.audience ? usual : await inspect(perchDigest);
  const isExact = entry.rootInvocation.equals(invocationOf(call));
  const checks = { ...inspected.checks, call: isExact };
  return { ...inspected, account, ruleId, call, identity, token, checks };
}

/** A transaction that calls a contract has no other operation. */
function operationIn({ envelope, passphrase }: ReleaseRecord): {
  auth: xdr.SorobanAuthorizationEntry[];
  call?: ContractCall;
} {
  const transaction = TransactionBuilder.fromXdr(envelope, passphrase);
  const { operations } =
    transaction instanceof FeeBumpTransaction ? transaction.innerTransaction : transaction;
  const [operation] = operations;
  if (operation?.type !== 'invokeHostFunction') return { auth: [] };
  const { func, auth = [] } = operation;
  // A constructor can release too. Only the event tells which call that was.
  if (func.type !== 'hostFunctionTypeInvokeContract') return { auth };
  const { contractAddress, functionName, args } = func.value;
  const contract = Address.fromScAddress(contractAddress).toString();
  return { auth, call: { contract, function: `${functionName}`, args: [...args] } };
}

const entriesOf = (map?: xdr.ScVal) =>
  map?.type === 'scvMap' ? (map.value ?? []).map(({ key, val }) => [key, val] as const) : [];

const fieldsOf = (struct?: xdr.ScVal): Partial<Record<string, xdr.ScVal>> =>
  Object.fromEntries(entriesOf(struct).map(([key, val]) => [`${key.value}`, val]));

// ---- Tokens ----

/** What a token of a workflow run says, as far as a release is concerned. */
export interface TokenClaims {
  iss: string;
  aud: string;
  repository: string;
  repository_id: string;
  repository_owner_id: string;
  environment: string;
  ref: string;
  sha: string;
  job_workflow_ref: string;
  job_workflow_sha: string;
  event_name: string;
  run_id: string;
  run_attempt: string;
  runner_environment: string;
  actor: string;
  iat: number;
  nbf: number;
  exp: number;
}

export interface InspectedToken {
  /** The `kid` of the key that signed the token. */
  keyId: string;
  claims: TokenClaims;
  checks: { signature: boolean; audience: boolean; identity: boolean; time: boolean };
}

const ISSUER = 'https://token.actions.githubusercontent.com';
const EVENTS = ['push', 'workflow_dispatch', 'release', 'schedule'];
const CLOCK_TOLERANCE = 60;
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

/** The same rules as in the verifier contract, written a second time. */
export async function inspectToken(check: {
  token: string;
  identity: Uint8Array;
  hash: Uint8Array;
  closedAt: number;
  issuerKeys: ReleaseRecord['issuerKeys'];
}): Promise<InspectedToken> {
  const [head = '', body = '', signature = ''] = check.token.split('.');
  const header = JSON.parse(Buffer.from(head, 'base64url').toString());
  const claims: TokenClaims = JSON.parse(Buffer.from(body, 'base64url').toString());
  const { closedAt } = check;

  const kidHash = hash(`${header.kid}`);
  const key = check.issuerKeys.find((known) => Buffer.compare(known.kidHash, kidHash) === 0);
  return {
    keyId: header.kid,
    claims,
    checks: {
      signature:
        header.alg === 'RS256' &&
        key !== undefined &&
        (await isSigned(`${head}.${body}`, Buffer.from(signature, 'base64url'), key.modulus)),
      audience: claims.aud === releaseAudience(check.hash),
      identity: isFrom(claims, check.identity),
      time: Math.max(claims.nbf, claims.iat) <= closedAt + CLOCK_TOLERANCE && closedAt < claims.exp,
    },
  };
}

async function isSigned(text: string, signature: Buffer<ArrayBuffer>, modulus: Uint8Array) {
  const jwk = { kty: 'RSA', n: Buffer.from(modulus).toString('base64url'), e: 'AQAB' };
  const key = await crypto.subtle.importKey('jwk', jwk, RSA, false, ['verify']);
  return crypto.subtle.verify(RSA, key, signature, Buffer.from(text));
}

function isFrom(claims: TokenClaims, identity: Uint8Array): boolean {
  const { ref, job_workflow_ref: workflow } = claims;
  const isAnyTag = identity[1] === 1;
  const isPinned = identity[2] === 1;
  const isUsual =
    claims.iss === ISSUER &&
    EVENTS.includes(claims.event_name) &&
    claims.run_attempt === '1' &&
    claims.runner_environment === 'github-hosted' &&
    (!isAnyTag || ref.startsWith('refs/tags/')) &&
    (isPinned || workflow.endsWith(`@${ref}`));
  if (!isUsual) return false;
  try {
    const found = encodeIdentity({
      repositoryId: BigInt(claims.repository_id),
      repositoryOwnerId: BigInt(claims.repository_owner_id),
      environment: claims.environment,
      workflowPath: workflow.slice(0, workflow.lastIndexOf('@')),
      ref: isAnyTag ? null : ref,
      workflowCommit: isPinned ? claims.job_workflow_sha : null,
    });
    return Buffer.compare(found, identity) === 0;
  } catch {
    // No rule can be for a workflow with such a name.
    return false;
  }
}
