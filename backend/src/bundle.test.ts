import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';

// Vercel loads every file before the first answer after a quiet time, so the server is one file.
// The virus scanner of Windows reads a new file first, which can take long on a busy computer.
test('the build is one file that runs without node_modules', { timeout: 120_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nilkey-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'index.mjs');
  const cwd = join(import.meta.dirname, '..');
  execSync(`npm run build -- "--outfile=${file}"`, { cwd, stdio: 'pipe' });

  const env = { ...process.env, PORT: '0' };
  const server = spawn(process.execPath, [file], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  onTestFinished(() => void server.kill());
  let log = '';
  for await (const chunk of server.stdout) {
    log += chunk;
    if (log.includes('Server listening')) break;
  }
  expect(log).toContain('Server listening');
  const [, port] = log.match(/listening at \S+:(\d+)/) ?? [];
  const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
  expect(await response.json()).toMatchObject({ status: 'ok' });

  // Vercel refuses a build without this text. The bundle has it in a comment.
  expect(/from ["']fastify["']/.test(readFileSync(file, 'utf8'))).toBe(true);
});
