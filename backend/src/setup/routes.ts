import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { buildSetupPlan, SHARED_WORKFLOW } from '@nilkey/sdk';
import { StrKey } from '@stellar/stellar-sdk';
import { Type } from 'typebox';
import { deployment, hex, PASSPHRASE } from '../platform/chain.ts';
import { Problem, problems } from '../platform/problems.ts';
import { Address, Nullable } from '../platform/schemas.ts';
import type { Services } from '../platform/services.ts';
import { within } from '../platform/wait.ts';
import { describeTarget, findRepository, findWarnings, WARNINGS } from './facts.ts';

// People copy the plan into a terminal and into YAML. No name may have a character with a meaning
// there, and none may look like an option or like the folder above.
const name = (rest: string) => `^[A-Za-z0-9_]${rest}$`;

const Wanted = Type.Object({
  repository: Type.String({
    pattern: '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$',
    examples: ['lidxgoesgiri/Nilkey'],
  }),
  workflow_file: Type.String({
    pattern: name('[A-Za-z0-9._-]{0,99}\\.ya?ml'),
    description: 'The name of the file in .github/workflows',
    examples: ['release.yml'],
  }),
  own_build: Type.Optional(
    Type.Boolean({
      default: false,
      description:
        'Whether the repository builds with steps of its own. Then the rule trusts `workflow_file`, not the shared workflow of Nilkey.',
    }),
  ),
  ref: Type.Union(
    [
      Type.Object({
        kind: Type.Literal('branch'),
        name: Type.String({ pattern: name('[A-Za-z0-9._/-]{0,199}'), examples: ['main'] }),
      }),
      Type.Object({ kind: Type.Literal('any_tag') }),
    ],
    { description: 'From where the workflow may release' },
  ),
  environment: Type.String({
    pattern: name('[A-Za-z0-9._-]{0,99}'),
    description: 'The environment of the job that releases',
    examples: ['production'],
  }),
  cargo_package: Type.String({ pattern: name('[A-Za-z0-9_-]{0,63}'), examples: ['my-contract'] }),
  target: Type.String({ format: 'stellar-contract', description: 'The contract to upgrade' }),
  owner: Type.String({
    format: 'stellar-address',
    description: 'The account or contract that can change the rules later',
  }),
  deployer: Type.Optional(
    Type.String({
      format: 'stellar-account',
      description: 'The account that creates the release account. Without it, this is the owner.',
    }),
  ),
});

const Plan = Type.Object({
  network: Type.String(),
  account: { ...Address, description: 'The address that the release account will have' },
  rule_id: Type.Integer({ description: 'The number of the rule for the workflow' }),
  upgrade_style: Type.Enum(['with_operator', 'hash_only']),
  identity: Type.Object({
    hex: Type.String({ description: 'The identity as the contract stores it' }),
    fields: Type.Object({
      repository: Type.String(),
      repository_id: Type.String(),
      repository_owner_id: Type.String(),
      environment: Type.String(),
      workflow: Type.String({ description: 'The file that the job must come from' }),
      workflow_commit: Nullable(Type.String(), {
        description: 'The commit of that file. Without it, the file comes from the source itself.',
      }),
      ref: Nullable(Type.String(), { description: 'Without it, every tag is fine' }),
    }),
  }),
  steps: Type.Array(
    Type.Object({
      title: Type.String(),
      details: Type.String(),
      command: Nullable(Type.String(), { description: 'For bash' }),
    }),
  ),
  workflow: Type.Object({ path: Type.String(), yaml: Type.String() }),
  warnings: Type.Array(Type.Object({ code: Type.Enum(WARNINGS), message: Type.String() }), {
    description: 'The most important comes first',
  }),
});

const invalid = (field: string, problem: string) =>
  new Problem('invalid-request', undefined, { errors: [{ field: `body.${field}`, problem }] });

export const setupRoutes: FastifyPluginAsyncTypebox<Services> = async (app, services) => {
  const { verifier, policy, demo_account } = deployment.contracts;
  const nilkey = {
    network: deployment.network,
    passphrase: PASSPHRASE,
    verifier: verifier.id,
    policy: policy.id,
    accountWasm: demo_account.wasm_hash,
  };

  const response = {
    200: Plan,
    ...problems(
      ...(['invalid-request', 'payload-too-large', 'unsupported-media-type'] as const),
      ...(['repository-unavailable', 'target-unsupported'] as const),
      ...(['upstream-failed', 'upstream-timeout'] as const),
    ),
  };
  app.post(
    '/setup-plans',
    {
      // Each plan costs five requests to GitHub, which allows us a limited number.
      config: { rateLimit: { max: 10, timeWindow: 5 * 60_000 } },
      schema: {
        operationId: 'createSetupPlan',
        summary: 'Plans how a repository gets the right to release a contract',
        body: Wanted,
        response,
      },
    },
    async ({ body }) => {
      const {
        target,
        owner,
        deployer = owner,
        environment,
        workflow_file,
        own_build = false,
      } = body;
      if (owner === target) {
        throw invalid(
          'owner',
          'is the contract to upgrade, so the workflow could replace its code',
        );
      }
      if (!StrKey.isValidEd25519PublicKey(deployer)) {
        throw invalid('deployer', 'is needed, because a contract cannot send a transaction');
      }
      const branch = body.ref.kind === 'branch' ? body.ref.name : null;
      const collect = async () => {
        const repository = await findRepository(services.githubToken, body.repository);
        const wanted = { branch, environment, workflow_file, own_build, owner };
        const [contract, warnings] = await Promise.all([
          describeTarget(services.node, target),
          findWarnings(services, repository, wanted),
        ]);
        return { repository, contract, warnings };
      };
      const { repository, contract, warnings } = await within(8_000, collect());
      if (contract.adminArgument === null) {
        const message = 'The contract has no set_admin(Address), so there is no command for it.';
        warnings.push({ code: 'admin_transfer_manual', message });
      }

      const ref = branch && `refs/heads/${branch}`;
      const ownPath = `${repository.full_name}/.github/workflows/${workflow_file}`;
      const workflow = own_build
        ? { workflowPath: ownPath, workflowCommit: null }
        : SHARED_WORKFLOW;
      const { identity, ruleId, ...plan } = buildSetupPlan({
        nilkey,
        identity: {
          repositoryId: BigInt(repository.id),
          repositoryOwnerId: BigInt(repository.owner.id),
          environment,
          ref,
          ...workflow,
        },
        workflowFile: workflow_file,
        cargoPackage: body.cargo_package,
        ...{ target, owner, deployer, ...contract },
      });
      const fields = {
        repository: repository.full_name,
        repository_id: `${repository.id}`,
        repository_owner_id: `${repository.owner.id}`,
        environment,
        workflow: workflow.workflowPath,
        workflow_commit: workflow.workflowCommit,
        ref,
      };
      return {
        ...plan,
        network: nilkey.network,
        rule_id: ruleId,
        upgrade_style: contract.upgradeStyle,
        identity: { hex: hex(identity), fields },
        warnings,
      };
    },
  );
};
