/** The API behind every page. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://nilkey-api.vercel.app/api/v1';

/** A site that is online while the repository is private hides the links that nobody can open. */
export const REPO_PUBLIC = process.env.NEXT_PUBLIC_REPO_PUBLIC !== '0';
export const REPO_URL = 'https://github.com/lidxgoesgiri/Nilkey';

/** A contract or an account in the explorer. */
export const inExplorer = (address: string) =>
  `https://stellar.expert/explorer/testnet/${address.startsWith('G') ? 'account' : 'contract'}/${address}`;

/** Pages of our repository on GitHub stay closed to visitors as long as it is private. */
export const canOpen = (repository: string) => REPO_PUBLIC || !REPO_URL.endsWith(`/${repository}`);

export const PAGES = [
  ['Demo contract', '/demo'],
  ['Lab', '/lab'],
  ['Releases', '/releases'],
  ['Install', '/install'],
] as const;
