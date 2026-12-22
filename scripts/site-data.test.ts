import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { scenarios } from '../backend/src/attacks/scenarios.ts';
import { startDatabase } from '../backend/src/testkit/database.ts';
import { stubNetwork } from '../backend/src/testkit/network.ts';
import { event, nodeWith } from '../backend/src/testkit/releases.ts';
import { testServer } from '../backend/src/testkit/server.ts';
import measured from '../frontend/data/measured.json' with { type: 'json' };
import release from '../testdata/releases/github.json' with { type: 'json' };

// What the website shows before it has asked the API anything: the answers of the API itself, so
// they cannot say something else than the code. `npx vitest run -u` writes the files again.

let database: Awaited<ReturnType<typeof startDatabase>>;
beforeAll(async () => {
  database = await startDatabase();
}, 30_000);
afterAll(() => database.stop());

const get = async (path: string) => {
  const response = await testServer({ sql: database.sql }).inject(`/api/v1${path}`);
  expect(response.statusCode).toBe(200);
  return response.json();
};
const expectFile = (name: string, content: unknown) =>
  expect(`${JSON.stringify(content, null, 2)}\n`).toMatchFileSnapshot(
    `../frontend/data/${name}.json`,
  );

test('the website has the recorded release', async () => {
  const { id } = release.event;
  stubNetwork({ 'node.test': nodeWith([{ ...event(1), id, txHash: release.tx_hash }]) });
  await get('/releases');
  // The server reads the ledgers since the deployment, and this release is older.
  await expectFile('recorded', { ...(await get(`/releases/${id}`)), ledger: release.ledger });
});

test('the website has the addresses and the rule of the demo', async () => {
  await expectFile('network', await get('/network'));
});

test('the website has every attack, with the token that it shows', async () => {
  const { items } = await get('/attacks');
  const content = (part = '') => JSON.parse(Buffer.from(part, 'base64url').toString());
  const attacks = scenarios.map(({ attempt }, index) => {
    const { hash, token } = attempt();
    // Not the signature: the attacker makes a new key each time.
    const [header, claims] = token.split('.').map((part, at) => (at < 2 ? content(part) : ''));
    return {
      ...items[index],
      input: { hash: Buffer.from(hash).toString('hex'), token: { header, claims } },
    };
  });
  await expectFile('attacks', attacks);
});

test('the numbers that somebody typed are those of the README', () => {
  const { instructions_million, percent } = measured;
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  expect(readme).toContain(
    `used ${instructions_million} million instructions, ${percent}% of what a transaction may use`,
  );
});
