import postgres, { type Sql } from 'postgres';
import { Problem } from './problems.ts';

export type { Sql };

export function connect(url: string): Sql {
  return postgres(url, {
    // The database for development mixes up the queries of two connections.
    max: 1,
    connect_timeout: 5,
    idle_timeout: 20,
    // A pooler may run the next query on another connection.
    prepare: false,
    onnotice: () => {},
  });
}

export const applySchema = (sql: Sql) => sql.file(new URL('../../schema.sql', import.meta.url));

/** The database, for a route that cannot do without. */
export function required(sql: Sql | undefined): Sql {
  if (!sql) throw new Problem('database-unavailable', 'This server runs without a database');
  return sql;
}
