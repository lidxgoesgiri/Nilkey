import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { Problem, problems } from '../platform/problems.ts';
import { Address, Hash, Nullable, Time } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { cached, within } from '../platform/wait.ts';
import { describe, runScenario } from './run.ts';
import { scenarios } from './scenarios.ts';

const code = Type.Integer({ description: 'Error code of the contract', examples: [4013] });

const Attacks = Type.Object({
  items: Type.Array(
    Type.Object({
      id: Type.String({ examples: ['other-workflow'] }),
      title: Type.String(),
      description: Type.String(),
      token_source: Type.Enum(['github', 'derived'], {
        description: 'Whether GitHub issued the token as it is, or we changed it',
      }),
      origin_run_url: Type.String({ description: 'The workflow run that the token comes from' }),
      expected: Type.Object({ code, name: Type.String() }),
    }),
  ),
});

const AttackRun = Type.Object({
  attack_id: Type.String(),
  outcome: Type.Enum(['rejected', 'accepted']),
  error: Nullable(Type.Object({ code, name: Type.String(), message: Type.String() })),
  matches_expected: Type.Boolean(),
  verifier: Address,
  ledger: Type.Integer({ description: 'The ledger at which the contract answered' }),
  ran_at: Time,
  input: Type.Object({
    hash: Hash,
    identity: Type.String(),
    token: Type.Object({
      header: Type.Record(Type.String(), Type.Unknown()),
      claims: Type.Record(Type.String(), Type.Unknown()),
      signature: Type.String(),
    }),
  }),
});

const items = scenarios.map(({ id, title, description, source, runId, code }) => ({
  id,
  title,
  description,
  token_source: source,
  origin_run_url: `https://github.com/lidxgoesgiri/Nilkey/actions/runs/${runId}`,
  expected: { code, name: describe(code).name },
}));

export const attackRoutes: FastifyPluginAsyncTypebox<Services> = async (app, { node }) => {
  const runs = new Map(
    scenarios.map((scenario) => [
      scenario.id,
      cached(30_000, () => within(8_000, runScenario(node, scenario))),
    ]),
  );

  const list = {
    operationId: 'listAttacks',
    summary: 'Attacks to try against the contract',
    response: { 200: Attacks, ...problems() },
  };
  app.get('/attacks', { schema: list }, async () => ({ items }));

  app.post(
    '/attacks/:attack_id/runs',
    {
      config: { rateLimit: { max: 30 } },
      schema: {
        operationId: 'runAttack',
        summary: 'Shows the token of an attack to the contract on testnet',
        params: Type.Object({ attack_id: Type.String() }),
        response: {
          200: AttackRun,
          ...problems('not-found', 'upstream-failed', 'upstream-timeout'),
        },
      },
    },
    async ({ params, log }) => {
      const run = runs.get(params.attack_id);
      if (!run) throw new Problem('not-found', 'There is no such scenario');
      const result = await run();
      const { attack_id, error, matches_expected } = result;
      if (!matches_expected) log.error({ attack_id, error }, 'attack_unexpected');
      return result;
    },
  );
};
