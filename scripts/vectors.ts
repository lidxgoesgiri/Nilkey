/**
 * Writes testdata/vectors.json: tokens that each break one rule with the contract error they must
 * produce, releases signed by the SDK that the contracts must accept, and proposals for new signing
 * keys. The Rust and TypeScript tests read the same file.
 *
 * The signing keys exist only while this script runs. Run it with `node scripts/vectors.ts`.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  authorizeRelease,
  encodeIdentity,
  type IdentitySource,
  releaseAudience,
} from '@nilkey/sdk';
import { Address, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { questionTo } from '../sdk/src/authorize.ts';

type Claims = Record<string, unknown>;
interface Case {
  name: string;
  /** The contract error, or null when the token must be accepted. */
  code: number | null;
  hash: string;
  identity: string;
  ledger_time: number;
  /** The parts of the token, joined with dots before use. */
  token: string[];
}

const ISSUED_AT = 1_798_000_000;
const COMMIT = '57f7c4cc58bae63d1c106b3de5367d6dbc818c2d';
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest();
const hash = sha256('nilkey vectors');

const source: IdentitySource = {
  repositoryId: 1506644451n,
  repositoryOwnerId: 232769137n,
  environment: 'testnet-release',
  workflowPath: 'lidxgoesgiri/Nilkey/.github/workflows/demo-release.yml',
  ref: 'refs/heads/main',
  workflowCommit: null,
};
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const identity = hex(encodeIdentity(source));
const anyTag = hex(encodeIdentity({ ...source, ref: null }));
const pinned = hex(encodeIdentity({ ...source, workflowCommit: COMMIT }));

const claims: Claims = {
  actor: 'lidxgoesgiri',
  actor_id: '232769137',
  aud: releaseAudience(hash),
  base_ref: '',
  environment: source.environment,
  event_name: 'workflow_dispatch',
  exp: ISSUED_AT + 300,
  iat: ISSUED_AT,
  iss: 'https://token.actions.githubusercontent.com',
  job_workflow_ref: `${source.workflowPath}@${source.ref}`,
  job_workflow_sha: COMMIT,
  jti: '9723d668-4975-4aba-98cb-ba48ba1a468e',
  nbf: ISSUED_AT - 300,
  ref: source.ref,
  ref_type: 'branch',
  repository: 'lidxgoesgiri/Nilkey',
  repository_id: '1506644451',
  repository_owner_id: '232769137',
  run_attempt: '1',
  run_id: '50986491419',
  runner_environment: 'github-hosted',
  sha: COMMIT,
  sub: 'repo:lidxgoesgiri@232769137/Nilkey@1506644451:environment:testnet-release',
};

// ---- Keys and tokens ----

async function newKey(kid: string) {
  const algorithm = {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  };
  const { privateKey, publicKey } = await crypto.subtle.generateKey(algorithm, true, [
    'sign',
    'verify',
  ]);
  const { n = '' } = await crypto.subtle.exportKey('jwk', publicKey);
  return { kid, privateKey, modulus: Buffer.from(n, 'base64url') };
}
type Key = Awaited<ReturnType<typeof newKey>>;

const [main, spare, stranger] = await Promise.all([
  newKey('vector-main'),
  newKey('vector-spare'),
  newKey('vector-stranger'),
]);

const part = (text: string | Uint8Array) => Buffer.from(text).toString('base64url');

async function sign(payload: string, header: Claims = {}, key: Key = main): Promise<string[]> {
  const parts = [part(JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header }))];
  parts.push(part(payload));
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key.privateKey,
    Buffer.from(parts.join('.')),
  );
  return [...parts, part(new Uint8Array(signature))];
}
const signClaims = (change: Claims = {}, header: Claims = {}, key: Key = main) =>
  sign(JSON.stringify({ ...claims, ...change }), header, key);

/** A valid token of an exact size, filled up with a claim the contract does not read. */
async function tokenOfLength(length: number): Promise<string[]> {
  for (const typ of ['JWT', 'JWT ', 'JWT  ']) {
    const base = (await signClaims({ filler: '' }, { typ })).join('.').length;
    for (let size = Math.floor(((length - base) * 3) / 4) - 3; size < length; size++) {
      const token = await signClaims({ filler: 'x'.repeat(size) }, { typ });
      if (token.join('.').length === length) return token;
      if (token.join('.').length > length) break;
    }
  }
  throw new Error(`no token has ${length} bytes`);
}

