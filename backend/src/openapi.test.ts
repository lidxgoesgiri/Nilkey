import { expect, test } from 'vitest';
import { testServer } from './testkit/server.ts';

// After a change of the API, `npx vitest run -u` writes the document again.
test('api/openapi.yaml describes this server', async () => {
  const app = testServer();
  await app.ready();
  const document = app.swagger({ yaml: true });
  await expect(document).toMatchFileSnapshot('../../api/openapi.yaml');
});

test('serves the same document', async () => {
  const app = testServer();
  const response = await app.inject('/api/v1/openapi.json');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(JSON.parse(JSON.stringify(app.swagger())));
});

test('names and explains every operation', async () => {
  const app = testServer();
  await app.ready();
  const operations = Object.values(app.swagger().paths ?? {}).flatMap(Object.values);
  expect(operations.length).toBeGreaterThan(10);
  for (const operation of operations) {
    expect(operation).toMatchObject({
      operationId: expect.stringMatching(/^[a-z]+[A-Z]/),
      summary: expect.any(String),
    });
  }
  expect(new Set(operations.map(({ operationId }) => operationId)).size).toBe(operations.length);
});

test('requires no parameter that has a default', async () => {
  const app = testServer();
  await app.ready();
  const list = app.swagger().paths?.['/api/v1/releases']?.get;
  expect(list?.parameters).toContainEqual({
    ...{ in: 'query', name: 'limit', required: false },
    schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  });
});
