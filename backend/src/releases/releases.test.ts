import { Networks, xdr } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import deployment from '../../../contracts/deployments/testnet.json' with { type: 'json' };
import { address } from '../../../sdk/src/node-answers.ts';
import recorded from '../../../testdata/releases/github.json' with { type: 'json' };
import { connect } from '../platform/database.ts';
import { startDatabase } from '../testkit/database.ts';
import { ignoreNextRequest, stubNetwork } from '../testkit/network.ts';
import { cursorAt, event, eventId, LATEST, nodeWith, txHash } from '../testkit/releases.ts';
import { testServer } from '../testkit/server.ts';

const { policy, demo_account, demo_app, arena_account, verifier } = deployment.contracts;

let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
}, 30_000);
afterAll(() => database.stop());
beforeEach(async () => {
  await database.sql`TRUNCATE releases, sync_state`;
});

const server = () => testServer({ sql: database.sql });
const list = async (query = '', app = server()) => {
  const response = await app.inject(`/api/v1/releases${query}`);
  expect(response.statusCode).toBe(200);
  return response.json();
};
const ids = ({ items }: { items: { id: string }[] }) => items.map(({ id }) => id);

/** Lets the server talk to a node with these events, and returns what it asks for. */
function stubNode(
  events: ReturnType<typeof event>[],
  options: { oldestLedger?: number; finds?: (hash: string) => boolean } = {},
) {
  const requests: unknown[] = [];
  stubNetwork({ 'node.test': nodeWith(events, { ...options, requests }) });
  return requests;
}
const missedLedgers = async () => {
  const { sync } = (await server().inject('/api/v1/health')).json();
  return sync.missed_ledgers;
};

test('shows who approved a release, and what it did', async () => {
  const requests = stubNode([event(1)]);
  const repository = 'https://github.com/lidxgoesgiri/Nilkey';
  expect(await list()).toEqual({
    items: [
      {
        id: eventId(1),
        tx_hash: txHash(1),
        ledger: policy.ledger + 1,
        closed_at: '2026-12-23T09:23:03.000Z',
        account: demo_account.id,
        rule_id: 1,
        call: {
          contract: demo_app.id,
          function: 'upgrade',
          args: [
            { type: 'bytes', value: expect.stringMatching(/^dfb6f720[0-9a-f]{56}$/) },
            { type: 'address', value: demo_account.id },
          ],
        },
        source: {
          repository: 'lidxgoesgiri/Nilkey',
          repository_id: '1506644451',
          ref: 'refs/heads/main',
          commit: expect.stringMatching(/^[0-9a-f]{40}$/),
          workflow: 'lidxgoesgiri/Nilkey/.github/workflows/demo-release.yml',
          environment: 'testnet-release',
          event: expect.any(String),
          run_id: '51296768141',
          run_attempt: 1,
          actor: 'lidxgoesgiri',
        },
        token: {
          key_id: '38826b17-6a30-5f9b-b169-8beb8202f723',
          issued_at: '2026-12-23T09:23:00.000Z',
          expires_at: '2026-12-23T09:28:00.000Z',
        },
        checks: ['signature', 'audience', 'identity', 'time', 'call'].map((id) => ({
          id,
          passed: true,
        })),
        verified: true,
        links: {
          transaction: `https://stellar.expert/explorer/testnet/tx/${txHash(1)}`,
          run: `${repository}/actions/runs/51296768141`,
          commit: expect.stringContaining(`${repository}/commit/`),
        },
      },
    ],
    next_cursor: null,
    sync: { last_ledger: LATEST, stale: false },
  });

  // Anyone can make the policy report a release of their own account.
  const authorized = xdr.ScVal.scvSymbol('release_authorized').toXdr('base64');
  const topics = [demo_account, arena_account].map(({ id }) => [
    authorized,
    address(id).toXdr('base64'),
    '*',
  ]);
  expect(requests[0]).toMatchObject({
    startLedger: policy.ledger,
    filters: [{ type: 'contract', contractIds: [policy.id], topics }],
  });
});

