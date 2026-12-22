import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startDatabase } from '../testkit/database.ts';
import { stubNetwork } from '../testkit/network.ts';
import { event, eventId, LATEST, nodeWith, txHash } from '../testkit/releases.ts';
import { testServer } from '../testkit/server.ts';

const LIVE = '/api/v1/live-releases';
/** The run of the recorded release. */
const RUN = 51_001_629_575;
const RUN_URL = `https://github.com/lidxgoesgiri/Nilkey/actions/runs/${RUN}`;

let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
}, 30_000);
afterAll(() => database.stop());
beforeEach(async () => {
  await database.sql`TRUNCATE releases, live_releases, sync_state`;
});

const server = () => testServer({ sql: database.sql, githubToken: 'test-token' });
/** As if this much time had passed. */
const pass = (seconds: number) => database.sql`
  UPDATE live_releases SET
    created_at = created_at - ${seconds} * interval '1 second',
    refreshed_at = refreshed_at - ${seconds} * interval '1 second',
    finished_at = finished_at - ${seconds} * interval '1 second'`;

interface Job {
  name: string;
  status: string;
  conclusion: string | null;
}
const job = (name: string, status: string, conclusion: string | null = null): Job => ({
  ...{ name, status, conclusion },
});

const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

/** GitHub with one run in this state. It returns the requests that it gets. */
function stubGitHub(
  run: { id?: number; status: string; conclusion?: string; updated_at?: string } = {
    status: 'queued',
  },
  jobs: Job[] = [],
  events: ReturnType<typeof event>[] = [],
) {
  const requests: string[] = [];
  stubNetwork({
    'node.test': nodeWith(events),
    'api.github.com': (body, url, init) => {
      const { authorization } = init.headers as Record<string, string>;
      if (authorization !== 'Bearer test-token') return new Response('', { status: 401 });
      const sent = body ? ` ${JSON.stringify(body)}` : '';
      requests.push(`${init.method} ${url.pathname}${sent}`);
      if (url.pathname.endsWith('/dispatches')) return { workflow_run_id: run.id ?? RUN };
      if (url.pathname.endsWith('/jobs')) return { jobs };
      return { conclusion: null, updated_at: secondsAgo(0), ...run };
    },
  });
  return requests;
}

const START =
  'POST /repos/lidxgoesgiri/Nilkey/actions/workflows/demo-release.yml/dispatches {"ref":"main"}';

test('starts a workflow run', async () => {
  const requests = stubGitHub();
  const response = await server().inject({ method: 'POST', url: LIVE });
  expect(response.statusCode).toBe(202);
  const live = response.json();
  expect(live).toEqual({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    status: 'queued',
    created_at: expect.any(String),
    finished_at: null,
    run: { id: `${RUN}`, url: RUN_URL },
    steps: [],
    release_id: null,
    tx_hash: null,
  });
  expect(response.headers.location).toBe(`${LIVE}/${live.id}`);
  expect(requests).toEqual([START]);
});

test('lets everyone follow the same run while there is one', async () => {
  const requests = stubGitHub();
  const app = server();
  const start = () => app.inject({ method: 'POST', url: LIVE });
  const both = await Promise.all([start(), start()]);
  const third = await start();
  expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([200, 202]);
  expect(third.statusCode).toBe(200);
  expect(new Set([...both, third].map((response) => response.json().id)).size).toBe(1);
  expect(third.headers.location).toBe(`${LIVE}/${third.json().id}`);
  expect(requests).toEqual([START]);
});

test('follows the run up to its transaction', async () => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  const follow = async () => (await app.inject(`${LIVE}/${id}`)).json();

  await pass(6);
  const building = [job('build', 'in_progress')];
  stubGitHub({ status: 'in_progress' }, building);
  expect(await follow()).toMatchObject({ status: 'running', steps: building, finished_at: null });

  await pass(6);
  const done = [job('build', 'completed', 'success'), job('release', 'completed', 'success')];
  stubGitHub({ status: 'completed', conclusion: 'success' }, done, [event(1)]);
  const finished = await follow();
  expect(finished).toMatchObject({
    ...{ status: 'succeeded', steps: done, finished_at: expect.any(String) },
    ...{ release_id: eventId(1), tx_hash: txHash(1) },
  });
  expect(await follow()).toEqual(finished);
  expect((await app.inject(`${LIVE}/current`)).json()).toEqual(finished);
});

