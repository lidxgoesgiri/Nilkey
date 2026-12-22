// Creates what the database lacks. Every build runs this before the new version goes live.
import { applySchema, connect } from './platform/database.ts';

const { DATABASE_URL } = process.env;
if (DATABASE_URL) {
  const sql = connect(DATABASE_URL);
  await applySchema(sql);
  await sql.end();
}
console.log(DATABASE_URL ? 'The database is up to date' : 'There is no DATABASE_URL to update');