test('hands out the record with which anyone can check a release', async () => {
  stubNode([event(1)]);
  const app = server();
  await list('', app);
  const response = await app.inject(`/api/v1/releases/${eventId(1)}`);
  expect(response.statusCode).toBe(200);
  const { record, ...release } = response.json();
  expect(release).toMatchObject({ id: eventId(1), verified: true });
  const { event: recordedEvent, envelope, closed_at, issuer_keys } = recorded;
  expect(record).toEqual({
    network_passphrase: Networks.TESTNET,
    envelope,
    closed_at,
    event: { topic: recordedEvent.topic, value: recordedEvent.value },
    issuer_keys: expect.arrayContaining(
      issuer_keys.map(({ kid_hash, modulus }) => ({ kid_hash, modulus })),
    ),
  });
});

test('marks a release that does not pass its own checks', async () => {
  const late = { ...event(1), ledgerClosedAt: new Date(recorded.closed_at * 1000 + 600_000) };
  stubNode([{ ...late, ledgerClosedAt: late.ledgerClosedAt.toISOString() }]);
  const { items } = await list();
  expect(items).toHaveLength(1);
  expect(items[0].verified).toBe(false);
  expect(items[0].checks).toContainEqual({ id: 'time', passed: false });
});

test('lists the newest releases first, page by page', async () => {
  stubNode([event(1), event(2), event(3)]);
  const app = server();
  const first = await list('?limit=2', app);
  expect(ids(first)).toEqual([eventId(3), eventId(2)]);
  const second = await list(`?limit=2&cursor=${first.next_cursor}`, app);
  expect(ids(second)).toEqual([eventId(1)]);
  expect(second.next_cursor).toBeNull();
});

test('finds releases by account, workflow run and transaction', async () => {
  stubNode([event(1), event(2)]);
  const app = server();
  expect(ids(await list(`?account=${demo_account.id}`, app))).toEqual([eventId(2), eventId(1)]);
  expect(ids(await list(`?account=${arena_account.id}`, app))).toEqual([]);
  expect(ids(await list('?run_id=51296768141', app))).toEqual([eventId(2), eventId(1)]);
  expect(ids(await list('?run_id=1', app))).toEqual([]);
  expect(ids(await list(`?tx_hash=${txHash(1)}`, app))).toEqual([eventId(1)]);
});

test('reads every page that the node has, and then goes on from there', async () => {
  const requests = stubNode([event(1), event(2, LATEST)]);
  expect(ids(await list())).toEqual([eventId(2), eventId(1)]);
  expect(requests).toHaveLength(2);

  const later = stubNode([event(1), event(2, LATEST), event(3, LATEST + 1)]);
  expect(ids(await list())).toEqual([eventId(3), eventId(2), eventId(1)]);
  expect(later).toHaveLength(1);
});

test('counts the ledgers that the node had already forgotten', async () => {
  const oldestLedger = policy.ledger + 500;
  const requests = stubNode([], { oldestLedger });
  const app = server();
  await list('', app);
  const start = oldestLedger + 10;
  expect(requests[0]).toMatchObject({ startLedger: start });
  const { sync } = (await app.inject('/api/v1/health')).json();
  expect(sync).toEqual({
    last_ledger: LATEST,
    synced_at: expect.any(String),
    missed_ledgers: start - policy.ledger,
  });
});

test('goes on after a break that is longer than the memory of the node', async () => {
  stubNode([]);
  await list();
  const oldestLedger = LATEST + 40;
  stubNode([event(1, LATEST + 60)], { oldestLedger });
  const { items, sync } = await list();
  expect(ids({ items })).toEqual([eventId(1)]);
  expect(sync).toEqual({ last_ledger: LATEST + 60, stale: false });
  expect(await missedLedgers()).toBe(oldestLedger + 10 - (LATEST + 1));
});

