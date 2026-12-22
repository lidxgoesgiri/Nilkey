import { Problem } from './problems.ts';

/** Shares one answer between everyone who asks within `ms`. It does not keep a failure. */
export function cached<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  let until = 0;
  return () => {
    if (answer && Date.now() < until) return answer;
    const loading = load();
    loading.catch(() => {
      if (answer === loading) answer = undefined;
    });
    until = Date.now() + ms;
    answer = loading;
    return loading;
  };
}

/** Gives up on work that takes longer than this. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Problem('upstream-timeout')), ms);
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}
