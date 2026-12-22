import { Problem } from './problems.ts';

interface Options {
  /** With this, the request starts something. */
  body?: Record<string, unknown>;
  /** How many requests have to be left in this hour. Live releases may use them all. */
  reserve?: number;
}

/** Asks GitHub. It returns null for what does not exist or what the token may not see. */
export async function github<T>(
  token: string | undefined,
  path: string,
  { body, reserve = 0 }: Options = {},
): Promise<T | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'nilkey-api',
        'x-github-api-version': '2026-03-10',
        ...(token && { authorization: `Bearer ${token}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5_000),
    });
    const left = Number(response.headers.get('x-ratelimit-remaining') ?? reserve);
    if (token && left < reserve) {
      throw new Problem('upstream-failed', 'GitHub: live releases need the rest of its limit');
    }
    if (response.ok) return (await response.json()) as T;
    if (response.status === 404) return null;
    throw new Problem('upstream-failed', `GitHub: it answered ${response.status}`);
  } catch (error) {
    if (error instanceof Problem) throw error;
    const { name, cause } = error as Error;
    const kind = name === 'TimeoutError' ? 'upstream-timeout' : 'upstream-failed';
    // Everyone can read this, and the message of the error can contain the token.
    throw new Problem(kind, `GitHub: ${(cause as { code?: string } | undefined)?.code ?? name}`);
  }
}