const toBigInt = (bytes: Uint8Array) => BigInt(`0x${hex(bytes)}`);
const toBytes = (value: bigint) => Buffer.from(value.toString(16).padStart(512, '0'), 'hex');

/** The same signature plus the modulus: equal in modular arithmetic, but not the canonical value. */
async function unreducedSignature(): Promise<string[]> {
  for (let attempt = 0; ; attempt++) {
    const [header = '', payload = '', signature = ''] = await signClaims({ jti: `${attempt}` });
    const value = toBigInt(Buffer.from(signature, 'base64url')) + toBigInt(main.modulus);
    if (value < 2n ** 2048n) return [header, payload, part(toBytes(value))];
  }
}

// ---- Cases ----

const cases: Case[] = [];
type Setting = Partial<Omit<Case, 'name' | 'code' | 'token'>>;
const add = (name: string, code: number | null, token: string[], setting: Setting = {}) =>
  cases.push({
    name,
    code,
    hash: hex(hash),
    identity,
    ledger_time: ISSUED_AT + 30,
    ...setting,
    token,
  });

const good = await signClaims();
const [header = '', payload = '', signature = ''] = good;
const accept = async (name: string, change: Claims, setting?: Setting) =>
  add(name, null, await signClaims(change), setting);
const refuse = async (code: number, name: string, change: Claims, setting?: Setting) =>
  add(name, code, await signClaims(change), setting);
const refusePayload = async (name: string, text: string) => add(name, 4004, await sign(text));

add('release_token', null, good);
for (const event_name of ['push', 'workflow_dispatch', 'release', 'schedule']) {
  await accept(`event_${event_name}`, { event_name });
}
const tag = {
  ref: 'refs/tags/v1.2.0',
  job_workflow_ref: `${source.workflowPath}@refs/tags/v1.2.0`,
};
await accept('any_tag', tag, { identity: anyTag });
const callee = `${source.workflowPath}@${COMMIT}`;
await accept('pinned_workflow', { job_workflow_ref: callee }, { identity: pinned });
await accept('issued_60_seconds_ahead', {}, { ledger_time: ISSUED_AT - 60 });
await accept('last_valid_second', {}, { ledger_time: ISSUED_AT + 299 });
await accept('unread_claims_of_every_type', {
  number: -1.5e3,
  flag: true,
  nothing: null,
  text: 'a "quoted" \\ word',
  list: [1, ['x', { y: [] }], {}],
  object: { environment: 'other', nested: { ref: 'refs/heads/other' } },
});
add('signed_by_the_spare_key', null, await signClaims({}, {}, spare));
add('token_of_8192_bytes', null, await tokenOfLength(8192));

for (const size of [0, 31, 33]) {
  add(`hash_of_${size}_bytes`, 4001, good, { hash: '00'.repeat(size) });
}

const patched = (offset: number, bytes: string, from = identity) =>
  from.slice(0, offset * 2) + bytes + from.slice(offset * 2 + bytes.length);
const invalidIdentities = {
  empty: '',
  too_short: identity.slice(2),
  too_long: `${identity}00`,
  unknown_version: patched(0, '02'),
  unknown_ref_mode: patched(1, '02'),
  unknown_workflow_mode: patched(2, '02'),
  repository_zero: patched(3, '00'.repeat(8)),
  owner_zero: patched(11, '00'.repeat(8)),
  any_tag_with_a_ref: patched(1, '01'),
  unpinned_with_a_commit: patched(134, '01'),
};
for (const [name, value] of Object.entries(invalidIdentities)) {
  add(`identity_${name}`, 4002, good, { identity: value });
}

add('token_of_8193_bytes', 4003, await tokenOfLength(8193));

