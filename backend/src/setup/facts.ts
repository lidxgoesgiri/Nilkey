import type { SetupInput } from '@nilkey/sdk';
import { Contract, Keypair, type rpc, StrKey, xdr } from '@stellar/stellar-sdk';
import { PASSPHRASE } from '../platform/chain.ts';
import { github } from '../platform/github.ts';
import { isNodeFailure, Problem } from '../platform/problems.ts';
import type { Services } from '../platform/services.ts';

/** A repository in the words of GitHub. */
export interface Repository {
  id: number;
  full_name: string;
  default_branch: string;
  owner: { id: number };
}

export async function findRepository(token: string | undefined, name: string): Promise<Repository> {
  const repository = await github<Repository>(token, name, { reserve: 500 });
  if (repository) return repository;
  throw new Problem('repository-unavailable', `GitHub shows no repository ${name}`);
}

/** How the contract is upgraded and handed over. Its wasm tells. */
export async function describeTarget(
  node: rpc.Server,
  target: string,
): Promise<Pick<SetupInput, 'upgradeStyle' | 'adminArgument'>> {
  const methods = await node.getContractMethods(target, PASSPHRASE).catch((error) => {
    if (isNodeFailure(error)) throw error;
    throw new Problem('target-unsupported', `Testnet has no contract ${target} with an interface`);
  });
  const inputsOf = (name: string) => methods.find((method) => method.name === name)?.inputs ?? [];

  const upgrade = inputsOf('upgrade').map(({ type }) => type);
  if (!['BytesN,Address', 'BytesN'].includes(`${upgrade}`)) {
    const detail = 'The contract has neither upgrade(BytesN, Address) nor upgrade(BytesN)';
    throw new Problem('target-unsupported', detail);
  }
  const [admin, ...others] = inputsOf('set_admin');
  // The name ends up in a command, and whoever wrote the contract chose it.
  const isKnown = admin?.type === 'Address' && others.length === 0 && /^\w+$/.test(admin.name);
  return {
    upgradeStyle: upgrade.length === 2 ? 'with_operator' : 'hash_only',
    adminArgument: isKnown ? admin.name : null,
  };
}

export const WARNINGS = [
  'environment_not_found',
  'environment_without_reviewers',
  'any_tag_allows_old_versions',
  'branch_not_found',
  'branch_not_protected',
  'branch_not_default',
  'workflow_already_exists',
  'cargo_toml_not_at_root',
  'owner_not_found',
  'admin_transfer_manual',
] as const;
interface Warning {
  code: (typeof WARNINGS)[number];
  message: string;
}

/** What would make releases less safe or stop them. The most important comes first. */
export async function findWarnings(
  { node, githubToken }: Services,
  { full_name, default_branch }: Repository,
  wanted: {
    branch: string | null;
    environment: string;
    workflow_file: string;
    own_build: boolean;
    owner: string;
  },
): Promise<Warning[]> {
  const { branch, environment, workflow_file, own_build, owner } = wanted;
  const source = branch ?? default_branch;
  const about = <T>(path: string) => github<T>(githubToken, `${full_name}/${path}`);
  const file = (path: string) => about(`contents/${path}?ref=${encodeURIComponent(source)}`);
  const [settings, head, workflow, manifest, ownerExists] = await Promise.all([
    about<{ protection_rules?: { type: string }[] }>(`environments/${environment}`),
    about<{ protected: boolean }>(`branches/${encodeURIComponent(source)}`),
    file(`.github/workflows/${workflow_file}`),
    file('Cargo.toml'),
    exists(node, owner),
  ]);
  const isReviewed = settings?.protection_rules?.some(({ type }) => type === 'required_reviewers');

  const warnings: [applies: boolean, code: Warning['code'], message: string][] = [
    [
      !settings,
      'environment_not_found',
      `There is no environment ${environment}. GitHub creates it with the first run, but without protection. Create it before that and require a review.`,
    ],
    [
      Boolean(settings) && !isReviewed,
      'environment_without_reviewers',
      `Nobody has to approve a run in ${environment}. Whoever can ${branch ? `push to ${branch}` : 'push a tag'} can release. Require a review in the settings of the environment.`,
    ],
    [
      branch === null,
      'any_tag_allows_old_versions',
      'A tag can point to any commit, so protecting a branch does not help. Whoever can push a tag decides what gets released, and can bring back an old version. Protect your tags with a ruleset.',
    ],
    [!head, 'branch_not_found', `The repository has no branch ${source}.`],
    [
      branch !== null && head?.protected === false,
      'branch_not_protected',
      `The branch ${branch} is not protected. Everyone with write access can change what a release contains.`,
    ],
    [
      Boolean(head) && source !== default_branch,
      'branch_not_default',
      `GitHub offers to start a workflow only when its file is also on the default branch ${default_branch}.`,
    ],
    [
      Boolean(workflow),
      'workflow_already_exists',
      `The repository has a workflow ${workflow_file} already. Choose another name, or replace it.`,
    ],
    [
      Boolean(head) && !manifest,
      'cargo_toml_not_at_root',
      `The workflow builds in the root of the repository, where there is no Cargo.toml. ${own_build ? 'Set the working-directory of the build step.' : 'Add `directory` to its inputs, with the folder that has one.'}`,
    ],
    [!ownerExists, 'owner_not_found', `Testnet does not know the owner ${owner}.`],
  ];
  return warnings.flatMap(([applies, code, message]) => (applies ? [{ code, message }] : []));
}

async function exists(node: rpc.Server, address: string): Promise<boolean> {
  const accountOf = (id: string) =>
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrPublicKey() });
  const key = StrKey.isValidContract(address)
    ? new Contract(address).getFootprint()
    : xdr.LedgerKey.account(accountOf(address));
  const { entries } = await node.getLedgerEntries(key);
  return entries.length > 0;
}