test('adds the transaction later when the node is behind', async () => {
  stubGitHub();
  const { id } = (await server().inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  const succeeded = { status: 'completed', conclusion: 'success' };
  stubGitHub(succeeded);
  const early = (await server().inject(`${LIVE}/${id}`)).json();
  expect(early).toMatchObject({ status: 'succeeded', release_id: null, tx_hash: null });

  const requests = stubGitHub(succeeded, [], [event(1, LATEST + 1)]);
  const later = (await server().inject(`${LIVE}/${id}`)).json();
  expect(later).toMatchObject({ status: 'succeeded', tx_hash: txHash(1) });
  expect(requests).toEqual([]);
});

test('asks GitHub at most once in five seconds', async () => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  const requests = stubGitHub({ status: 'in_progress' });
  await Promise.all([1, 2, 3].map(() => app.inject(`${LIVE}/${id}`)));
  await app.inject(`${LIVE}/current`);
  const run = `/repos/lidxgoesgiri/Nilkey/actions/runs/${RUN}`;
  expect(requests.sort()).toEqual([`GET ${run}`, `GET ${run}/jobs`]);
});

test.each([
  ['failure', { status: 'completed', conclusion: 'failure' }],
  ['cancellation', { status: 'completed', conclusion: 'cancelled' }],
])('ends with the %s of the run', async (_, run) => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  stubGitHub(run);
  const live = (await app.inject(`${LIVE}/${id}`)).json();
  expect(live).toMatchObject({ status: 'failed', finished_at: expect.any(String), tx_hash: null });
});

test.each([
  ['the run goes on', { status: 'in_progress', updated_at: secondsAgo(3_590), jobs: [] }],
  ['GitHub refuses to answer', undefined],
])('gives up after half an hour when %s', async (_, answer) => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(3_600);
  stubNetwork({ 'api.github.com': () => answer ?? new Response('', { status: 401 }) });
  const live = (await app.inject(`${LIVE}/${id}`)).json();
  expect(live.status).toBe('timed_out');
  expect(Date.parse(live.finished_at) - Date.parse(live.created_at)).toBe(30 * 60_000);
});