const malformed: Record<string, string[]> = {
  empty: [''],
  two_parts: [header, payload],
  four_parts: [...good, signature],
  empty_signature: [header, payload, ''],
  padded: [header, payload, `${signature}==`],
  leftover_bits: [header, payload, `${signature.slice(0, -1)}_`],
  // The header has 36 bytes and fills 48 characters, so the last `A` belongs to no byte.
  impossible_length: [`${part(`{"alg":"RS256", "kid":"${main.kid}"}`)}A`, payload, signature],
  standard_base64: [header, payload, `+${signature.slice(1)}`],
  signature_of_255_bytes: [header, payload, part(Buffer.from(signature, 'base64url').subarray(1))],
  header_not_json: [part('RS256'), payload, signature],
  header_without_kid: [part('{"alg":"RS256"}'), payload, signature],
  header_with_two_algorithms: [
    part(`{"alg":"none","alg":"RS256","kid":"${main.kid}"}`),
    payload,
    signature,
  ],
};
for (const [name, token] of Object.entries(malformed)) add(`malformed_${name}`, 4004, token);

const text = JSON.stringify(claims);
await refusePayload('payload_not_json', 'hello');
await refusePayload('payload_cut_off', text.slice(0, -1));
await refusePayload('payload_with_trailing_data', `${text}{}`);
await refusePayload(
  'payload_with_a_second_repository',
  `${text.slice(0, -1)},"repository_id":"1"}`,
);
const required =
  'iss aud repository_id repository_owner_id job_workflow_ref job_workflow_sha ref sha event_name run_id run_attempt runner_environment iat nbf exp';
for (const claim of required.split(' ')) {
  await refuse(4004, `missing_${claim}`, { [claim]: undefined });
}
const unreadable: Claims = {
  repository_id: '01506644451',
  repository_owner_id: '',
  run_id: '-1',
  sha: COMMIT.slice(1),
  exp: `${ISSUED_AT + 300}`,
  iat: 2 ** 64,
  ref: 'refs/heads/"main',
  environment: 'testnet"release',
};
for (const [claim, value] of Object.entries(unreadable)) {
  await refuse(4004, `unreadable_${claim}`, { [claim]: value });
}

for (const alg of ['none', 'HS256', 'RS384', 'PS256', 'rs256']) {
  add(`algorithm_${alg}`, 4005, await signClaims({}, { alg }));
}
add('unknown_key', 4006, await signClaims({}, {}, stranger));

add('signed_by_another_key', 4007, await signClaims({}, { kid: main.kid }, stranger));
add('claims_edited_after_signing', 4007, [
  header,
  part(text.replace('"1506644451"', '"1506644452"')),
  signature,
]);
add('signature_not_reduced', 4007, await unreducedSignature());
add('signature_equal_to_the_modulus', 4007, [header, payload, part(main.modulus)]);
add('signature_zero', 4007, [header, payload, part(new Uint8Array(256))]);

await refuse(4008, 'enterprise_issuer', {
  iss: 'https://token.actions.githubusercontent.com/enterprise',
});
await refuse(4009, 'audience_of_another_release', { aud: releaseAudience(new Uint8Array(32)) });
await refuse(4009, 'audience_in_capitals', {
  aud: `nilkey:release:v1:${hex(hash).toUpperCase()}`,
});
await refuse(4009, 'audience_with_a_longer_hash', { aud: `nilkey:release:v1:${hex(hash)}00` });
await refuse(4009, 'audience_of_a_key_change', { aud: `nilkey:keys:v1:${hex(hash)}` });
await refuse(4010, 'another_repository', { repository_id: '1506644452' });
// A contributor picks the workflow name. Its text must stay inside its own string.
await refuse(4010, 'workflow_name_that_looks_like_claims', {
  repository_id: '1',
  workflow: 'x","repository_id":"1506644451","y":"',
});
await refuse(4011, 'another_owner', { repository_owner_id: '232769138' });
await refuse(4012, 'no_environment', { environment: undefined });
await refuse(4012, 'another_environment', { environment: 'preview' });
await refuse(4012, 'environment_in_capitals', { environment: 'Testnet-Release' });
await refuse(4013, 'another_workflow', {
  job_workflow_ref: 'lidxgoesgiri/Nilkey/.github/workflows/other.yml@refs/heads/main',
});
await refuse(4013, 'reusable_workflow_from_another_ref', {
  job_workflow_ref: `${source.workflowPath}@refs/heads/other`,
});
await refuse(
  4013,
  'pinned_workflow_without_a_ref',
  { job_workflow_ref: source.workflowPath },
  {
    identity: pinned,
  },
);
await refuse(
  4014,
  'pinned_workflow_at_another_commit',
  { job_workflow_ref: callee, job_workflow_sha: '0'.repeat(40) },
  { identity: pinned },
);
const branch = {
  ref: 'refs/heads/other',
  job_workflow_ref: `${source.workflowPath}@refs/heads/other`,
};
await refuse(4015, 'another_branch', branch);
await refuse(4015, 'branch_where_a_tag_is_required', {}, { identity: anyTag });
for (const event_name of ['pull_request', 'pull_request_target', 'workflow_run']) {
  await refuse(4016, `event_${event_name}`, { event_name });
}
await refuse(4017, 'second_attempt', { run_attempt: '2' });
await refuse(4018, 'self_hosted_runner', { runner_environment: 'self-hosted' });
await refuse(4019, 'issued_61_seconds_ahead', {}, { ledger_time: ISSUED_AT - 61 });
await refuse(4019, 'not_valid_yet', { nbf: ISSUED_AT + 91 });
await refuse(4020, 'expired', {}, { ledger_time: ISSUED_AT + 300 });

