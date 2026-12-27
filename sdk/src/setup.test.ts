import { hash, Networks, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, test } from 'vitest';
import { buildSetupPlan, registryContract, type SetupInput, SHARED_WORKFLOW } from './setup.ts';

const TARGET = 'CDLLECEDOTZUMUEJ2QPJABF5CNLAVUAPWMROZPJCYSGS7GJIFTWVC2IB';
const OWNER = 'GAGDUF27DCWELP6JCWG47JGVBXPTFQXRBXLBT2AABZSIUIS2RGE5IK4W';
const VERIFIER = 'CANR35HAO5DL3HGAFNLDUQ5MTVHZCFTYKQKDZD7ZYJD56PDQZC47QMNG';
const POLICY = 'CBBWSH5ZUMDZTXB6JQPY7SIZ7L2G73NAX7B2XC4KFBP5WBXWTLWHS25X';

const input: SetupInput = {
  nilkey: {
    network: 'testnet',
    passphrase: Networks.TESTNET,
    verifier: VERIFIER,
    policy: POLICY,
    accountWasm: 'e3e08e056328a7017ebb3d650ca081379508c13e6e337d8159d78baa0bbe95fb',
  },
  identity: {
    repositoryId: 1506644451n,
    repositoryOwnerId: 232769137n,
    environment: 'testnet-release',
    workflowPath: 'lidxgoesgiri/Nilkey/.github/workflows/demo-release.yml',
    ref: 'refs/heads/main',
    workflowCommit: null,
  },
  workflowFile: 'demo-release.yml',
  cargoPackage: 'demo-app',
  target: TARGET,
  upgradeStyle: 'with_operator',
  adminArgument: 'new_admin',
  owner: OWNER,
  deployer: OWNER,
};

// The salt is `printf %s "nilkey:setup:v1:<target>:<owner>:<identity>" | sha256sum`. The address is
// what `stellar contract id wasm` prints for it. The operator is the hash of 0000001200000001 and
// the raw address, which is the account as an argument.
const SALT = '90c5741174e0885e149fdc923a583ae5850d5cc9e293a531122e10ffda1c13e2';
const ACCOUNT = 'CB7SJDHLBKXVR3X6NEVR3VL5G7PUC5WMFWISNGJOCCI5SNLKV4TVJTJI';
const OPERATOR = 'eff5f6efb81553b691ff5daafe1eea5a88f75d935f758bacb8907138dc74083f';
const IDENTITY =
  '0100000000000059cd91e3000000000ddfc671e8dc3f181cbf11d0e6d55c619e8ed6bb54115177bb6c0be7f3fe1113' +
  '6d0aa0d1391a6ada888261918b542154ae7b3a24025f56d6e02f6d69bd4a9080f831725bf921bd05e68b03740c450e' +
  '565e0e6173e546193170b2dd404ddb6f153e9b5bf30000000000000000000000000000000000000000';

/** The same, with the workflow that all repositories can call. */
const shared: SetupInput = { ...input, identity: { ...input.identity, ...SHARED_WORKFLOW } };

const commands = (change: Partial<SetupInput> = {}) =>
  buildSetupPlan({ ...input, ...change }).steps.map(({ command }) => command);

describe('buildSetupPlan', () => {
  test('knows the address of the release account in advance', () => {
    const plan = buildSetupPlan(input);
    expect(plan.account).toBe(ACCOUNT);
    expect(plan.ruleId).toBe(1);
    expect(Buffer.from(plan.identity).toString('hex')).toBe(IDENTITY);
  });

  test('gives the commands from an empty network to the first release', () => {
    const calls = `[{"function":"upgrade","pinned":{"1":"${OPERATOR}"}}]`;
    const rule = `{"name":"upgrade","target":"${TARGET}","identity":"${IDENTITY}","calls":${calls}}`;
    expect(commands()).toEqual([
      [
        'stellar contract deploy --network testnet --source deployer',
        `--wasm-hash ${input.nilkey.accountWasm}`,
        `--salt ${SALT}`,
        `-- --owner ${OWNER}`,
        `--verifier ${VERIFIER}`,
        `--policy ${POLICY}`,
        `--rules '[${rule}]'`,
      ].join(' \\\n  '),
      `npm run owner -- test --account ${ACCOUNT} --rule 1`,
      [
        `stellar contract invoke --network testnet --source admin --id ${TARGET}`,
        `-- set_admin --new_admin ${ACCOUNT}`,
      ].join(' \\\n  '),
      null,
    ]);
  });

  test('gives every combination of target, owner and workflow an account of its own', () => {
    const accounts = [
      input,
      { ...input, target: POLICY },
      { ...input, owner: VERIFIER },
      { ...input, identity: { ...input.identity, ref: null } },
      shared,
      { ...input, deployer: 'GAZYBX2DOCKGHIRXAVBEEX5V623IZDGNVPVNNWYG63T6GUH2FI2IPDGT' },
    ].map((other) => buildSetupPlan(other).account);
    expect(new Set(accounts).size).toBe(6);
  });

  test('leaves the calls of an owner that is a contract to its wallet', () => {
    expect(commands({ owner: VERIFIER })[1]).toBeNull();
  });

  test('gives no command to hand over a contract that it does not know how to hand over', () => {
    expect(commands({ adminArgument: null })[2]).toBeNull();
  });

  test('calls the shared workflow at the commit that the identity pins', () => {
    const { workflowPath, workflowCommit } = SHARED_WORKFLOW;
    const { account, identity, workflow } = buildSetupPlan({ ...shared, workflowFile: 'ship.yml' });
    expect(Buffer.from(identity.slice(115)).toString('hex')).toBe(workflowCommit);
    expect(workflow.path).toBe('.github/workflows/ship.yml');
    expect(workflow.yaml).toContain('\non: { workflow_dispatch: }\n');
    expect(workflow.yaml).toContain(
      [
        '',
        `    uses: ${workflowPath}@${workflowCommit}`,
        '    permissions: { contents: read, id-token: write, attestations: write }',
        '    with:',
        '      environment: "testnet-release"',
        `      account: ${account}`,
        `      contract: ${TARGET}`,
        '      package: "demo-app"',
        '',
      ].join('\n'),
    );
  });

  test('writes a workflow with every step for a repository that builds in its own way', () => {
    const { path, yaml } = buildSetupPlan(input).workflow;
    expect(path).toBe('.github/workflows/demo-release.yml');
    expect(yaml).toContain('\non: { workflow_dispatch: }\n');
    expect(yaml).toContain('stellar contract build --locked --package demo-app --out-dir out\n');
    expect(yaml).toContain('\n    environment: "testnet-release"\n');
    expect(yaml).toContain(
      [
        '        with:',
        '          network: testnet',
        `          account: ${ACCOUNT}`,
        '          rule-id: 1',
        `          contract: ${TARGET}`,
        '          wasm: contract.wasm',
        `          wasm-sha256: \${{ needs.build.outputs.sha256 }}`,
        '',
      ].join('\n'),
    );
    expect(yaml).not.toContain('call:');
  });

  test.each([input, shared])('starts with a tag when every tag may release', (plan) => {
    const { yaml } = buildSetupPlan({
      ...plan,
      identity: { ...plan.identity, ref: null },
    }).workflow;
    expect(yaml).toContain("\non: { push: { tags: ['v*'] } }\n");
  });

  test('fits a contract whose upgrade takes only the hash', () => {
    const change = { upgradeStyle: 'hash_only' } as const;
    expect(commands(change)[0]).toContain('"calls":[{"function":"upgrade","pinned":{}}]');
    for (const plan of [input, shared]) {
      const { yaml } = buildSetupPlan({ ...plan, ...change }).workflow;
      expect(yaml).toMatch(/\n +call: upgrade-hash-only\n/);
    }
  });
});

