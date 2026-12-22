import type { rpc } from '@stellar/stellar-sdk';
import type { Sql } from './database.ts';

/** What the routes work with. */
export interface Services {
  node: rpc.Server;
  sql?: Sql | undefined;
  /** It can only start workflows. Without it there are no live releases. */
  githubToken?: string | undefined;
}
