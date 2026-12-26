export type WorkflowFile = { name: string; url: string; text: string };

/** Why there is nothing to read. `hidden` is private, blocked or not there: GitHub does not say which. */
export type Refusal =
  | { why: 'empty' | 'hidden' | 'silent' }
  /** GitHub has answered this network too often. */
  | { why: 'limit'; minutes: number };

function refusalOf({ status, headers }: Response): Refusal {
  const pause = Number(headers.get('retry-after')) * 1000;
  if (status === 429 || pause || headers.get('x-ratelimit-remaining') === '0') {
    const until = Number(headers.get('x-ratelimit-reset')) * 1000;
    const minutes = Math.ceil((pause || until - Date.now()) / 60_000);
    return { why: 'limit', minutes: minutes > 0 && minutes < 60 ? minutes : 60 };
  }
  return { why: status < 500 ? 'hidden' : 'silent' };
}

const GITHUB = 'https://api.github.com/repos/';
type Read =
  { files: WorkflowFile[]; refusal?: undefined } | { files?: undefined; refusal: Refusal };
type Entry = { type: string; name: string; size: number; html_url: string; download_url: string };
/** In bytes. GitHub does not run a bigger workflow file. */
const BIGGEST = 512_000;

/**
 * The workflow files of a public repository. The browser asks GitHub, without a token, so it has 60
 * questions an hour. One repository takes one of them: the files come from another host.
 */
export async function readWorkflows(repository: string, question: AbortController): Promise<Read> {
  const timer = setTimeout(() => question.abort(), 15_000);
  const get = (url: string) => fetch(url, { signal: question.signal });
  try {
    const list = await get(`${GITHUB}${repository}/contents/.github/workflows`);
    if (list.status === 404) {
      const itself = await get(GITHUB + repository);
      return { refusal: itself.ok ? { why: 'empty' } : refusalOf(itself) };
    }
    if (!list.ok) return { refusal: refusalOf(list) };

    // Not a list when .github/workflows is a file
    const entries: Entry[] = [await list.json()].flat();
    const wanted = entries.filter(
      ({ type, name, size }) => type === 'file' && /\.ya?ml$/i.test(name) && size <= BIGGEST,
    );
    if (!wanted.length) return { refusal: { why: 'empty' } };
    const files = wanted.map(async ({ name, html_url, download_url }) => {
      const file = await get(download_url);
      // Without one of them nobody can say that there is no key
      if (!file.ok) throw new Error(`${name}: ${file.status}`);
      return { name, url: html_url, text: await file.text() };
    });
    return { files: await Promise.all(files) };
  } catch {
    return { refusal: { why: 'silent' } };
  } finally {
    clearTimeout(timer);
  }
}