test('lets two servers read at the same time', async () => {
  const oldestLedger = policy.ledger + 500;
  stubNode([event(1, policy.ledger + 700), event(2, LATEST)], { oldestLedger });
  for (const { items, sync } of await Promise.all([list(), list()])) {
    expect(ids({ items })).toEqual([eventId(2), eventId(1)]);
    expect(sync).toEqual({ last_ledger: LATEST, stale: false });
  }
  expect(await missedLedgers()).toBe(510);
});

test('keeps what it has read when a release after that fails', async () => {
  const events = Array.from({ length: 25 }, (_, index) => event(index + 1));
  stubNode(events, { finds: (hash) => hash !== txHash(12) });
  const first = await list('?limit=50');
  expect(first.items).toHaveLength(10);
  expect(first.sync.stale).toBe(true);
  stubNode(events);
  const second = await list('?limit=50');
  expect(second.items).toHaveLength(25);
  expect(second.sync).toEqual({ last_ledger: LATEST, stale: false });
});

test('starts from the beginning for a new deployment', async () => {
  // The database has already served contracts that were deployed before.
  await database.sql`
    INSERT INTO sync_state (policy, cursor, synced_at, missed_ledgers)
    VALUES (${verifier.id}, ${cursorAt(LATEST)}, now(), 7)`;
  stubNode([event(1)]);
  expect(ids(await list())).toEqual([eventId(1)]);
  expect(await missedLedgers()).toBe(0);
});

test('comes back for a release whose transaction the node cannot find yet', async () => {
  stubNode([event(1)], { finds: () => false });
  expect(await list()).toMatchObject({ items: [], sync: { last_ledger: null, stale: true } });
  stubNode([event(1)]);
  expect(ids(await list())).toEqual([eventId(1)]);
});

test('skips an event without a readable release', async () => {
  const broken = {
    ...event(1),
    topic: [
      recorded.event.topic[0] ?? '',
      address(verifier.id).toXdr('base64'),
      recorded.event.topic[2] ?? '',
    ],
  };
  stubNode([broken, event(2)]);
  expect(ids(await list())).toEqual([eventId(2)]);
});

test('shows what it has while the node is down', async () => {
  stubNode([event(1)]);
  await list();
  stubNetwork({ 'node.test': () => new Response('down', { status: 503 }) });
  const { items, sync } = await list();
  expect(items).toHaveLength(1);
  expect(sync).toEqual({ last_ledger: LATEST, stale: true });
});

test('has all releases although the node leaves a request without an answer', async () => {
  stubNode([event(1)]);
  ignoreNextRequest();
  const { items, sync } = await list();
  expect(items).toHaveLength(1);
  expect(sync).toEqual({ last_ledger: LATEST, stale: false });
});

test('does not wait long for a slow node', async () => {
  stubNode([event(1)]);
  const app = server();
  await list('', app);
  stubNetwork({ 'node.test': () => new Promise(() => {}) });
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
  const started = performance.now();
  const { sync } = await list('', app);
  vi.useRealTimers();
  expect(sync.stale).toBe(true);
  expect(performance.now() - started).toBeLessThan(5_000);
}, 10_000);

test.each([
  '/api/v1/releases?limit=0',
  '/api/v1/releases?limit=51',
  '/api/v1/releases?cursor=x',
  '/api/v1/releases?account=G',
  '/api/v1/releases?run_id=abc',
  '/api/v1/releases?tx_hash=12',
  '/api/v1/releases/1',
])('refuses %s', async (url) => {
  const response = await server().inject(url);
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ type: '/problems/invalid-request' });
});

test('knows no release with this number', async () => {
  const response = await server().inject(`/api/v1/releases/${eventId(9)}`);
  expect(response.statusCode).toBe(404);
});

test('says that there is no database', async () => {
  const nowhere = connect('postgres://nobody@127.0.0.1:1/none');
  for (const app of [testServer(), testServer({ sql: nowhere })]) {
    const response = await app.inject('/api/v1/releases');
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ type: '/problems/database-unavailable' });
  }
});
