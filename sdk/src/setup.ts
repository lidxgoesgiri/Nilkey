import { Address, hash, StrKey, xdr } from '@stellar/stellar-sdk';
import { type ContractCall, calls } from './call.ts';
import { encodeIdentity, type IdentitySource } from './identity.ts';

/** Our workflow that builds and releases for other repositories, at the commit that a rule trusts. */
export const SHARED_WORKFLOW = {
  workflowPath: 'lidxgoesgiri/Nilkey/.github/workflows/release.yml',
  workflowCommit: 'ab2d5343fdf304e3949687c8dcb23549fd5c0617',
};

export interface SetupInput {
  /** What is on the network already. */
  nilkey: {
    network: string;
    passphrase: string;
    verifier: string;
    policy: string;
    /** The hash of the wasm of a release account. */
    accountWasm: string;
  };
  /**
   * The workflow that gets the right to release. With `SHARED_WORKFLOW` the repository only calls it.
   * Otherwise the plan contains every step, so that the repository can build in its own way.
   */
  identity: IdentitySource;
  /** The name of the file in `.github/workflows` that starts a release. */
  workflowFile: string;
  /** The package that the workflow builds. */
  cargoPackage: string;
  /** The contract that it upgrades. */
  target: string;
  /**
   * For a contract that does not exist yet: the Stellar Registry, and the name under which a run
   * publishes the wasm and deploys the contract. `target` is then the `registryContract` of both.
   * The constructor has to take one address, the admin. This needs `SHARED_WORKFLOW`.
   */
  newContract?: { registry: string; name: string };
  /** Whether `upgrade` takes the hash and an operator, or only the hash. */
  upgradeStyle: 'with_operator' | 'hash_only';
  /** The name of the argument of `set_admin`. `null` when the contract has no such function. */
  adminArgument: string | null;
  /** Who can change the rules later. */
  owner: string;
  /** Who sends the first transaction. The address of the release account depends on it. */
  deployer: string;
}

export interface SetupPlan {
  /** The address that the release account will have. */
  account: string;
  ruleId: number;
  identity: Uint8Array;
  /** In this order. The commands are for bash. A step without a command is done by hand. */
  steps: { title: string; details: string; command: string | null }[];
  workflow: { path: string; yaml: string };
}

/** The rules of a new account have the numbers after 0, which is the rule of the owner. */
const RULE_ID = 1;

/**
 * Plans how a contract gets a workflow as its only releaser. The commands and the workflow contain
 * the input as it is, so names must not have characters with a meaning in bash or YAML.
 */
export function buildSetupPlan(input: SetupInput): SetupPlan {
  const { nilkey, target, newContract, owner, deployer, adminArgument } = input;
  const identity = encodeIdentity(input.identity);
  const salt = hash(`nilkey:setup:v1:${target}:${owner}:${hex(identity)}`);
  const account = contractAddress(nilkey.passphrase, deployer, salt);
  const path = `.github/workflows/${input.workflowFile}`;
  const { ref, workflowCommit } = input.identity;

  const anyWasm = new Uint8Array(32);
  const upgrade =
    input.upgradeStyle === 'with_operator'
      ? calls.upgrade(target, anyWasm, account)
      : calls.upgradeHashOnly(target, anyWasm);
  const workflow = hex(identity);
  const rules = [{ name: 'upgrade', target, identity: workflow, calls: [allow(upgrade, [0])] }];
  if (newContract) {
    const { registry, name } = newContract;
    // Every wasm and every version, but only under this name and with this account in control.
    const publish = allow(calls.registryPublish(registry, name, account, anyWasm, ''), [2, 3]);
    const deploy = allow(calls.registryDeploy(registry, name, account, ''), [1]);
    rules.push({ name: 'publish', target: registry, identity: workflow, calls: [publish, deploy] });
  }

  const handover = {
    title: 'Hand the contract over to the release account',
    details: adminArgument
      ? 'Here `admin` is the name of the key that is the admin of the contract now. From then on, only the workflow and the owner can upgrade the contract.'
      : `Make ${account} the admin of the contract in the way that the contract offers. When the new admin has to accept, its owner can do that through \`ownerCall()\` of the SDK.`,
    command:
      adminArgument &&
      lines(
        `stellar contract invoke --network ${nilkey.network} --source admin --id ${target}`,
        `-- set_admin --${adminArgument} ${account}`,
      ),
  };
  const start = ref
    ? `Save it as ${path} on ${ref.replace('refs/heads/', 'the branch ')}, then start it in the Actions tab of the repository.`
    : `Save it as ${path}, then push a tag such as v1.0.0.`;

  return {
    account,
    ruleId: RULE_ID,
    identity,
    steps: [
      {
        title: 'Create the release account',
        details: `Here \`deployer\` is the name of your key for ${deployer} in the Stellar CLI. The command ends with the address ${account}.`,
        command: lines(
          `stellar contract deploy --network ${nilkey.network} --source deployer`,
          `--wasm-hash ${nilkey.accountWasm}`,
          `--salt ${hex(salt)}`,
          `-- --owner ${owner}`,
          `--verifier ${nilkey.verifier}`,
          `--policy ${nilkey.policy}`,
          `--rules '${JSON.stringify(rules)}'`,
        ),
      },
      {
        title: 'Test the key of the owner',
        details: StrKey.isValidContract(owner)
          ? 'Let the owner call `update_context_rule_name` of the release account through `ownerCall()` of the SDK. An owner that cannot do this can never change the rules.'
          : 'Run this in a clone of Nilkey that has the secret key of the owner as OWNER_KEYS in the file .env. It changes nothing. An owner that cannot do this can never change the rules.',
        command: StrKey.isValidContract(owner)
          ? null
          : `npm run owner -- test --account ${account} --rule ${RULE_ID}`,
      },
      ...(newContract ? [] : [handover]),
      {
        title: `Commit the workflow and ${newContract ? 'deploy the first version' : 'start a release'}`,
        details: newContract ? `${start} The contract gets the address ${target}.` : start,
        command: null,
      },
      ...(newContract ? [upgradesFromNowOn] : []),
    ],
    workflow: { path, yaml: head(input) + (workflowCommit ? call : ownSteps)(input, account) },
  };
}

