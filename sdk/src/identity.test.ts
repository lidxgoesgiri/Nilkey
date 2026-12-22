import { describe, expect, test } from 'vitest';
import { encodeIdentity, type IdentitySource } from './identity.ts';

const source: IdentitySource = {
  repositoryId: 1506644451n,
  repositoryOwnerId: 232769137n,
  environment: 'testnet-release',
  workflowPath: 'lidxgoesgiri/Nilkey/.github/workflows/demo-release.yml',
  ref: 'refs/heads/main',
  workflowCommit: null,
};

// Reference hashes come from `printf %s "<text>" | sha256sum`.
const IDS = '0000000059cd91e3' + '000000000ddfc671';
const ENVIRONMENT = 'e8dc3f181cbf11d0e6d55c619e8ed6bb54115177bb6c0be7f3fe11136d0aa0d1';
const WORKFLOW = '391a6ada888261918b542154ae7b3a24025f56d6e02f6d69bd4a9080f831725b';
const MAIN = 'f921bd05e68b03740c450e565e0e6173e546193170b2dd404ddb6f153e9b5bf3';

const hexOf = (identity: IdentitySource) => Buffer.from(encodeIdentity(identity)).toString('hex');

describe('encodeIdentity', () => {
  test('lays out one branch and an unpinned workflow in 135 bytes', () => {
    expect(encodeIdentity(source)).toHaveLength(135);
    expect(hexOf(source)).toBe(`010000${IDS}${ENVIRONMENT}${WORKFLOW}${MAIN}${'00'.repeat(20)}`);
  });

  test('marks any tag and leaves the ref hash empty', () => {
    expect(hexOf({ ...source, ref: null })).toBe(
      `010100${IDS}${ENVIRONMENT}${WORKFLOW}${'00'.repeat(32)}${'00'.repeat(20)}`,
    );
  });

  test('pins a reusable workflow to one commit', () => {
    const workflowCommit = '57f7c4cc58bae63d1c106b3de5367d6dbc818c2d';
    expect(hexOf({ ...source, workflowCommit })).toBe(
      `010001${IDS}${ENVIRONMENT}${WORKFLOW}${MAIN}${workflowCommit}`,
    );
  });

  test.each([
    ['a zero repository ID', { repositoryId: 0n }],
    ['an owner ID above 64 bits', { repositoryOwnerId: 2n ** 64n }],
    ['a short branch name', { ref: 'main' }],
    ['a workflow path with a ref', { workflowPath: `${source.workflowPath}@refs/heads/main` }],
    ['an abbreviated commit', { workflowCommit: '57f7c4c' }],
    ['an empty environment', { environment: '' }],
    ['an environment with a line break', { environment: 'production\n' }],
    ['an environment that is not ASCII', { environment: 'produção' }],
  ])('refuses %s, because the contract could never match it', (_, change) => {
    expect(() => encodeIdentity({ ...source, ...change })).toThrow(RangeError);
  });

  // The contract compares no text with escapes, and these are what JSON encoders escape by default.
  test.each([...'"\\`\'&+<>'])('refuses a name with %s, which GitHub may escape', (character) => {
    const names = [
      { environment: `a${character}b` },
      { ref: `refs/heads/a${character}b` },
      { workflowPath: `octo/token/.github/workflows/a${character}b.yml` },
    ];
    for (const name of names) {
      expect(() => encodeIdentity({ ...source, ...name })).toThrow(RangeError);
    }
  });

  test('takes every other printable character', () => {
    const environment = ' !#$%()*,-./09:;=?@AZ[]^_az{|}~';
    expect(encodeIdentity({ ...source, environment })).toHaveLength(135);
  });
});
