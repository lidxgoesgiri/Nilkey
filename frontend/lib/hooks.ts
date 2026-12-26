import { useCallback, useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { type Answer, ask } from './api';

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs `then` once, as soon as enough of `target` is on screen. Returns the way to stop. */
export function whenSeen(target: Element, then: () => void, options?: IntersectionObserverInit) {
  const watch = new IntersectionObserver((entries) => {
    // One call can bring an old entry and a new one. The last one says how it is now.
    if (!entries.at(-1)?.isIntersecting) return;
    watch.disconnect();
    then();
  }, options);
  watch.observe(target);
  return () => watch.disconnect();
}

/** The server and the first render use `first`. */
export function useMedia(query: string, first: boolean) {
  return useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
    () => first,
  );
}

/** True when somebody has waited for five seconds, until the end of the wait. */
export function useLate(waiting: boolean) {
  const [late, set] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => set(true), 5000);
    return () => {
      clearTimeout(timer);
      set(false);
    };
  }, [waiting]);
  return waiting && late;
}

/** Calls `then` when the server listens again or the connection is back. */
export function useRetry(problem: Answer<unknown>['problem'], then: () => void) {
  useEffect(() => {
    if (problem?.kind === 'offline') {
      addEventListener('online', then, { once: true });
      return () => removeEventListener('online', then);
    }
    if (!problem?.until) return;
    const timer = setTimeout(then, problem.until - Date.now());
    return () => clearTimeout(timer);
  }, [problem, then]);
}

/** Reads one path of the API. No path: nothing to read. `late` after five seconds without an answer. */
export function useRead<T>(path: string | null) {
  const [answer, set] = useState<Partial<Answer<T>> & { late?: boolean }>({});
  const [turn, again] = useReducer((n: number) => n + 1, 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new turn reads again
  useEffect(() => {
    if (!path) return;
    let current = true;
    const late = setTimeout(() => set((was) => ({ ...was, late: true })), 5000);
    set({});
    ask<T>(path).then((now) => {
      clearTimeout(late);
      if (current) set(now);
    });
    return () => {
      current = false;
      clearTimeout(late);
    };
  }, [path, turn]);
  useRetry(answer.problem, again);
  /** Reads it again, and keeps the old answer until there is a new one. */
  const refresh = useCallback(async () => {
    if (!path) return;
    const now = await ask<T>(path);
    if (now.data) set(now);
    return now.data;
  }, [path]);
  return { ...answer, again, refresh };
}
