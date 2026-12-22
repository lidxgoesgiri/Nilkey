import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { required, type Sql } from '../platform/database.ts';
import { Problem, problems } from '../platform/problems.ts';
import { Hash, Nullable, Time } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { ReleaseId } from '../releases/schemas.ts';
import type { CatchUp } from '../releases/sync.ts';
import {
  findLiveRelease,
  type LiveRelease as Live,
  refreshLiveRelease,
  runUrl,
  startLiveRelease,
} from './live.ts';

const LiveRelease = Type.Object({
  id: Type.String({ format: 'uuid' }),
  status: Type.Enum(['queued', 'running', 'succeeded', 'failed', 'timed_out']),
  created_at: Time,
  finished_at: Nullable(Time),
  run: Nullable(Type.Object({ id: Type.String(), url: Type.String() }), {
    description: 'The workflow run at GitHub, once it exists',
  }),
  steps: Type.Array(
    Type.Object({
      name: Type.String(),
      status: Type.String(),
      conclusion: Nullable(Type.String()),
    }),
    { description: 'The jobs of the run, in the words of GitHub' },
  ),
  release_id: Nullable(ReleaseId, { description: 'The release, once the network has it' }),
  tx_hash: Nullable(Hash),
});

const show = ({ run_id, ...live }: Live) => ({
  ...live,
  created_at: live.created_at.toISOString(),
  finished_at: live.finished_at?.toISOString() ?? null,
  run: run_id ? { id: run_id, url: runUrl(run_id) } : null,
});

export const liveRoutes: FastifyPluginAsyncTypebox<Services & { catchUp: CatchUp }> = async (
  app,
  { sql: database, githubToken, catchUp },
) => {
  /** When GitHub is down, everything stays as we know it. */
  const refresh = (sql: Sql) =>
    refreshLiveRelease(sql, githubToken).catch((error) => {
      app.log.warn(error, 'upstream_failed');
    });
  /** The newest state of a live release. */
  const follow = async (id?: string) => {
    const sql = required(database);
    await refresh(sql);
    const live = await findLiveRelease(sql, id);
    if (live?.status !== 'succeeded' || live.release_id) return live;
    await catchUp();
    return findLiveRelease(sql, live.id);
  };

  const start = {
    operationId: 'startLiveRelease',
    summary: 'Starts the workflow that releases the demo contract',
    response: {
      200: { ...LiveRelease, description: 'There is a run already, and this is it' },
      202: { ...LiveRelease, description: 'The run has started' },
      ...problems(
        ...(['cooldown-active', 'upstream-failed', 'upstream-timeout'] as const),
        ...(['live-releases-disabled', 'database-unavailable'] as const),
      ),
    },
  };
  app.post('/live-releases', { schema: start }, async (request, reply) => {
    const sql = required(database);
    if (!githubToken) throw new Problem('live-releases-disabled');
    // The last run may have ended while nobody looked.
    await refresh(sql);
    const own = await startLiveRelease(sql, githubToken);
    const live = await findLiveRelease(sql, own);
    if (!live) throw new Problem('upstream-failed', 'GitHub did not start the workflow');
    if (live.cooldown !== null) {
      reply.header('retry-after', Math.max(live.cooldown, 1));
      throw new Problem('cooldown-active', undefined, { last_live_release_id: live.id });
    }
    reply.header('location', `${request.url}/${live.id}`);
    return reply.status(own ? 202 : 200).send(show(live));
  });

  const response = { 200: LiveRelease, ...problems('not-found', 'database-unavailable') };
  const current = {
    operationId: 'getCurrentLiveRelease',
    summary: 'The newest live release',
    response,
  };
  app.get('/live-releases/current', { schema: current }, async () => {
    const live = await follow();
    if (!live) throw new Problem('not-found', 'Nobody has started a release yet');
    return show(live);
  });

  const one = {
    operationId: 'getLiveRelease',
    summary: 'How far a live release is',
    // The format also allows `urn:uuid:` in front, but Postgres does not.
    params: Type.Object({ id: Type.String({ format: 'uuid', maxLength: 36 }) }),
    response: { ...response, ...problems('invalid-request') },
  };
  app.get('/live-releases/:id', { schema: one }, async (request) => {
    const live = await follow(request.params.id);
    if (!live) throw new Problem('not-found', 'No live release has this number');
    return show(live);
  });
};
