# Architecture

Nilkey puts a release account between a workflow and your contract. The account is the admin of the contract. It accepts a token that GitHub signed for one workflow run as the signature for one call.

## Parts

| Part | Folder | Job |
|---|---|---|
| Release account | [`contracts/release-account`](../contracts/release-account) | Is the admin of your contract. Has one rule for its owner and one for each workflow. |
| Verifier | [`contracts/oidc-verifier`](../contracts/oidc-verifier) | Checks tokens and stores GitHub's public keys |
| Policy | [`contracts/release-policy`](../contracts/release-policy) | Limits a rule to named functions and fixed arguments, and records each release as an event |
| Demo contract | [`contracts/demo-app`](../contracts/demo-app) | Something to upgrade |
| SDK | [`sdk`](../sdk) | Builds identities, sends releases, signs for the owner or for a person who approves, checks a release again |
| Action | [`action`](../action) | Runs the SDK in the job that signs |
| Shared workflow | [`release.yml`](../.github/workflows/release.yml) | Builds and releases a contract for any repository that calls it |
| API | [`backend`](../backend) | Lists and checks releases, replays attacks, starts the demo workflow, plans an installation |
| Website | [`frontend`](../frontend) | Runs the attacks, shows releases and plans an installation through the API, and follows a run of the demo workflow on GitHub |
| Scripts | [`scripts`](../scripts) | Deployment, demo, second build, approval of a person, end-to-end test, new signing keys |
| Evidence | [`evidence`](../evidence/README.md) | What workflow runs did on testnet, and what the contracts refused |

Everybody on a network shares one verifier and one policy. Each project deploys its own release account. None of the three can be upgraded, and the verifier and the policy have no admin.

A [Perch account](install.md#use-a-perch-account) can take the place of the release account. Its own rules then limit the calls, and our policy has no part in the release.

Your contract stays as it is when it has `upgrade(new_wasm_hash, operator)` or `upgrade(new_wasm_hash)` and accepts a contract as its admin.

The account uses the rules, signers and policies of OpenZeppelin's `stellar-accounts`. We wrote the verifier, the policy and the parts of the account that keep a workflow from changing it.

## One release

1. The job `build` compiles the wasm and hashes it. This job cannot ask GitHub for a token.
2. The job `release` starts, after a review if the environment requires one. The action compares the wasm with the hash and uploads it to the network.
3. The SDK simulates `upgrade` to learn which authorization the account has to sign. It stops when the node asks for anything besides that one call.
4. It hashes the authorization and asks GitHub for a token with this hash as the audience.
5. It puts the token into the transaction and sends it.
6. On the network, the account asks the verifier whether the token is good and the policy whether the rule allows the call. Then your contract replaces its code.
7. The action reads the contract to see that the new code runs, and writes `nilkey-evidence.json` with everything that someone needs to check the release.

[Protocol](protocol.md) has the bytes and every check. An account without rights over anything pays the fee. On testnet the action creates one for each run.

A rule can also name [a person](install.md#let-a-person-approve-each-release), who signs before the run starts. The policy then lets the call pass only with both signatures.

A second step of the job can [publish the wasm in the Stellar Registry](install.md#publish-in-the-stellar-registry). It works in the same way, with another rule and a token of its own.

A third step can [deploy a contract](install.md#from-a-workflow-run) that does not exist yet. The run publishes the wasm and lets the Registry deploy it, with the release account as the admin. A line in your workflow asks for this: `first-version: true`. With it a run never upgrades, and stops when it finds a contract at the address. A run that made this choice by itself could upgrade the contract of a stranger who took the name first, and would call that a success.

## Why two jobs

Whatever runs in a job with `id-token: write` can sign a release. A compiler runs the code of your dependencies, so it must not run there. The job `release` gets the finished wasm, installs nothing and runs actions that are pinned to a commit. [`workflows.test.ts`](../scripts/workflows.test.ts) checks this for our workflows and for those in a plan.

A bad dependency can still change the wasm in the first job. [Security](security.md#limits) says what helps.

## The shared workflow

A rule trusts one workflow file. A plan offers two kinds:

| | `release.yml` of Nilkey | A file in your repository |
|---|---|---|
| The rule pins | The file at one commit | The name of the file and its branch |
| Your repository has | 15 lines that call it | All the steps, for you to change |
| A changed file | Gets `WorkflowCommitMismatch` until the owner [updates the rule](install.md#later) | Releases, once it is on the branch |

With `release.yml`, a release also shows that the wasm was [built from the commit](security.md#what-a-release-proves) that the token names. Its jobs run in your repository and wait for your reviewers. GitHub's token names both sides: your repository, branch and commit, and the file and commit of the workflow that you call. Another job of your repository gets [`WorkflowMismatch`](../evidence/README.md#refusals), also in the same environment.

The build runs in the [image of the Stellar CLI](https://hub.docker.com/r/stellar/stellar-cli) with a fixed digest, so its compiler never changes. It writes the image, the options and the hash of the source into the wasm, in the format of [SEP-58](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0058.md). With that, everyone can [build it again](security.md#what-a-release-proves).

## New signing keys

GitHub replaces its signing keys from time to time. [`key-watch.yml`](../.github/workflows/key-watch.yml) compares the keys that GitHub publishes with the ones in our verifiers. When they differ, [`rotate-keys.yml`](../.github/workflows/rotate-keys.yml) gets a token for the new set and any account can send it to the verifier. The set becomes active after a wait. The verifier trusts the workflow file at one commit, not the person who starts it. [Protocol](protocol.md#signing-keys) has the details.

## The API

The API is one Fastify server on Vercel with a Postgres database. It has no Stellar key, so it cannot change anything on the network.

- **Releases.** When somebody asks for the list, the server first reads the new events of the policy from an RPC node. It takes the transaction of each release, runs `inspectRelease()` and stores the result with the raw data. There is no worker and no queue. The node keeps events for seven days, and the database keeps them longer.
- **Inspections.** Give the server the transaction of any release on testnet, and it checks that release again. The list above has only our own accounts. This request works for all of them, takes the transaction from Horizon and stores nothing.
- **Attacks.** Each attack takes a recorded token of GitHub, changes it or uses it in the wrong place, and simulates the check on testnet. The answer shows the code of the contract.
- **Live releases.** With a GitHub token, the server starts the demo workflow for a visitor. One run goes at a time, and the next one can start five minutes after it ended. The database enforces both. Our server has no token. Its visitors open [an issue](https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md), [`visitor-release.yml`](../.github/workflows/visitor-release.yml) starts the workflow, and the website follows the run through the public API of GitHub.
- **Setup plans.** The server reads a public repository and a contract, and answers with the commands and the workflow to use.

[`api/openapi.yaml`](../api/openapi.yaml) comes from the routes, and a test compares the two.

## Choices

| Choice | Reason |
|---|---|
| The token is the signature. No server signs. | A server with a key would be the thing to steal. |
| The verifier checks RSA in wasm | Soroban has no function for it. The exponent 65537 keeps the calculation short. |
| Numeric ids of the repository and its owner | Names can be registered again after someone gives them up |
| The verifier has no admin | An admin could install a key of their own and release for everybody |
| The Stellar Registry deploys a new contract | A rule names the contract that it may upgrade, so the address has to be known before there is a contract. The Registry derives it from the name. |
| Only the first attempt of a run counts | Anybody with write access can rerun an old release, and GitHub signs that with fresh times |
| The API reads the network when somebody asks | There is no worker to keep running, and a restart loses nothing |
