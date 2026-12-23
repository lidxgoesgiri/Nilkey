import { fetchJson } from './http.ts';
import { Problem } from './problems.ts';

interface Options {
  /** With this, the request starts something. */
  body?: Record<string, unknown>;
  /** How many requests have to be left in this hour. Live releases may use them all. */
  reserve?: number;
}

/** Asks GitHub. It returns null for what does not exist or what the token may not see. */
export function github<T>(
  token: string | undefined,
  path: string,
  { body, reserve = 0 }: Options = {},
): Promise<T | null> {
  const init = {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'nilkey-api',
      'x-github-api-version': '2026-03-10',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    ...(body && { body: JSON.stringify(body) }),
  };
  return fetchJson<T>('GitHub', `https://api.github.com/repos/${path}`, init, (headers) => {
    const left = Number(headers.get('x-ratelimit-remaining') ?? reserve);
    if (token && left < reserve) {
      throw new Problem('upstream-failed', 'GitHub: live releases need the rest of its limit');
    }
  });
}
