/** The API behind every page. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://nilkey-api.vercel.app/api/v1';

/** Links into the repository are only shown when everyone can open them. */
export const REPO_PUBLIC = process.env.NEXT_PUBLIC_REPO_PUBLIC === '1';
export const REPO_URL = 'https://github.com/lidxgoesgiri/Nilkey';

/** A contract in the explorer. */
export const inExplorer = (contract: string) =>
  `https://stellar.expert/explorer/testnet/contract/${contract}`;

export const PAGES = [
  ['Demo contract', '/demo'],
  ['Lab', '/lab'],
  ['Releases', '/releases'],
  ['Install', '/install'],
] as const;
