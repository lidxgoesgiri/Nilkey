import { appendFileSync } from 'node:fs';
import { NilkeyError, type TokenSource } from '@nilkey/sdk';

/** The variables that GitHub sets for an action, as far as this one reads them. */
export interface Runner {
  GITHUB_WORKSPACE: string;
  GITHUB_OUTPUT: string;
  GITHUB_STEP_SUMMARY: string;
  [name: string]: string | undefined;
}

/** Asks GitHub for tokens of this job. */
export function tokenSource(env: Runner): TokenSource {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: secret } = env;
  if (!url || !secret) {
    const message = 'The job needs the permission `id-token: write`';
    throw new NilkeyError('token_unavailable', 'prepare', message);
  }
  return async (audience) => {
    const answer = await fetch(`${url}&audience=${encodeURIComponent(audience)}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    const { value } = (await answer.json()) as { value: string };
    console.log(`::add-mask::${value}`);
    return value;
  };
}

/** Leaves out the outputs that have no value. */
export function setOutputs(env: Runner, outputs: Record<string, string | number | undefined>) {
  for (const [name, value] of Object.entries(outputs)) {
    if (value !== undefined) appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
}

/** Shows an error on the page of the run. */
export function showError(title: string, message: string) {
  const line = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.log(`::error title=${title}::${line}`);
}
