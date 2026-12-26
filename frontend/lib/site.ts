/** The API behind every page. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://nilkey-api.vercel.app/api/v1';

/** A site that is online while the repository is private hides the links that nobody can open. */
export const REPO_PUBLIC = process.env.NEXT_PUBLIC_REPO_PUBLIC !== '0';
export const REPO_URL = 'https://github.com/lidxgoesgiri/Nilkey';

/** A contract or an account in the explorer. */
export const inExplorer = (address: string) =>
  `https://stellar.expert/explorer/testnet/${address.startsWith('G') ? 'account' : 'contract'}/${address}`;

/** "Another workflow", sent without a try on a node: evidence/testnet/other-workflow-sent.json */
export const REFUSED =
  'https://stellar.expert/explorer/testnet/tx/4ae1db297994793253e8e6fe5ff658da8edb6e0aa76bbe1c3894e3872eae4367';

/** Pages of our repository on GitHub stay closed to visitors as long as it is private. */
export const canOpen = (repository: string) => REPO_PUBLIC || !REPO_URL.endsWith(`/${repository}`);

export const PAGES = [
  ['Demo contract', '/demo'],
  ['Lab', '/lab'],
  ['Releases', '/releases'],
  ['Check', '/check'],
  ['Install', '/install'],
] as const;
