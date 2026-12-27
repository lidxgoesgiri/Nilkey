import { readdirSync, readFileSync } from 'node:fs';
import { buildSetupPlan, SHARED_WORKFLOW } from '@nilkey/sdk';
import { expect, test } from 'vitest';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { withNilkey } from '../frontend/app/check/files.ts';
import { passphrase, REGISTRY } from './testnet.ts';

const { contracts, owner } = deployment;
const newContract = { registry: REGISTRY, name: 'token' };
/**
 * What others get: a call of our workflow, the same for a contract that does not exist yet, or every
 * step for those who build in their own way.
 */
const [planned, plannedCall, plannedFirst] = [
  { workflow: { workflowPath: 'octo/token/.github/workflows/release.yml', workflowCommit: null } },
  { workflow: SHARED_WORKFLOW },
  { workflow: SHARED_WORKFLOW, more: { newContract } },
].map(({ workflow, more }) => {
  const plan = buildSetupPlan({
    nilkey: {
      ...{ network: 'testnet', passphrase, accountWasm: contracts.demo_account.wasm_hash },
      ...{ verifier: contracts.verifier.id, policy: contracts.policy.id },
    },
    identity: {
      ...{ repositoryId: 1n, repositoryOwnerId: 1n },
      ...{ environment: 'production', ref: 'refs/heads/main' },
      ...workflow,
    },
    ...{ workflowFile: 'release.yml', cargoPackage: 'token' },
    ...{ target: contracts.demo_app.id, owner, deployer: owner },
    ...{ upgradeStyle: 'hash_only', adminArgument: null },
    ...more,
  });
  return plan.workflow.yaml;
}) as [string, string, string];

const folder = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(folder).map((name) => {
  return { name, text: readFileSync(new URL(name, folder), 'utf8') };
});
const plans = [
  { name: 'a planned workflow', text: planned },
  { name: 'a planned call', text: plannedCall },
  { name: 'a planned first version', text: plannedFirst },
];
const workflows = [...files, ...plans].map((file) => {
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
    'a planned call release',
    'a planned first version release',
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
  expect(hashes).toEqual(Array(3).fill('needs.build.outputs.sha256'));
});

// Whoever takes the name first could put a contract of their own at the address. So a run never
// decides by itself that this is the first version, or that a contract which it finds there is ours.
test('deploys instead of an upgrade only when the caller asks for it', () => {
  const file = files.find(({ name }) => name === 'release.yml')?.text ?? '';
  const steps = file.split(/^ {6}(?=- )/m).filter((step) => step.includes('Nilkey/action@'));
  const lines = steps.map((step) =>
    Object.fromEntries([...step.matchAll(/^[- ]+([\w-]+): (.+)$/gm)].map(([, ...line]) => line)),
  );
  const given = (name: string) => `\${{ inputs.${name} }}`;
  const always = {
    uses: expect.stringMatching(/^lidxgoesgiri\/Nilkey\/action@[0-9a-f]{40}$/),
    network: 'testnet',
    account: given('account'),
    wasm: 'contract.wasm',
    'wasm-sha256': `\${{ needs.build.outputs.sha256 }}`,
  };
  const inRegistry = {
    ...{ ...always, contract: REGISTRY, 'rule-id': given('registry-rule-id') },
    'registry-name': given('registry-name'),
  };
  expect(lines).toEqual([
    {
      ...{ ...always, if: `\${{ !inputs.first-version }}`, call: given('call') },
      ...{ contract: given('contract'), 'rule-id': given('rule-id'), approval: given('approval') },
    },
    {
      ...{ ...inRegistry, if: 'inputs.registry-name', call: 'registry-publish' },
      'registry-version': given('registry-version'),
    },
    { ...inRegistry, if: 'inputs.first-version', call: 'registry-deploy' },
  ]);
  expect(file).toMatch(/^ {6}first-version: \{ type: boolean, default: false, /m);
});

test.each([plannedCall, plannedFirst])(
  'calls the shared workflow with inputs that it has',
  (plan) => {
    const file = files.find(({ name }) => name === 'release.yml')?.text ?? '';
    const [inputs = '', call = ''] = [file.split('permissions:')[0], plan.split('with:')[1]];
    const namesOf = (text: string, more = '') =>
      [...text.matchAll(new RegExp(`^ {6}([\\w-]+):${more}`, 'gm'))].map(([, name]) => name);
    expect(namesOf(inputs)).toEqual(expect.arrayContaining(namesOf(call)));
    expect(namesOf(call)).toEqual(expect.arrayContaining(namesOf(inputs, '.* required: true')));
  },
);

test('shows the planned call in the README and on the website', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const call = plannedCall.slice(plannedCall.indexOf('name:'));
  const shown = call.replaceAll(/\bC[A-Z2-7]{55}\b/g, 'C...');
  expect(readme).toContain(shown);
  expect(withNilkey('token')).toBe(shown);
});

test('installs packages without their scripts where it builds what the jobs of e2e.yml run', () => {
  const build = workflows.find(({ name }) => name === 'e2e.yml')?.jobs[0]?.text;
  expect(build?.match(/npm ci.*/g)).toEqual(['npm ci --ignore-scripts']);
});

test('gives others the same versions that our own release uses', () => {
  const [own, shared] = ['demo-release.yml', 'release.yml'].map(
    (name) => files.find((file) => file.name === name)?.text ?? '',
  );
  const actions = [planned, shared].map((text) => text?.match(/\buses: .*/g) ?? []);
  expect(actions.map((all) => all.filter((action) => !own?.includes(action)))).toEqual([[], []]);
  expect(actions.map((all) => all.length)).toEqual([7, 9]);
  expect(shared).toContain(`contract: ${REGISTRY}`);
});

test('rotates keys with the workflow that the contracts trust', () => {
  const keyWatch = workflows.find(({ name }) => name === 'key-watch.yml')?.text ?? '';
  const commits = [...keyWatch.matchAll(/rotate-keys\.yml@(\w+)/g)].map(([, commit]) => commit);
  expect(commits).toEqual([deployment.rotation.commit, deployment.rotation.commit]);
});

test('lets a visitor start a release with the issue that the README and the website link to', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const [job] = workflows.find(({ name }) => name === 'visitor-release.yml')?.jobs ?? [];
  const [, title] = read('.github/ISSUE_TEMPLATE/release.md').match(/^title: (.+)$/m) ?? [];
  expect(job?.text).toContain(`if: github.event.issue.title == '${title}'`);
  for (const page of ['README.md', 'frontend/app/demo/demo.tsx'])
    expect(read(page)).toContain('/issues/new?template=release.md');

  // Everyone can create an issue, so this job has few rights and reads nothing else of it.
  expect(job?.text).toContain('permissions: { actions: write, issues: write }');
  expect(job?.text.match(/github\.event\.[\w.]+/g)).toEqual([
    'github.event.issue.title',
    'github.event.issue.number',
  ]);
});