// ---- Releases ----

const contractId = (name: string) => StrKey.encodeContract(sha256(`nilkey vectors ${name}`));
const account = contractId('account');
const target = contractId('target');
const verifier = contractId('verifier');

/** The smallest contract that a network accepts: a wasm header and the protocol version. */
const wasm = Buffer.concat([
  Buffer.from('0061736d01000000', 'hex'),
  Buffer.from([0, 30, 17]),
  Buffer.from('contractenvmetav0'),
  Buffer.from([0, 0, 0, 0, 0, 0, 0, 28, 0, 0, 0, 0]),
]);
const upgrade = new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({
      contractAddress: new Address(target).toScAddress(),
      functionName: 'upgrade',
      args: [xdr.ScVal.scvBytes(sha256(wasm)), new Address(account).toScVal()],
    }),
  ),
  subInvocations: [],
});
const unsigned = new xdr.SorobanAddressCredentials({
  address: new Address(account).toScAddress(),
  nonce: 6_917_529_027_641_081_856n,
  signatureExpirationLedger: 0,
  signature: xdr.ScVal.scvVoid(),
});
const RULE = 1;
const EXPIRATION_LEDGER = 60;

const entryWith = (credentials: xdr.SorobanCredentials) =>
  new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: upgrade });
const rule = { account, ruleId: RULE };

async function authorization(credentials: xdr.SorobanCredentials, approver?: string) {
  const entry = entryWith(credentials);
  const getToken = async (aud: string) => (await signClaims({ aud })).join('.');
  const signer = { ...rule, verifier, identity: encodeIdentity(source), approver, getToken };
  const signed = await authorizeRelease(entry, signer, EXPIRATION_LEDGER, Networks.TESTNET);
  return {
    credentials: credentials.type,
    unsigned: entry.toXdr('hex'),
    token: signed.token.split('.'),
    signed: signed.entry.toXdr('hex'),
  };
}
const credentials = xdr.SorobanCredentials.sorobanCredentialsAddress(unsigned);
/** The contract tests put a contract there that approves everything, so it needs no signature. */
const approver = contractId('approver');
const approval = questionTo(
  approver,
  rule,
  entryWith(credentials),
  EXPIRATION_LEDGER,
  Networks.TESTNET,
);
const release = {
  network_passphrase: Networks.TESTNET,
  ledger_time: ISSUED_AT + 30,
  expiration_ledger: EXPIRATION_LEDGER,
  account,
  target,
  verifier,
  rule_id: RULE,
  identity,
  wasm: hex(wasm),
  authorizations: [
    await authorization(credentials),
    await authorization(xdr.SorobanCredentials.sorobanCredentialsAddressV2(unsigned)),
  ],
  approved: {
    approver,
    approval: approval.toXdr('hex'),
    signed: (await authorization(credentials, approver)).signed,
  },
};

// ---- Key sets ----

interface Proposal {
  name: string;
  /** The contract error on a new verifier, or null when the proposal must be accepted. */
  code: number | null;
  /** The number of the active set that the token was requested for. */
  generation: number;
  keys: ReturnType<typeof keySet>;
  token: string[];
}