const REGISTRY = 'CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S';

test('knows where the Registry deploys a contract, from its name', () => {
  // The Registry on testnet gave this answer for both names.
  const address = 'CDIZAX7RW42D6CJJVEZJRJCMHPN6WCIQFIVVXSNDX45AS3NFPAYJ4WU6';
  for (const name of ['nilkey-first-trial', 'Nilkey_First_Trial']) {
    expect(registryContract(Networks.TESTNET, REGISTRY, name)).toBe(address);
  }
});

describe('buildSetupPlan for a contract that does not exist yet', () => {
  const target = registryContract(Networks.TESTNET, REGISTRY, 'my-token');
  const plan = buildSetupPlan({
    ...{ ...shared, target, upgradeStyle: 'hash_only', adminArgument: null },
    newContract: { registry: REGISTRY, name: 'my-token' },
  });

  test('lets the workflow deploy one contract, with the release account as its admin', () => {
    const [, json = ''] = plan.steps[0]?.command?.match(/--rules '(.+)'$/) ?? [];
    const identity = Buffer.from(plan.identity).toString('hex');
    const { name, account, init, nobody } = pinsOf(plan.account);
    expect(JSON.parse(json)).toEqual([
      { name: 'upgrade', target, identity, calls: [{ function: 'upgrade', pinned: {} }] },
      {
        name: 'publish',
        target: REGISTRY,
        identity,
        calls: [
          { function: 'publish_hash', pinned: { 0: name, 1: account } },
          // The version stays free.
          { function: 'deploy', pinned: { 0: name, 2: name, 3: account, 4: init, 5: nobody } },
        ],
      },
    ]);
  });

  test('needs no key of an admin', () => {
    const titles = plan.steps.map(({ title }) => title);
    expect(titles).toEqual([
      'Create the release account',
      'Test the key of the owner',
      'Commit the workflow and deploy the first version',
      'Delete the line `first-version: true`',
    ]);
    expect(plan.steps[2]?.details).toContain(`The contract gets the address ${target}.`);
    expect(JSON.stringify(plan.steps)).not.toContain('--source admin');
  });

  // With that line a run never upgrades, so it cannot give the code to a stranger's contract.
  test('deploys until somebody deletes a line', () => {
    const { workflowPath, workflowCommit } = SHARED_WORKFLOW;
    const [, yaml] = plan.workflow.yaml.split('name: release\n');
    expect(yaml).toBe(`\
on: { workflow_dispatch: }
permissions: {}
jobs:
  release:
    # The release account trusts this workflow only at this commit.
    uses: ${workflowPath}@${workflowCommit}
    permissions: { contents: read, id-token: write, attestations: write }
    with:
      environment: "testnet-release"
      account: ${plan.account}
      contract: ${target}
      call: upgrade-hash-only
      package: "demo-app"
      registry-name: "my-token"
      registry-version: 0.1.\${{ github.run_number }}
      # Delete the next line once a run has deployed the contract, and not before.
      first-version: true
`);
  });
});

/** The hash of each fixed argument, from its bytes as the protocol of Stellar has them. */
function pinsOf(id: string) {
  const sha256 = (...hex: string[]) =>
    Buffer.from(hash(Buffer.from(hex.join(''), 'hex'))).toString('hex');
  const address = `0000001200000001${Buffer.from(StrKey.decodeContract(id)).toString('hex')}`;
  return {
    name: sha256('0000000e', '00000008', Buffer.from('my-token').toString('hex')),
    account: sha256(address),
    init: sha256('00000010', '00000001', '00000001', address),
    nobody: sha256('00000001'),
  };
}