/** For a contract that did not exist. Whoever took the name first could have one at the address. */
const upgradesFromNowOn = {
  title: 'Delete the line `first-version: true`',
  details:
    'Do this once your run has deployed the contract, for example together with your next change. With that line a run never upgrades: it stops when it finds a contract. If the contract is not from your run, somebody else controls it. Then keep the line and choose another name.',
  command: null,
};

/** The address of a contract follows from who deploys it and a salt, so it is known in advance. */
export function contractAddress(passphrase: string, deployer: string, salt: Uint8Array): string {
  const address = new Address(deployer).toScAddress();
  const from = new xdr.ContractIdPreimageFromAddress({ address, salt });
  const preimage = new xdr.HashIdPreimageContractId({
    networkId: hash(passphrase),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(from),
  });
  return StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(preimage).toXdr()));
}

/** The address that the Stellar Registry gives to a contract. It follows from the name alone. */
export const registryContract = (passphrase: string, registry: string, name: string): string =>
  // To the Registry, `My_Contract` is `my-contract`.
  contractAddress(passphrase, registry, hash(name.toLowerCase().replaceAll('_', '-')));

/** Allows a call with these arguments. Only the ones at the free places may be others. */
const allow = ({ function: name, args }: ContractCall, free: number[]) => ({
  function: name,
  pinned: Object.fromEntries(
    args.flatMap((arg, place) => (free.includes(place) ? [] : [[place, hex(hash(arg.toXdr()))]])),
  ),
});

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const lines = (...parts: string[]) => parts.join(' \\\n  ');

const head = ({ nilkey, identity }: SetupInput) => `\
# Builds the contract and upgrades it on ${nilkey.network}. The run itself signs the upgrade, so there is no key
# to store, neither here nor in the settings of the repository.
name: release
on: ${identity.ref ? '{ workflow_dispatch: }' : "{ push: { tags: ['v*'] } }"}
permissions: {}
`;

const call = (
  { identity, target, newContract, upgradeStyle, cargoPackage }: SetupInput,
  account: string,
) => `\
jobs:
  release:
    # The release account trusts this workflow only at this commit.
    uses: ${identity.workflowPath}@${identity.workflowCommit}
    permissions: { contents: read, id-token: write, attestations: write }
    with:
      environment: "${identity.environment}"
      account: ${account}
      contract: ${target}
${upgradeStyle === 'hash_only' ? '      call: upgrade-hash-only\n' : ''}\
      package: "${cargoPackage}"
${newContract ? publication(newContract.name) : ''}`;

const publication = (name: string) => `\
      registry-name: "${name}"
      registry-version: 0.1.\${{ github.run_number }}
      # Delete the next line once a run has deployed the contract, and not before.
      first-version: true
`;

const ownSteps = (input: SetupInput, account: string) => `\
concurrency: { group: release, cancel-in-progress: false }
jobs:
  build:
    runs-on: ubuntu-latest
    permissions: { contents: read }
    outputs:
      sha256: \${{ steps.wasm.outputs.sha256 }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: stellar/stellar-cli@91ab0ef30cfe5c01264433970f496d54fac70b7a # v30.1.0
        with: { version: 30.1.0 }
      - run: rustup target add wasm32v1-none
      - run: >-
          stellar contract build --locked --package ${input.cargoPackage} --out-dir out
          --meta "source_repo=github:$GITHUB_REPOSITORY"
      - id: wasm
        run: |
          mv out/*.wasm contract.wasm
          echo "sha256=$(sha256sum contract.wasm | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with: { name: wasm, path: contract.wasm, if-no-files-found: error }
  release:
    needs: build
    runs-on: ubuntu-latest
    environment: "${input.identity.environment}"
    # Whatever runs in this job can sign, so it installs nothing and runs only pinned actions.
    permissions: { id-token: write, attestations: write }
    steps:
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with: { name: wasm }
      - uses: lidxgoesgiri/Nilkey/action@06c341e9db84a4a5ed1093ba2f4f7b3bb346013e
        with:
          network: ${input.nilkey.network}
          account: ${account}
          rule-id: ${RULE_ID}
          contract: ${input.target}
          wasm: contract.wasm
          wasm-sha256: \${{ needs.build.outputs.sha256 }}
${input.upgradeStyle === 'hash_only' ? '          call: upgrade-hash-only\n' : ''}\
      # The chain shows which run released this wasm. This shows that the same run built it.
      - if: \${{ !github.event.repository.private }}
        uses: actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6 # v4.2.2
        with: { subject-path: contract.wasm }
      # Also after a refusal: the file has everything that someone needs to check the run.
      - if: always()
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with: { name: evidence, path: nilkey-evidence.json, if-no-files-found: ignore }
`;
