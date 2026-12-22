import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { applySchema, connect } from '../platform/database.ts';

/** Starts a Postgres inside this process. It has a `url` like any other. */
export async function startDatabase() {
  const db = await PGlite.create();
  // One connection from here and one from whoever uses the `url`.
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 2 });
  await server.start();
  const url = `postgres://postgres@${server.getServerConn()}/postgres`;
  const sql = connect(url);
  await applySchema(sql);
  const stop = async () => {
    await sql.end();
    await server.stop();
    await db.close();
  };
  return { url, sql, stop };
}
