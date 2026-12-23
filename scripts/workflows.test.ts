import { readdirSync, readFileSync } from 'node:fs';
import { buildSetupPlan } from '@nilkey/sdk';
import { expect, test } from 'vitest';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { passphrase, REGISTRY } from './testnet.ts';

const { contracts, owner } = deployment;
/** The workflow that others get. */
const planned = buildSetupPlan({
  nilkey: {
    ...{ network: 'testnet', passphrase, accountWasm: contracts.demo_account.wasm_hash },
    ...{ verifier: contracts.verifier.id, policy: contracts.policy.id },
  },
  identity: {
    ...{ repositoryId: 1n, repositoryOwnerId: 1n, environment: 'production' },
    ...{
      workflowPath: 'octo/token/.github/workflows/release.yml',
      ref: null,
      workflowCommit: null,
    },
  },
  ...{ cargoPackage: 'token', target: contracts.demo_app.id, owner, deployer: owner },
  ...{ upgradeStyle: 'with_operator', adminArgument: null },
}).workflow.yaml;

const folder = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(folder).map((name) => {
  return { name, text: readFileSync(new URL(name, folder), 'utf8') };
});
const workflows = [...files, { name: 'a planned workflow', text: planned }].map((file) => {
  const { name, text } = file;
  const [head = '', body = ''] = text.split(/^jobs:\n/m);
  const jobs = body.split(/^ {2}(?=\w)/m).slice(1);
  return { name, text, head, jobs: jobs.map((job) => ({ id: job.split(':')[0], text: job })) };
});

test.each(workflows)('$name runs actions only at a full commit', ({ text }) => {
  for (const [, action] of text.matchAll(/\buses: *(\S+)/g)) {
    expect(action).toMatch(/^[\w.-]+(\/[\w.-]+)+@[0-9a-f]{40}$/);
  }
});

test.each(workflows)(
  '$name gives rights to single jobs, and each by its name',
  ({ head, text }) => {
    expect(head).toMatch(/^permissions: \{( contents: read )?\}$/m);
    expect(text).not.toContain('write-all');
  },
);

const signers = workflows.flatMap(({ name, jobs }) =>
  jobs
    .filter(({ text }) => text.includes('id-token: write'))
    .map(({ id, text }) => ({ job: `${name} ${id}`, text })),
);

test('knows every job that can ask GitHub for a token', () => {
  expect(signers.map(({ job }) => job)).toEqual([
    'ci.yml attest',
    'demo-release.yml release',
    'e2e.yml arena',
    'e2e.yml wrong-workflow',
    'key-watch.yml attest_verifier',
    'key-watch.yml attest_rotation_verifier',
    'release.yml release',
    'rotate-keys.yml attest',
    'a planned workflow release',
  ]);
});

// Code that reaches such a job could sign a release, so it must not come from a registry or a cache.
test.each(signers)('$job installs nothing', ({ text }) => {
  expect(text).not.toMatch(/checkout|cache|setup-|npm|npx|cargo|curl/);
});

// GitHub pastes an expression into a command as text, so its value could contain a command too.
test.each(workflows)('$name gives values to commands only as variables', ({ text }) => {
  for (const [command] of text.matchAll(/\brun: .*(\n {10}.*|\n)*/g)) {
    expect(command).not.toContain('${{');
  }
});

test('signs for other repositories only what it built itself, and from the commit of the run', () => {
  const [build, release] =
    files.find(({ name }) => name === 'release.yml')?.text.split('needs:') ?? [];
  expect(build).toContain('actions/checkout');
  expect(build).not.toMatch(/cache|\b(ref|repository|token): /);
  const hashes = release
    ?.match(/\bwasm-sha256: .*/g)
    ?.map((line) => line.replace(/.*{ | }.*/g, ''));
  expect(hashes).toEqual(['needs.build.outputs.sha256', 'needs.build.outputs.sha256']);
});

test('installs packages without their scripts where it builds what the jobs of e2e.yml run', () => {
  const build = workflows.find(({ name }) => name === 'e2e.yml')?.jobs[0]?.text;
  expect(build?.match(/npm ci.*/g)).toEqual(['npm ci --ignore-scripts']);
});

test('plans workflows, and explains them, with the versions of our own', () => {
  const own = files.find(({ name }) => name === 'demo-release.yml')?.text;
  const guide = readFileSync(new URL('../docs/install.md', import.meta.url), 'utf8');
  const actions = [planned, guide].map((text) => text.match(/\buses: .*/g) ?? []);
  expect(actions.map((all) => all.filter((action) => !own?.includes(action)))).toEqual([[], []]);
  expect(actions.map((all) => all.length)).toEqual([7, 1]);
  expect(guide).toContain(`contract: ${REGISTRY}`);
});

test('rotates keys with the workflow that the contracts trust', () => {
  const keyWatch = workflows.find(({ name }) => name === 'key-watch.yml')?.text ?? '';
  const commits = [...keyWatch.matchAll(/rotate-keys\.yml@(\w+)/g)].map(([, commit]) => commit);
  expect(commits).toEqual([deployment.rotation.commit, deployment.rotation.commit]);
});
