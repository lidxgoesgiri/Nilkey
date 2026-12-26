import { useEffect, useEffectEvent, useReducer, useState } from 'react';
import { REPO_PUBLIC, REPO_URL } from './site';

const ACTIONS = `${REPO_URL.replace('github.com', 'api.github.com/repos')}/actions`;

/**
 * GitHub answers 60 questions in an hour to somebody without an account. 45 of them, ten seconds
 * apart, are enough for five minutes until the issue is there and for a run of two.
 */
const QUESTIONS = 45;
const EVERY = 10_000;
/** visitor-release.yml gives the same release to everyone who comes within this time. */
const SHARED = 300_000;

type Run = { id: number; conclusion: string | null; created_at: string };
type Job = { name: string; status: string; conclusion: string | null };

/** waiting: for the issue. sent: GitHub is done, our server has not found the release yet. shared: done before the click. */
export type Stage =
  'waiting' | 'queued' | 'build' | 'release' | 'sent' | 'done' | 'shared' | 'failed';
export type Live = {
  stage?: Stage;
  run?: string;
  /** The run started after the click. */
  mine?: boolean;
  /** The job that failed. */
  job?: string;
};

/** GitHub names the job `release` only when `build` has passed. */
function stageOf(jobs: Job[]): Pick<Live, 'stage' | 'job'> {
  const failed = jobs.find((job) => job.status === 'completed' && job.conclusion !== 'success');
  if (failed) return { stage: 'failed', job: failed.name };
  const [build, release] = ['build', 'release'].map((name) =>
    jobs.find((job) => job.name === name),
  );
  if (release?.conclusion) return { stage: 'sent' };
  if (build?.conclusion) return { stage: 'release' };
  return { stage: build?.status === 'in_progress' ? 'build' : 'queued' };
}

/** GitHub has nothing more to say about the run. */
const isOver = ({ stage }: Live) => stage === 'sent' || stage === 'failed';

const sleep = (time: number, signal: AbortSignal) =>
  new Promise<void>((done, stop) => {
    const timer = setTimeout(done, time);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      stop(signal.reason);
    });
  });

const untilSeen = (signal: AbortSignal) =>
  new Promise<void>((done) => {
    if (!document.hidden) return done();
    document.addEventListener('visibilitychange', () => done(), { once: true, signal });
  });

/**
 * Follows the newest run of our demo workflow without a token, because GitHub shows it to everyone.
 * It looks once when the page opens. `wait` is for after the click that opens the issue: from then on
 * it looks for the run that the issue starts. `landed` asks our server whether it has the release.
 */
export function useLiveRun(workflow: string, landed: (run: string) => Promise<boolean>) {
  const [live, set] = useState<Live>({});
  const [clicks, wait] = useReducer((n: number) => n + 1, 0);
  const hasLanded = useEffectEvent(landed);

  useEffect(() => {
    if (!REPO_PUBLIC) return;
    const end = new AbortController();
    const { signal } = end;
    const show = (now: Live) => signal.aborted || set(now);

    let asked = 0;
    /** Nothing when GitHub did not answer this one. It throws when there is no point in asking on. */
    async function ask<T>(path: string): Promise<T | undefined> {
      await untilSeen(signal);
      if (asked === QUESTIONS) throw new Error('enough');
      asked += 1;
      const answer = await fetch(ACTIONS + path, { cache: 'no-store', signal }).catch(() => null);
      signal.throwIfAborted();
      if (answer?.status === 403 || answer?.status === 429) throw new Error('too many questions');
      return answer?.ok ? answer.json() : undefined;
    }

    async function progressOf(run: string) {
      const answer = await ask<{ jobs: Job[] }>(`/runs/${run}/jobs`);
      return answer && stageOf(answer.jobs);
    }

    /** The run that the issue started, or one that goes on already. */
    async function find() {
      let before: number | undefined;
      for (;;) {
        const path = `/workflows/${workflow}/runs?per_page=1`;
        const newest = (await ask<{ workflow_runs: Run[] }>(path))?.workflow_runs[0];
        if (newest) {
          before ??= newest.id;
          const run = String(newest.id);
          const mine = newest.id !== before;
          // This list is late: for a while it calls a run unfinished that is over. The jobs are not.
          const now = mine || !newest.conclusion ? await progressOf(run) : undefined;
          if (now && (mine || !isOver(now))) return { ...now, run, mine };
          const passed = newest.conclusion === 'success' || now?.stage === 'sent';
          const age = Date.now() - Date.parse(newest.created_at);
          if (clicks && passed && age < SHARED && (await hasLanded(run)))
            show({ stage: 'shared', run });
        }
        if (!clicks) return;
        await sleep(EVERY, signal);
      }
    }

    async function follow() {
      if (clicks) show({ stage: 'waiting' });
      let now: (Live & { run: string }) | undefined = await find();
      if (!now) return;
      while (!isOver(now)) {
        show(now);
        await sleep(EVERY, signal);
        now = { ...now, ...(await progressOf(now.run)) };
      }

      // Our server reads testnet a few seconds later. A job can also fail after its upgrade.
      if (now.stage === 'sent') show(now);
      for (let tries = 0; tries < 6; tries += 1) {
        if (await hasLanded(now.run)) return show({ ...now, stage: 'done' });
        if (now.stage === 'failed') return show(now);
        await sleep(5000, signal);
      }
      show({});
    }

    follow().catch(() => show({}));
    return () => end.abort();
  }, [workflow, clicks]);

  return { ...live, wait };
}
