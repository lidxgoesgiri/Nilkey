# Install Nilkey

After this, one workflow in your repository can upgrade one of your contracts, and GitHub stores no key for it. Nilkey runs on testnet.

You need:

- A contract with `upgrade(new_wasm_hash, operator)` or `upgrade(new_wasm_hash)`. When it is on testnet already, you also need the key of its admin. When it is not, a run can [deploy the first version](#deploy-the-first-version).
- An owner: the account or contract that can change the rules later. The owner can also take your contract back, so choose an account that needs several signatures.
- A public GitHub repository with the source of the contract. A private one needs [your own server](#your-own-server).
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli) 30.1.0 and Node.js 22.18 or newer.

## Deploy the first version

Skip this when your contract is on testnet already.

### From a workflow run

The release account is the admin of the contract from the start, so no key is ever the admin. Your contract needs `upgrade` and a constructor that takes one address, the admin. [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example/blob/main/src/lib.rs) is a small one with both. If you have no code yet, start with a copy of its `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml` and `src`.

1. [Choose who approves a release](#1-choose-who-approves-a-release).
2. Ask for a plan in a clone of Nilkey, after `npm ci`. This prints the steps and writes the workflow file:

   ```bash
   npm run first-version --silent -- --repository owner/repository --package my-contract \
     --call upgrade-hash-only --owner G... > release.yml
   ```

   Write `--call upgrade` when your contract has `upgrade(new_wasm_hash, operator)`. The contract gets the name of the package, and the job runs in the environment `production`. Change that with `--name` and `--environment`.
3. Follow the steps. You create the release account, test the key of its owner, commit the workflow and start it.
4. When the run has deployed your contract, delete the line `first-version: true` from the workflow, for example together with your next change. Every run after that upgrades the contract.

The run publishes your wasm in the [Stellar Registry](#publish-in-the-stellar-registry) and lets the Registry deploy it. The address of the contract follows from its name, so the rules of the release account can name the contract before there is one.

A name belongs to whoever uses it first. With that line in the workflow, a run stops when it finds a contract at the address. If your own run did not deploy this contract, somebody else controls it. Then keep the line, ask for a plan with another `--name` and create its release account.

We [took nilkey-example through this](../evidence/README.md#a-contract-that-a-run-deployed) on testnet.

### From your own computer

Do this when your constructor takes other arguments. You deploy once with a key. GitHub never gets that key, and it has no rights anymore after you [hand the contract over](#3-follow-the-steps-of-the-plan).

Your contract needs `upgrade` and a way to change its admin. You need [Rust](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup) to build it. For a package with the name `my-contract`:

```bash
stellar keys generate admin --network testnet --fund
stellar contract build
stellar contract deploy --network testnet --source admin \
  --wasm target/wasm32v1-none/release/my_contract.wasm -- --admin admin
```

What follows `--` goes to the constructor. The last command prints the address of the contract, which is the `target` in your request for a plan.

Until the handover, this one key controls the contract, so let the contract hold nothing of value. Your first release then replaces the wasm from your computer with one that a run built.

We [deployed a contract](https://stellar.expert/explorer/testnet/tx/d90b1d3ad53dccf411323ae4c351c04381a37af14138fd2bb6fffdbdd2823e5b) like this, with the wasm of nilkey-example, and [handed it over](https://stellar.expert/explorer/testnet/tx/f1d4863140f92f610654287f2f3c2a068fbe65ca684cc7af0922f34f2c2dece0) to a release account.

## 1. Choose who approves a release

Create an environment in the settings of your repository, for example `production`, and add required reviewers. Whoever approves a run in this environment approves the upgrade. Protect the branch that you release from.

## 2. Ask for a plan

```bash
curl https://nilkey-api.vercel.app/api/v1/setup-plans -o plan.json \
  -H 'content-type: application/json' -d '{
    "repository": "owner/repository",
    "workflow_file": "release.yml",
    "ref": { "kind": "branch", "name": "main" },
    "environment": "production",
    "cargo_package": "my-contract",
    "target": "C... the contract to upgrade",
    "owner": "G... who can change the rules"
  }'
```

Add `"deployer": "G..."` when another account sends the first transaction. An owner that is a contract needs this. With `{ "kind": "any_tag" }` as the `ref`, each pushed tag releases. Read the [limits](security.md#limits) before you choose that.

The plan has a short workflow for your repository. It calls [`release.yml`](../.github/workflows/release.yml) of Nilkey, which builds your contract with Rust 1.100.1 and releases it. Add `"own_build": true` when your build needs another version of Rust or other steps, or when your repository has symlinks or submodules. You then get all the steps to change, and the release account trusts the file in your repository. [Architecture](architecture.md#the-shared-workflow) compares the two.

This prints the plan and writes the workflow file. It stops when there is a file with that name already:

```bash
node -e "
const { warnings, steps, workflow, ...problem } = require('./plan.json');
if (!steps) throw problem;
for (const { message } of warnings) console.log('WARNING', message);
for (const { title, details, command } of steps) console.log('\n## ' + title + '\n' + details + '\n\n' + (command ?? ''));
require('fs').mkdirSync('.github/workflows', { recursive: true });
require('fs').writeFileSync(workflow.path, workflow.yaml, { flag: 'wx' });
"
```

Fix what the warnings say before you go on. The most important one comes first.

## 3. Follow the steps of the plan

1. **Create the release account.** The command prints its address, which has to be the `account` of the plan.
2. **Test the key of the owner.** This changes nothing. After the next step, only the owner can correct a mistake, so do not skip it.
3. **Hand the contract over.** From now on, the contract obeys the release account. The old key of the admin has no rights anymore.
4. **Commit the workflow and start a release.** The page of the run links the transaction. The run succeeds only when the contract runs the new wasm.

The artifact `evidence` of the run has the token and the hashes, also after a refusal.

## When a run is refused

The run shows the code of the contract and what to do. These are the usual reasons:

| Code | Reason |
|---|---|
| 4006 `UnknownKey` | GitHub signs with a new key that the verifier does not have yet |
| 4012 `EnvironmentMismatch` | The job names another environment, or none |
| 4013 `WorkflowMismatch` | The rule trusts another workflow file |
| 4014 `WorkflowCommitMismatch` | Your workflow calls `release.yml` at another commit than the [rule names](#later) |
| 4015 `RefMismatch` | The run started from another branch |
| 4017 `RerunNotAllowed` | Somebody pressed "Re-run". Start a new run. |
| 4105 `SignersMissing` | The rule also names [a person](#let-a-person-approve-each-release), who has not approved this release |

[Protocol](protocol.md#token-checks) lists all of them.

## Later

Run these in a clone of Nilkey after `npm ci`. The file `.env` has the secret keys of the owner, with commas between them: `OWNER_KEYS=S...,S...`

**Stop the workflow.** It can release nothing after this:

```bash
npm run owner -- revoke --account C... --rule 1
```

**Use the newest `release.yml`.** The rule names its commit, so your releases stop when only your workflow changes. The owner updates the rule in two calls, and the command prints the commit for your workflow:

```bash
npm run owner -- update-workflow --account C... --rule 1
```

A rule for the [Stellar Registry](#publish-in-the-stellar-registry) needs the same. Read what changed in `release.yml` first, because the new commit gets the right to release.

**Take your contract back, or move it.** The owner can make any call as the release account. Save this as `move.ts`, fill in the addresses and run `node --env-file=.env move.ts`:

```ts
import { keypairSigner, ownerCall, testnetFeePayer } from '@nilkey/sdk';
import { Address, Keypair, Networks, rpc } from '@stellar/stellar-sdk';

const node = new rpc.Server('https://soroban-testnet.stellar.org');
const keys = `${process.env.OWNER_KEYS}`.split(',').map((secret) => Keypair.fromSecret(secret));
const { txHash } = await ownerCall({
  rpc: node,
  passphrase: Networks.TESTNET,
  account: 'C... the release account',
  call: {
    contract: 'C... your contract',
    function: 'set_admin',
    args: [new Address('G... the new admin').toScVal()],
  },
  signEntry: keypairSigner(Networks.TESTNET, ...keys),
  feePayer: await testnetFeePayer(node),
});
console.log(txHash);
```

**Pay the rent of the code.** Releases do not extend the [lifetime of the code](security.md#limits) that all release accounts share. Anyone can do it. `npm run verify:deployment` shows how many days are left. The first command below lists the hashes, and the second one pays for 90 days:

```bash
curl -s https://nilkey-api.vercel.app/api/v1/network
stellar contract extend --network testnet --source <any funded key> --wasm-hash <hash> --ledgers-to-extend 1555200
```

**Rename the environment or release from another branch.** The rule names both, so releases stop. Ask for a new plan, create its release account, and move the contract there with the script above. Your repository and your workflow file can get a new name, unless you build with steps of your own.

**An owner that is a contract** signs in its own way. Give `ownerCall()` a `signEntry` that lets your wallet sign the entry it gets.

**An admin that has to accept.** Some contracts hand over in two steps. Start the transfer with the old admin, then let the owner call the function that accepts it with the script above.

## Let a person approve each release

A rule can name a person besides the workflow. The contract then wants GitHub's signature and theirs, so neither GitHub nor an admin of your repository can use that rule alone. Do this when your contract holds something of value.

The owner adds the person by the address of their Stellar account:

```bash
npm run owner -- add-approver --account C... --rule 1 --approver G...
```

Your workflow needs a field for the approval. Change how it starts, and add a last line to it:

```yaml
on:
  workflow_dispatch:
    inputs:
      approval: { description: What npm run approve printed }
```

```yaml
      approval: ${{ inputs.approval }}
```

A release now takes two runs of the same commit. Push nothing to the branch between them, because a new commit gives another wasm.

1. Start the workflow and leave the field empty. The run builds the wasm, and the contract refuses it with 4105. The page of the run shows a command for the person.
2. In a clone of your repository, the person reads everything that changed since the last release: `git diff <commit of that release> <commit>`. Then they run the command in a clone of Nilkey. It [builds the commit again](security.md#what-a-release-proves), stops when that gives another wasm, and prints the approval as its last line.
3. Start the workflow again, with the approval in the field.

An approval is for one wasm, one contract and one rule. It works once and ends after a day. You can send it in a chat, because it does nothing without a run of your workflow.

The command needs git, Docker and the secret key of the person, as `APPROVER_KEYS=S...` in the file `.env`. Never store that key in GitHub. The build runs code of your repository in a container. To keep the key away from it, run `npm run rebuild` with the same repository, commit and hash on one computer. Then run `approve` on the one that has the key, without `--repository` and `--commit`.

A rule can name one person, and there is no command yet that collects the signatures of several. The rule that [publishes in the Registry](#publish-in-the-stellar-registry) does not ask anybody. To release without a person again, run `remove-approver` with the same account and rule.

The rule has to name a `release.yml` that knows the field. If you installed Nilkey before 26 December 2026, [update it](#later) first. With steps of your own, give the `approval` to the action. The person then builds the wasm as your steps do and also leaves out `--repository` and `--commit`. We have not tried this with a Perch account.

## Publish in the Stellar Registry

The run that upgrades your contract can also publish the wasm in the [Stellar Registry](https://stellarscaffold.org/docs/registry), where others deploy it by its name. When a run [deployed your contract](#from-a-workflow-run), your plan had all of this. For any other contract, the owner allows it with a second rule. It covers one name, and your release account as the author:

```bash
npm run owner -- allow-publish --account C... --rule 1 --name my-contract
```

The command prints the number of the new rule. To stop the workflow later, revoke both. Add three inputs to your workflow, below `package`:

```yaml
      registry-name: my-contract
      registry-version: 0.1.${{ github.run_number }}
      registry-rule-id: 2
```

With steps of your own, add a second step after the upgrade instead, as in [`release.yml`](../.github/workflows/release.yml), and upload `nilkey-*.json` as the evidence, because each step writes its own file.

The wasm goes to the registry `unverified` on testnet. Everybody can publish there, and a name belongs to the first author who uses it. [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example/blob/main/.github/workflows/release.yml) has the whole file.

When the Registry refuses, the run shows a code of the Registry: 3 when somebody else has the name, 5 when there is a contract with this name, 8 when the version is not higher than the last one, 11 when the Registry has this wasm already.

## Use a Perch account

[Perch](https://github.com/stellar-registry/perch) is a smart account from the Stellar Registry project. When a Perch account is the admin of your contract, the workflow can sign for that account. You need no release account then, and your contract keeps its admin.

1. Ask for a [plan](#2-ask-for-a-plan) with the Perch account as the `owner` and any account as the `deployer`. Do not run its steps. You need the `hex` of its `identity` and its workflow.
2. As the owner of the Perch account, call its function `apply_grant` with the number 1 and the bytes of this document:

   ```json
   {
     "network": "Test SDF Network ; September 2015",
     "rules": [
       {
         "functions": ["upgrade"],
         "name": "upgrade",
         "principals": { "signers": ["release"], "type": "all" },
         "scope": { "address": "C... your contract", "type": "contract" }
       },
       {
         "args": [
           { "index": 0, "pred": { "type": "string-in", "values": ["my-contract"] } },
           { "index": 1, "pred": { "type": "is-self" } }
         ],
         "functions": ["publish_hash"],
         "name": "publish",
         "principals": { "signers": ["release"], "type": "all" },
         "scope": {
           "address": "CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S",
           "type": "contract"
         }
       }
     ],
     "signers": [
       {
         "id": "release",
         "key": "the hex of the identity",
         "verifier": "CBW7SDPGKWEY5Y2NK5UG52QYCVBC7KCGZCL4FDCN56KRTT72AEV6PIVM"
       }
     ],
     "version": 1
   }
   ```

   The second rule is for the [Stellar Registry](#publish-in-the-stellar-registry). Leave it out when you do not publish. When your contract has `upgrade(new_wasm_hash, operator)`, add `"args": [{ "index": 1, "pred": { "type": "is-self" } }]` to the first rule.
3. Write the address of the Perch account into the workflow as the `account`. Commit it and start a release.

If this is the first grant of the account, its rules get the numbers 1 and 2, which the workflow expects. The function `grant` of the account shows them. Add other numbers to the workflow as `rule-id` and `registry-rule-id`.

Perch does not know our verifier and tells wallets to warn you about it before you sign. The verifier decides who can use these two rules, and nobody can change its code. [Security](security.md#who-you-trust) says whom you trust. Perch refuses a grant for the account itself, so the workflow cannot become its owner.

To stop the workflow, call `remove_grant` with the number 1. To use a newer `release.yml`, call `apply_grant` with the same number and the identity of a new plan. The commands `npm run owner` are only for release accounts.

[nilkey-example](https://github.com/lidxgoesgiri/nilkey-example#with-a-perch-account) releases a contract in this way. Smart accounts made with OpenZeppelin's library before 0.8.0 do not work, because they [sign another digest](protocol.md#what-a-token-approves).

## Your own server

A plan decides who can release your contract. To get it without our server, run these in a clone of Nilkey and send the request of step 2 to `http://localhost:3000`:

```bash
npm ci
npm run dev
```

This also works for a private repository. Put a [fine-grained token](https://github.com/settings/personal-access-tokens/new) that can read its actions and contents into the file `.env` as `GITHUB_PAT`. Know two things before you release from there:

- Each release [publishes](security.md#what-becomes-public) names from your repository on the network.
- On GitHub Free, Pro and Team, only public repositories can [require reviewers](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#required-reviewers).