const keySet = (keys: { kid: string; modulus: Uint8Array }[]) =>
  keys
    .map(({ kid, modulus }) => ({ kid, kid_hash: hex(sha256(kid)), modulus: hex(modulus) }))
    .sort((a, b) => (a.kid_hash < b.kid_hash ? -1 : 1));

const rotation: IdentitySource = {
  ...source,
  environment: 'key-rotation',
  workflowPath: 'lidxgoesgiri/Nilkey/.github/workflows/rotate-keys.yml',
  workflowCommit: COMMIT,
};
const rotationClaims: Claims = {
  environment: rotation.environment,
  event_name: 'schedule',
  job_workflow_ref: `${rotation.workflowPath}@${COMMIT}`,
};

function keySetHash(generation: number, keys: Proposal['keys']): Uint8Array {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(generation);
  header.writeUInt32BE(keys.length, 4);
  const entries = keys.map((key) => Buffer.from(key.kid_hash + key.modulus, 'hex'));
  return sha256(
    Buffer.concat([sha256(Networks.TESTNET), Buffer.from(verifier), header, ...entries]),
  );
}

const proposals: Proposal[] = [];
interface Request {
  generation?: number;
  /** Seconds between the other tokens of this file and this one. */
  issuedAfter?: number;
  claims?: Claims;
  signer?: Key;
}
async function propose(
  name: string,
  code: number | null,
  keys: { kid: string; modulus: Uint8Array }[],
  { generation = 1, issuedAfter = 0, claims = {}, signer = main }: Request = {},
) {
  const set = keySet(keys);
  const iat = ISSUED_AT + issuedAfter;
  const aud = `nilkey:keys:v1:${hex(keySetHash(generation, set))}`;
  const times = { iat, nbf: iat - 300, exp: iat + 300 };
  const token = await signClaims({ ...rotationClaims, aud, ...times, ...claims }, {}, signer);
  proposals.push({ name, code, generation, keys: set, token });
}

/** A key that nobody can sign with. The contract cannot tell. */
function unusedKey(kid: string) {
  const modulus = Buffer.concat([...'01234567'].map((block) => sha256(kid + block)));
  modulus.writeUInt8(modulus.readUInt8(0) | 0x80, 0);
  modulus.writeUInt8(modulus.readUInt8(255) | 1, 255);
  return { kid, modulus };
}

const next = [main, stranger];
await propose('next', null, next);
await propose('active', 4031, [main, spare], { issuedAfter: 10 });
await propose('older', null, [main], { issuedAfter: -10 });
await propose('newer', null, [main], { issuedAfter: 20 });
await propose('next_again', null, next, { issuedAfter: 30 });
await propose('after_next', 4006, [stranger], {
  generation: 2,
  issuedAfter: 630,
  signer: stranger,
});
const sixteen = Array.from({ length: 16 }, (_, index) => unusedKey(`unused-${index}`));
await propose('sixteen_keys', null, sixteen);
const wrongRequests: [number, string, Claims][] = [
  [4009, 'release_audience', { aud: releaseAudience(keySetHash(1, keySet(next))) }],
  [4010, 'another_repository', { repository_id: '1506644452' }],
  [4012, 'release_environment', { environment: source.environment }],
  [4013, 'another_workflow', { job_workflow_ref: callee }],
  [4014, 'another_workflow_commit', { job_workflow_sha: '0'.repeat(40) }],
  [4015, 'another_branch', { ref: 'refs/heads/other' }],
];
for (const [code, name, claims] of wrongRequests) await propose(name, code, next, { claims });

const vectors = {
  issuer_keys: keySet([main, spare]),
  verify: cases,
  release,
  key_sets: {
    network_passphrase: Networks.TESTNET,
    verifier,
    rotation: hex(encodeIdentity(rotation)),
    proposals,
  },
};
writeFileSync(
  new URL('../testdata/vectors.json', import.meta.url),
  `${JSON.stringify(vectors, null, 1)}\n`,
);
const codes = [...cases, ...proposals].map(({ code }) => code);
console.log(`${codes.length} cases, codes ${[...new Set(codes)].join(' ')}`);