test('shows how every job of a run ended', async () => {
  stubGitHub();
  const { id } = (await server().inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  let jobs = [job('release', 'in_progress')];
  stubNetwork({
    'node.test': nodeWith([]),
    'api.github.com': async (_, { pathname }) => {
      if (pathname.endsWith('/jobs')) return { jobs };
      // The run ends while GitHub answers.
      await Promise.resolve();
      jobs = [job('release', 'completed', 'success')];
      return { status: 'completed', conclusion: 'success', updated_at: secondsAgo(0) };
    },
  });
  const live = (await server().inject(`${LIVE}/${id}`)).json();
  expect(live).toMatchObject({ status: 'succeeded', steps: jobs });
});

test('gives up on a run that somebody deleted', async () => {
  stubGitHub();
  const { id } = (await server().inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  stubNetwork({ 'api.github.com': () => new Response('', { status: 404 }) });
  expect((await server().inject(`${LIVE}/${id}`)).json()).toMatchObject({ status: 'failed' });
});

test('keeps the end of a run when an older answer arrives late', async () => {
  stubGitHub();
  const { id } = (await server().inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  stubNetwork({
    'node.test': nodeWith([]),
    'api.github.com': async () => {
      // Another server was faster.
      await database.sql`UPDATE live_releases SET status = 'succeeded', finished_at = now()`;
      return { status: 'in_progress', conclusion: null, jobs: [] };
    },
  });
  expect((await server().inject(`${LIVE}/${id}`)).json()).toMatchObject({ status: 'succeeded' });
});

test('waits five minutes before the next run', async () => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  const requests = stubGitHub({ status: 'completed', conclusion: 'success' });
  await app.inject(`${LIVE}/${id}`);
  requests.length = 0;

  await pass(60);
  const refused = await app.inject({ method: 'POST', url: LIVE });
  expect(refused.statusCode).toBe(429);
  expect(Number(refused.headers['retry-after'])).toBeGreaterThan(230);
  expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(240);
  expect(refused.json()).toMatchObject({
    type: '/problems/cooldown-active',
    last_live_release_id: id,
  });
  expect(requests).toEqual([]);

  await pass(240);
  stubGitHub({ id: RUN + 1, status: 'queued' });
  const next = await app.inject({ method: 'POST', url: LIVE });
  expect(next.statusCode).toBe(202);
  expect(next.json().id).not.toBe(id);
});

test('counts the five minutes from the end of the run, also when nobody looked', async () => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(3_600);
  const updated_at = secondsAgo(3_500);
  stubGitHub({ id: RUN + 1, status: 'completed', conclusion: 'success', updated_at });
  const next = await app.inject({ method: 'POST', url: LIVE });
  expect(next.statusCode).toBe(202);
  expect(next.json().run.id).toBe(`${RUN + 1}`);
  const last = (await app.inject(`${LIVE}/${id}`)).json();
  expect(last).toMatchObject({ status: 'succeeded', finished_at: updated_at });
});

test('can start again after GitHub refused to', async () => {
  stubNetwork({ 'api.github.com': () => new Response('', { status: 403 }) });
  const app = server();
  const refused = await app.inject({ method: 'POST', url: LIVE });
  expect(refused.statusCode).toBe(502);
  expect(refused.json()).toMatchObject({ type: '/problems/upstream-failed' });

  stubGitHub();
  expect((await app.inject({ method: 'POST', url: LIVE })).statusCode).toBe(202);
});

test('forgets a start that nobody finished', async () => {
  // The server stopped between its note and the answer of GitHub.
  await database.sql`INSERT INTO live_releases DEFAULT VALUES`;
  stubGitHub();
  const app = server();
  const early = await app.inject({ method: 'POST', url: LIVE });
  expect(early.statusCode).toBe(200);
  expect(early.json()).toMatchObject({ status: 'queued', run: null });

  await pass(61);
  expect((await app.inject(`${LIVE}/current`)).statusCode).toBe(404);
  expect((await app.inject(`${LIVE}/${early.json().id}`)).statusCode).toBe(404);
  const late = await app.inject({ method: 'POST', url: LIVE });
  expect(late.statusCode).toBe(202);
  expect(late.json().run.id).toBe(`${RUN}`);
});

test('does not start a second run when GitHub is slow to confirm the first', async () => {
  let starts = 0;
  stubNetwork({
    'api.github.com': () => {
      starts++;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    },
  });
  const app = server();
  const first = await app.inject({ method: 'POST', url: LIVE });
  expect(first.statusCode).toBe(504);
  const second = await app.inject({ method: 'POST', url: LIVE });
  expect(second.statusCode).toBe(200);
  expect(second.json()).toMatchObject({ status: 'queued', run: null });
  expect(starts).toBe(1);
});

test('does not show its token, not even a damaged one', async () => {
  stubGitHub();
  const app = testServer({ sql: database.sql, githubToken: 'secret\ntoken' });
  const response = await app.inject({ method: 'POST', url: LIVE });
  expect(response.statusCode).toBe(502);
  expect(response.body).not.toContain('secret');
});

test('shows the last state while GitHub is down', async () => {
  stubGitHub();
  const app = server();
  const { id } = (await app.inject({ method: 'POST', url: LIVE })).json();
  await pass(6);
  stubGitHub({ status: 'in_progress' }, [job('build', 'in_progress')]);
  const live = (await app.inject(`${LIVE}/${id}`)).json();
  expect(live.status).toBe('running');

  await pass(6);
  stubNetwork({ 'api.github.com': () => new Response('', { status: 503 }) });
  const response = await app.inject(`${LIVE}/${id}`);
  expect(response.statusCode).toBe(200);
  // `pass` moved the start of the run.
  expect(response.json()).toEqual({ ...live, created_at: expect.any(String) });
});

test('needs a token for GitHub', async () => {
  const app = testServer({ sql: database.sql });
  const response = await app.inject({ method: 'POST', url: LIVE });
  expect(response.statusCode).toBe(503);
  expect(response.json()).toMatchObject({ type: '/problems/live-releases-disabled' });
  expect((await app.inject('/api/v1/health')).json().live_releases_enabled).toBe(false);
  expect((await server().inject('/api/v1/health')).json().live_releases_enabled).toBe(true);
});

test.each([
  [`${LIVE}/current`, 404],
  [`${LIVE}/7f0c4d1e-6d1c-4c0e-9d55-0f6e3a1b2c3d`, 404],
  [`${LIVE}/1`, 400],
  [`${LIVE}/urn:uuid:7f0c4d1e-6d1c-4c0e-9d55-0f6e3a1b2c3d`, 400],
])('answers %s with %i when there was no run', async (url, status) => {
  expect((await server().inject(url)).statusCode).toBe(status);
});
