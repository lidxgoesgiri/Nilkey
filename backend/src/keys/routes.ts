import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { fetchIssuerKeys } from '@nilkey/sdk';
import type { rpc } from '@stellar/stellar-sdk';
import { Type } from 'typebox';
import { ask, type ChainKey, deployment, hex } from '../platform/chain.ts';
import { Problem, problems } from '../platform/problems.ts';
import { Hash, Nullable, Time } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { cached, within } from '../platform/wait.ts';

const IssuerKeys = Type.Object({
  status: Type.Enum(['in_sync', 'rotation_pending', 'rotation_needed'], {
    description: 'Whether the contract trusts exactly the keys that GitHub publishes',
  }),
  generation: Type.Integer({ description: 'Number of the key set that is active now' }),
  activates_at: Nullable(Time, { description: 'When the waiting key set can become active' }),
  keys: Type.Array(
    Type.Object({
      key_id: Nullable(Type.String(), { description: 'The contract stores only the hash of it' }),
      kid_hash: Hash,
      at_github: Type.Boolean(),
      on_chain: Type.Boolean(),
    }),
  ),
  checked_at: Time,
});

interface KeySet {
  generation: number;
  keys: ChainKey[];
  activates_at: bigint | null;
}

/** Two keys are the same only when the name and the number are. */
const nameOf = (kidHash: Uint8Array, modulus: Uint8Array) => hex(kidHash) + hex(modulus);

async function compareKeys(node: rpc.Server) {
  const [published, { value: set }] = await Promise.all([
    fetchIssuerKeys().catch((cause: Error) => {
      throw new Problem('upstream-failed', cause.message);
    }),
    ask<KeySet>(node, deployment.contracts.verifier.id, 'key_set'),
  ]);
  const atGitHub = new Map(published.map((key) => [nameOf(key.kidHash, key.modulus), key.keyId]));
  const onChain = new Set(set.keys.map((key) => nameOf(key.kid_hash, key.modulus)));
  const names = [...new Set([...atGitHub.keys(), ...onChain])].sort();
  const keys = names.map((name) => ({
    key_id: atGitHub.get(name) ?? null,
    kid_hash: name.slice(0, 64),
    at_github: atGitHub.has(name),
    on_chain: onChain.has(name),
  }));

  const isInSync = keys.every((key) => key.at_github && key.on_chain);
  const isWaiting = set.activates_at !== null;
  const outOfSync = isWaiting ? ('rotation_pending' as const) : ('rotation_needed' as const);
  return {
    status: isInSync ? ('in_sync' as const) : outOfSync,
    generation: set.generation,
    activates_at: isWaiting ? new Date(Number(set.activates_at) * 1000).toISOString() : null,
    keys,
    checked_at: new Date().toISOString(),
  };
}

export const keyRoutes: FastifyPluginAsyncTypebox<Services> = async (app, { node }) => {
  const issuerKeys = cached(60_000, () => within(8_000, compareKeys(node)));
  const schema = {
    operationId: 'getIssuerKeys',
    summary: 'The signing keys of GitHub, next to those that the contract trusts',
    response: { 200: IssuerKeys, ...problems('upstream-failed', 'upstream-timeout') },
  };
  app.get('/issuer-keys', { schema }, issuerKeys);
};
