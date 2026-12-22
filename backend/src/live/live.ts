import { basename } from 'node:path/posix';
import { deployment } from '../platform/chain.ts';
import type { Sql } from '../platform/database.ts';
import { github } from '../platform/github.ts';
import { Problem } from '../platform/problems.ts';

const { repository, file, ref } = deployment.rules.demo_account.workflow;
const START = `${repository}/actions/workflows/${basename(file)}/dispatches`;
const BRANCH = ref.replace('refs/heads/', '');

export type Step = { name: string; status: string; conclusion: string | null };

/** A run in the words of GitHub. When it is over, `updated_at` says since when. */
interface Run {
  status: string;
  conclusion: string | null;
  updated_at: string;
}

export interface LiveRelease {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'timed_out';
  run_id: string | null;
  steps: Step[];
  created_at: Date;
  finished_at: Date | null;
  release_id: string | null;
  tx_hash: string | null;
  /** For how many seconds nobody can start another run. */
  cooldown: number | null;
}

export const runUrl = (runId: string) => `https://github.com/${repository}/actions/runs/${runId}`;

/** The live release with this number, or the last one. */
export async function findLiveRelease(sql: Sql, id?: string) {
  const [found] = await sql<LiveRelease[]>`
    SELECT live.*, releases.id AS release_id, releases.tx_hash,
      ceil(extract(epoch FROM live.finished_at + interval '5 minutes' - now()))::int AS cooldown
    FROM live_releases AS live LEFT JOIN releases USING (run_id)
    WHERE ${id ? sql`live.id = ${id}` : sql`true`}
    ORDER BY live.created_at DESC LIMIT 1`;
  return found;
}

/** Starts the demo workflow and returns the number of the live release, unless it is too early. */
export async function startLiveRelease(sql: Sql, token: string): Promise<string | undefined> {
  // The database lets one server through, so there is never more than one run.
  const [own] = await sql<{ id: string }[]>`
    INSERT INTO live_releases (status)
    SELECT 'queued' WHERE NOT EXISTS (
      SELECT FROM live_releases WHERE finished_at > now() - interval '5 minutes'
    )
    ON CONFLICT DO NOTHING RETURNING id`;
  if (!own) return undefined;

  try {
    const body = { ref: BRANCH };
    const run = await github<{ workflow_run_id: number }>(token, START, { body });
    if (!run) throw new Problem('upstream-failed', 'GitHub does not find the demo workflow');
    await sql`UPDATE live_releases SET run_id = ${`${run.workflow_run_id}`} WHERE id = ${own.id}`;
  } catch (error) {
    // A slow GitHub may have started the run, so others have to wait until this is forgotten.
    const isUnclear = error instanceof Problem && error.kind === 'upstream-timeout';
    if (!isUnclear) await sql`DELETE FROM live_releases WHERE id = ${own.id}`;
    throw error;
  }
  return own.id;
}

/** Asks GitHub how the run is doing that is not over yet, at most once in five seconds. */
export async function refreshLiveRelease(sql: Sql, token: string | undefined) {
  // The answer with the number of the run got lost, so nobody can follow it.
  await sql`
    DELETE FROM live_releases WHERE run_id IS NULL AND created_at < now() - interval '1 minute'`;
  const [turn] = await sql<{ id: string; run_id: string; is_late: boolean }[]>`
    UPDATE live_releases SET refreshed_at = now()
    WHERE finished_at IS NULL AND run_id IS NOT NULL
      AND refreshed_at < now() - interval '5 seconds'
    RETURNING id, run_id, created_at < now() - interval '30 minutes' AS is_late`;
  if (!turn) return;

  const { run, steps } = await readRun(token, turn.run_id).catch((error) => {
    // It has to end here at some time, also when GitHub never answers again.
    if (turn.is_late) return { run: undefined, steps: undefined };
    throw error;
  });
  const status = statusOf(run, turn.is_late);
  const isOver = status !== 'queued' && status !== 'running';
  const isDone = run?.status === 'completed';
  const end = isDone ? run.updated_at : sql`LEAST(created_at + interval '30 minutes', now())`;
  await sql`
    UPDATE live_releases
    SET status = ${status}, steps = ${steps ? sql.json(steps) : sql`steps`},
      finished_at = ${isOver ? end : null}
    WHERE id = ${turn.id} AND finished_at IS NULL`;
}

async function readRun(token: string | undefined, id: string) {
  const path = `${repository}/actions/runs/${id}`;
  const run = await github<Run>(token, path);
  // After the run, or a run that is over could have a job that is not.
  const list = await github<{ jobs: Step[] }>(token, `${path}/jobs`);
  const steps = list?.jobs.map(({ name, status, conclusion }) => ({ name, status, conclusion }));
  return { run, steps };
}

function statusOf(run: Run | null | undefined, isLate: boolean): LiveRelease['status'] {
  if (run === null) return 'failed';
  if (run?.status === 'completed') return run.conclusion === 'success' ? 'succeeded' : 'failed';
  if (isLate) return 'timed_out';
  return run?.status === 'in_progress' ? 'running' : 'queued';
}
