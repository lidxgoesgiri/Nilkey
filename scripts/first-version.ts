/**
 * Plans a contract that does not exist yet. A run of your workflow deploys its first version, with a
 * release account as the admin, so no key ever controls the contract.
 *
 *   npm run first-version -- --repository owner/name --package my-contract \
 *     --call upgrade-hash-only --owner G…
 *
 * The constructor has to take one address, the admin. This sends nothing. It prints the steps, and on
 * stdout the workflow. These are optional:
 *
 *   --name         the name in the Stellar Registry. Without it, this is the package.
 *   --environment  the environment of the job that releases. Without it, `production`.
 *   --branch       from where to release. Without it, the default branch of the repository.
 *   --workflow     the name of the file in .github/workflows. Without it, `release.yml`.
 *   --deployer     the account that creates the release account. Without it, the owner.
 */
import { parseArgs } from 'node:util';
import {
  buildSetupPlan,
  installedWasm,
  type NilkeyError,
  publishedWasm,
  readContract,
  registryContract,
  SHARED_WORKFLOW,
} from '@nilkey/sdk';
import { StrKey, xdr } from '@stellar/stellar-sdk';
import { findRepository, findWarnings } from '../backend/src/setup/facts.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { node, passphrase, REGISTRY } from './testnet.ts';

const { values } = parseArgs({
  options: {
    repository: { type: 'string', default: '' },
    package: { type: 'string', default: '' },
    call: { type: 'string', default: '' },
    owner: { type: 'string', default: '' },
    name: { type: 'string' },
    environment: { type: 'string', default: 'production' },
    branch: { type: 'string' },
    workflow: { type: 'string', default: 'release.yml' },
    deployer: { type: 'string' },
  },
});
const { package: cargoPackage, call, owner, environment, workflow: workflowFile } = values;
const { name = cargoPackage, deployer = owner } = values;
if (!cargoPackage) throw new Error('Add the cargo package of the contract: --package my-contract');
if (!/^[a-z][\w-]{0,63}$/i.test(name)) {
  const rule = 'up to 64 letters, digits, - and _, and starts with a letter';
  throw new Error(`A name in the Registry has ${rule}: --name my-contract`);
}
// There is no wasm yet that could tell this, and the rule depends on it.
if (call !== 'upgrade' && call !== 'upgrade-hash-only') {
  const kinds = '--call upgrade for upgrade(new_wasm_hash, operator), or --call upgrade-hash-only';
  throw new Error(`Say which upgrade the contract has: ${kinds} for upgrade(new_wasm_hash)`);
}
if (!StrKey.isValidContract(owner) && !StrKey.isValidEd25519PublicKey(owner)) {
  throw new Error('Add the account or contract that can change the rules later: --owner G…');
}
if (!StrKey.isValidEd25519PublicKey(deployer)) {
  throw new Error('A contract cannot send a transaction, so add an account: --deployer G…');
}

/** The code with which the Registry says that no contract has a name. */
const NO_SUCH_CONTRACT = 4;
/** The Registry also gives names to contracts that somebody deployed without it. */
async function namedContract() {
  const args = [xdr.ScVal.scvString(name)];
  const call = { contract: REGISTRY, function: 'fetch_contract_id', args };
  try {
    return (await readContract({ rpc: node, passphrase, call })).value;
  } catch (error) {
    if ((error as NilkeyError).contractError === NO_SUCH_CONTRACT) return undefined;
    throw error;
  }
}
const wasm = { rpc: node, passphrase, registry: REGISTRY, name };
const target = registryContract(passphrase, REGISTRY, name);
if ((await publishedWasm(wasm)) || (await installedWasm(node, target)) || (await namedContract())) {
  throw new Error(`The Registry has the name ${name} already. Choose another one with --name`);
}

const githubToken = process.env.GITHUB_PAT;
const repository = await findRepository(githubToken, values.repository);
const { branch = repository.default_branch } = values;
const wanted = { branch, environment, workflow_file: workflowFile, own_build: false, owner };
const warnings = await findWarnings({ node, githubToken }, repository, wanted);

const { verifier, policy, demo_account } = deployment.contracts;
const plan = buildSetupPlan({
  nilkey: {
    ...{ network: deployment.network, passphrase, accountWasm: demo_account.wasm_hash },
    ...{ verifier: verifier.id, policy: policy.id },
  },
  identity: {
    repositoryId: BigInt(repository.id),
    repositoryOwnerId: BigInt(repository.owner.id),
    environment,
    ref: `refs/heads/${branch}`,
    ...SHARED_WORKFLOW,
  },
  ...{ workflowFile, cargoPackage, target, newContract: { registry: REGISTRY, name } },
  upgradeStyle: call === 'upgrade' ? 'with_operator' : 'hash_only',
  ...{ adminArgument: null, owner, deployer },
});
for (const { message } of warnings) console.error(`WARNING ${message}\n`);
for (const { title, details, command } of plan.steps) {
  console.error(`## ${title}\n${details}\n${command ? `\n${command}\n` : ''}`);
}
console.error(`## ${plan.workflow.path}`);
process.stdout.write(plan.workflow.yaml);
