import { useEffect, useEffectEvent, useState } from 'react';
import type { Release } from './api';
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
  /** The job that failed. */
  job?: string;
  /** What our server has about the run in the end. */
  release?: Release;
};
type Server = {
  /** Reads the contract and its releases. Nothing when one of the two did not answer. */
  read: () => Promise<Release[] | undefined>;
  /** Reads both from the start, and says so on the page when one fails. */
  again: () => void;
};

/** GitHub names the job `release` only when `build` is over. */
function stageOf(jobs: Job[]): Pick<Live, 'stage' | 'job'> {
  const failed = jobs.find(
    ({ conclusion }) => conclusion && conclusion !== 'success' && conclusion !== 'skipped',
  );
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
 * It looks once when the page opens, and once when somebody comes back to its tab. `wait` is for after
 * the click that opens the issue: from then on it looks for the run that the issue starts.
 */
export function useLiveRun(workflow: string, server: Server) {
  const [live, set] = useState<Live>({});
  const [look, start] = useState({ clicked: false });
  const read = useEffectEvent(server.read);
  const again = useEffectEvent(server.again);

  useEffect(() => {
    if (!REPO_PUBLIC) return;
    const { clicked } = look;
    const end = new AbortController();
    const { signal } = end;
    let shown = false;
    const show = (now: Live) => {
      if (signal.aborted) return;
      shown = true;
      set(now);
    };

    let asked = 0;
    /** Nothing when GitHub did not answer this one. It throws when there is no point in asking on. */
    async function ask<T>(path: string): Promise<T | undefined> {
      await untilSeen(signal);
      if (asked === QUESTIONS) throw new Error('enough');
      asked += 1;
      const answer = await fetch(ACTIONS + path, { cache: 'no-store', signal })
        .then(async (one) => ({ status: one.status, body: one.ok ? await one.json() : undefined }))
        .catch(() => undefined);
      signal.throwIfAborted();
      if (answer?.status === 403 || answer?.status === 429) throw new Error('too many questions');
      return answer?.body;
    }

    /** Asks until GitHub answers. */
    async function progressOf(run: string) {
      for (;;) {
        const answer = await ask<{ jobs: Job[] }>(`/runs/${run}/jobs`);
        if (answer) return { run, ...stageOf(answer.jobs) };
        await sleep(EVERY, signal);
      }
    }

    const releaseOf = async (run: string) =>
      (await read())?.find(({ source }) => source.run_id === run);

    /** A run that goes on, or after the click a new one. */
    async function find() {
      let before: number | undefined;
      for (;;) {
        const path = `/workflows/${workflow}/runs?per_page=1`;
        const newest = (await ask<{ workflow_runs: Run[] }>(path))?.workflow_runs[0];
        if (newest) {
          before ??= newest.id;
          const run = String(newest.id);
          const isNew = newest.id > before;
          // This list is late: for a while it calls a run unfinished that is over. The jobs are not.
          const now = isNew || !newest.conclusion ? await progressOf(run) : undefined;
          if (now && (isNew || !isOver(now))) return now;
          const passed = now ? now.stage === 'sent' : newest.conclusion === 'success';
          const age = Date.now() - Date.parse(newest.created_at);
          const release = clicked && passed && age < SHARED ? await releaseOf(run) : undefined;
          if (release) show({ stage: 'shared', run, release });
        }
        if (!clicked) return;
        await sleep(EVERY, signal);
      }
    }

    async function follow() {
      if (clicked) show({ stage: 'waiting' });
      let now = await find();
      if (!now) return;
      while (!isOver(now)) {
        show(now);
        await sleep(EVERY, signal);
        now = await progressOf(now.run);
      }

      // Our server reads testnet a few seconds later. A job can also fail after its upgrade.
      if (now.stage === 'sent') show(now);
      for (let tries = 0; tries < 6; tries += 1) {
        const release = await releaseOf(now.run);
        if (release) return show({ stage: 'done', run: now.run, release });
        if (now.stage === 'failed') return show(now);
        await sleep(5000, signal);
      }
      throw new Error('no such release');
    }

    follow().catch(() => {
      if (signal.aborted || !shown) return;
      // The run may be over by now, so what the page read before it can be old
      set({});
      again();
    });
    return () => end.abort();
  }, [workflow, look]);

  const comeBack = useEffectEvent(() => {
    if (document.hidden || live.stage) return;
    server.read();
    start({ clicked: false });
  });
  useEffect(() => {
    const changed = () => comeBack();
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  return { ...live, wait: () => start({ clicked: true }) };
}
