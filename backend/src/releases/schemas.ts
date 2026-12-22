import { type Static, Type } from 'typebox';
import { Address, CommitHash, Hash, Time } from '../platform/schemas.ts';

export const ReleaseId = Type.String({
  pattern: '^[0-9]{19}-[0-9]{10}$',
  description: 'The number of the event on the network',
  examples: ['0027403059579654144-0000000001'],
});

const Argument = Type.Object({
  type: Type.Enum(['bytes', 'address', 'xdr']),
  value: Type.String({ description: 'Bytes in hex, XDR in base64' }),
});

const Check = Type.Object({
  id: Type.Union([
    Type.Literal('signature', { description: 'GitHub signed the token' }),
    Type.Literal('audience', { description: 'The token was issued for this call only' }),
    Type.Literal('identity', { description: 'The workflow is the one that the rule accepts' }),
    Type.Literal('time', { description: 'The token was valid when the ledger closed' }),
    Type.Literal('call', { description: 'The transaction ran the call that was approved' }),
  ]),
  passed: Type.Boolean(),
});

export type Release = Static<typeof Release>;
export const Release = Type.Object({
  id: ReleaseId,
  tx_hash: Hash,
  ledger: Type.Integer(),
  closed_at: Time,
  account: Address,
  rule_id: Type.Integer(),
  call: Type.Object({
    contract: Address,
    function: Type.String(),
    args: Type.Array(Argument),
  }),
  source: Type.Object(
    {
      repository: Type.String(),
      repository_id: Type.String(),
      ref: Type.String(),
      commit: CommitHash,
      workflow: Type.String(),
      environment: Type.String(),
      event: Type.String(),
      run_id: Type.String(),
      run_attempt: Type.Integer(),
      actor: Type.String(),
    },
    { description: 'The workflow run that signed the release, as its token says' },
  ),
  token: Type.Object({ key_id: Type.String(), issued_at: Time, expires_at: Time }),
  checks: Type.Array(Check, {
    description: 'What the server checked again, without the help of the contracts',
  }),
  verified: Type.Boolean({ description: 'Whether every check passed' }),
  links: Type.Object({
    transaction: Type.String(),
    run: Type.String(),
    commit: Type.String(),
  }),
});

export type ReleaseRecord = Static<typeof ReleaseRecord>;
export const ReleaseRecord = Type.Object(
  {
    network_passphrase: Type.String(),
    envelope: Type.String({ description: 'The transaction, as XDR in base64' }),
    closed_at: Type.Integer({ description: 'When the ledger closed, in seconds' }),
    event: Type.Object({
      topic: Type.Array(Type.String({ description: 'XDR in base64' })),
      value: Type.String({ description: 'XDR in base64' }),
    }),
    issuer_keys: Type.Array(Type.Object({ kid_hash: Hash, modulus: Type.String() }), {
      description: 'The keys of GitHub that the contracts trusted',
    }),
  },
  { description: 'What `inspectRelease` of the SDK needs to check the release again' },
);
