import { Problem } from './problems.ts';

/** Asks another service for JSON. It returns null for what that service does not know. */
export async function fetchJson<T>(
  service: string,
  url: string,
  init: RequestInit = {},
  check?: (headers: Headers) => void,
): Promise<T | null> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) });
    check?.(response.headers);
    if (response.ok) return (await response.json()) as T;
    if (response.status === 404) return null;
    throw new Problem('upstream-failed', `${service}: it answered ${response.status}`);
  } catch (error) {
    if (error instanceof Problem) throw error;
    const { name, cause } = error as Error;
    const kind = name === 'TimeoutError' ? 'upstream-timeout' : 'upstream-failed';
    // Everyone can read this, and the message of the error can contain a token.
    const reason = (cause as { code?: string } | undefined)?.code ?? name;
    throw new Problem(kind, `${service}: ${reason}`);
  }
}
