import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { findTransaction } from '../platform/chain.ts';
import { required } from '../platform/database.ts';
import { Problem, problems } from '../platform/problems.ts';
import { Nullable } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { inspect, readIssuerKeys } from './inspect.ts';
import { Release, ReleaseId, ReleaseRecord } from './schemas.ts';
import { type CatchUp, readSyncState } from './sync.ts';

const Releases = Type.Object({
  items: Type.Array(Release),
  next_cursor: Nullable(ReleaseId, { description: 'Pass it as `cursor` to get older releases' }),
  sync: Type.Object({
    last_ledger: Nullable(Type.Integer(), { description: 'Up to where the network was read' }),
    stale: Type.Boolean({ description: 'Whether the newest releases may be missing' }),
  }),
});

const PAGE_SIZE = 20;
const TransactionHash = Type.String({ pattern: '^[0-9a-f]{64}$' });
const Query = Type.Object({
  account: Type.Optional(Type.String({ pattern: '^C[A-Z2-7]{55}$' })),
  run_id: Type.Optional(Type.String({ pattern: '^[1-9][0-9]{0,19}$' })),
  tx_hash: Type.Optional(TransactionHash),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: PAGE_SIZE })),
  cursor: Type.Optional(ReleaseId),
});

export const releaseRoutes: FastifyPluginAsyncTypebox<Services & { catchUp: CatchUp }> = async (
  app,
  { node, sql: database, catchUp },
) => {
  const list = {
    operationId: 'listReleases',
    summary: 'Releases that a workflow run signed, the newest first',
    querystring: Query,
    response: { 200: Releases, ...problems('invalid-request', 'database-unavailable') },
  };
  app.get('/releases', { schema: list }, async (request) => {
    const sql = required(database);
    const { account, run_id, tx_hash, limit = PAGE_SIZE, cursor } = request.query;
    const isFresh = await catchUp();
    const where = sql`and`.join([
      sql`true`,
      account && sql`account = ${account}`,
      run_id && sql`run_id = ${run_id}`,
      tx_hash && sql`tx_hash = ${tx_hash}`,
      cursor && sql`id < ${cursor}`,
    ]);
    const [rows, { last_ledger }] = await Promise.all([
      sql<{ details: Release }[]>`
        SELECT details FROM releases WHERE ${where} ORDER BY id DESC LIMIT ${limit + 1}`,
      readSyncState(sql),
    ]);
    const items = rows.slice(0, limit).map(({ details }) => details);
    return {
      items,
      next_cursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null,
      sync: { last_ledger, stale: !isFresh },
    };
  });

  const one = {
    operationId: 'getRelease',
    summary: 'A release, with everything that you need to check it again',
    params: Type.Object({ id: ReleaseId }),
    response: {
      200: Type.Object({ ...Release.properties, record: ReleaseRecord }),
      ...problems('invalid-request', 'not-found', 'database-unavailable'),
    },
  };
  app.get('/releases/:id', { schema: one }, async (request) => {
    const [row] = await required(database)<{ details: Release; record: ReleaseRecord }[]>`
      SELECT details, record FROM releases WHERE id = ${request.params.id}`;
    if (!row) throw new Problem('not-found', 'No release has this number');
    return { ...row.details, record: row.record };
  });

  const { id: _, ...inspected } = Release.properties;
  const any = {
    operationId: 'inspectTransaction',
    summary: 'Checks a release of any contract on testnet again',
    description: 'Also of an account that is not on the list. The server stores nothing.',
    params: Type.Object({ tx_hash: TransactionHash }),
    response: {
      200: Type.Object(inspected),
      ...problems('invalid-request', 'not-found', 'not-a-release'),
      ...problems('upstream-failed', 'upstream-timeout'),
    },
  };
  app.get('/inspections/:tx_hash', { schema: any }, async (request) => {
    const { tx_hash: txHash } = request.params;
    const found = await findTransaction(txHash);
    if (!found) throw new Problem('not-found', 'Testnet has no transaction with this hash');
    if (!found.successful) throw new Problem('not-a-release', 'The network refused it');
    const { ledger, envelope_xdr: envelope } = found;
    const closedAt = Date.parse(found.created_at) / 1000;
    const keys = await readIssuerKeys(node);
    return inspect({ txHash, ledger, closedAt, envelope }, keys).catch((error: Error) => {
      throw new Problem('not-a-release', error.message);
    });
  });
};
