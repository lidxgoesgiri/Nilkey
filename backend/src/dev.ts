// Starts the API for development. Without DATABASE_URL, a database inside this process forgets
// everything at the end, but the API can read the releases from the network again.
import { startDatabase } from './testkit/database.ts';

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = (await startDatabase()).url;
await import('./index.ts');
