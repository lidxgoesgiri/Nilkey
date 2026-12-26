/**
 * Repeats the count at the top of the README: public repositories with a workflow that deploys a
 * Stellar contract and takes a key from the secrets of the repository. It prints numbers, never names.
 *
 *   GITHUB_TOKEN=$(gh auth token) npm run count:keys
 *
 * It sees what GitHub's code search has today, so the numbers change. The search answers ten
 * questions a minute, so this takes a few minutes.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { scan } from '../frontend/lib/scan.ts';

const COMMANDS = [
  'stellar contract deploy',
  'soroban contract deploy',
  'stellar contract upload',
  'stellar contract install',
  'stellar contract invoke',
];
/** In a line that is no comment. */
const DEPLOYS = /^(?!\s*#).*\b(?:stellar|soroban) contract deploy\b/m;

const { GITHUB_TOKEN } = process.env;
if (!GITHUB_TOKEN) throw new Error('Set GITHUB_TOKEN. The code search of GitHub needs an account.');

/** Asks until there is an answer. Nothing when it is gone since the search. */
async function ask(url: string, accept = 'application/vnd.github+json') {
  const headers = { accept, authorization: `Bearer ${GITHUB_TOKEN}` };
  for (let tries = 1; ; tries += 1) {
    const answer = await fetch(url, { headers });
    if (answer.ok) return answer.text();
    if (answer.status === 404) return;
    if (tries === 7) throw new Error(`GitHub answers ${answer.status}.`);
    await sleep(20_000);
  }
}

type Item = { path: string; url: string; repository: { full_name: string; fork: boolean } };
const files = new Map<string, Item>();
for (const command of COMMANDS)
  for (let page = 1; page <= 10; page += 1) {
    const words = encodeURIComponent(`"${command}" path:.github/workflows`);
    const query = `q=${words}&per_page=100&page=${page}`;
    const answer = await ask(`https://api.github.com/search/code?${query}`);
    const { items }: { items: Item[] } = JSON.parse(answer ?? '{"items":[]}');
    for (const item of items)
      if (!item.repository.fork) files.set(`${item.repository.full_name}/${item.path}`, item);
    await sleep(7000);
    if (items.length < 100) break;
  }

const all = new Set<string>();
const withKey = new Set<string>();
const withCommand = new Set<string>();
for (const { url, repository } of files.values()) {
  const text = (await ask(url, 'application/vnd.github.raw+json')) ?? '';
  const name = repository.full_name;
  all.add(name);
  if (!DEPLOYS.test(text)) continue;
  for (const { by } of scan(text).found) {
    withKey.add(name);
    if (by.length) withCommand.add(name);
  }
}
console.log(`${files.size} workflow files in ${all.size} public repositories`);
console.log(`${withKey.size} of them deploy and take a Stellar key from their secrets`);
console.log(`${withCommand.size} of those show the command that gets the key`);
