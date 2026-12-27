# Security

Nobody has audited Nilkey. Use it on testnet.

## What a release proves

GitHub states that a run of one workflow file, in one environment of one repository, asked for exactly this call. The token also names the commit.

When the rule trusts the [shared workflow](architecture.md#the-shared-workflow), the release also shows where the wasm comes from. That file builds the commit of the run and signs only the result, so nobody can put another wasm in its place.

A build can still go wrong. It runs the code of your dependencies, and an admin of your repository can [send it to another machine](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows#defining-runner-labels). So build the commit again on a machine that you trust:

```bash
npm run rebuild -- e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd
```

The command takes the transaction of a release, here of version 5 of nilkey-example. It checks GitHub's signature, builds the commit that the token names in the [same image](architecture.md#the-shared-workflow), and compares the two files. [We got the same one](../evidence/README.md#a-second-build). This tells you nothing about the code in that commit. You still have to read it, with its dependencies.

In a public repository, our workflows also publish a [GitHub attestation](https://docs.github.com/en/actions/concepts/security/artifact-attestations) of the wasm. It ties the file to the run that built it, and `stellar contract info build` looks it up. The GitHub CLI also checks which workflow signed it. For the same version:

```bash
stellar contract fetch --network testnet --out-file contract.wasm \
  --wasm-hash 52d9a343a255a0e68e727a9bf4ba8c8103a8c741e06f9007a6979dc3e954a2e9
gh attestation verify contract.wasm --repo lidxgoesgiri/nilkey-example \
  --signer-workflow lidxgoesgiri/Nilkey/.github/workflows/release.yml \
  --signer-digest a5492abeafac9f8dd1f2371cda580f067e83b1c5
```

## Who you trust

- **GitHub**, for its signing keys and for what it says about a run.
- **The admins of your repository.** They decide who can push to the release branch and who approves the environment.

  Neither of these two can release alone when the rule also names [a person](install.md#let-a-person-approve-each-release). The contract then wants a signature that GitHub cannot make. A rule for something else, such as the one that publishes in the Registry, does not ask that person.
- **The owner of the release account**, who can change every rule.
- **Perch**, when a [Perch account](install.md#use-a-perch-account) is the admin of your contract. Its code checks the rules there, and ours checks only the token.
- **The Stellar Registry**, when it [deploys the first version](install.md#from-a-workflow-run) of your contract. Its admin can change its code. The run checks which wasm your contract got. Read the admin of the contract yourself after that run.
- **Everything that runs in the job that signs.** Our workflows run only pinned actions there and install nothing. Your rule pins the commit of the shared workflow, so we cannot change it for you.
- **The code of `rotate-keys.yml` at one commit**, for new signing keys. Nobody can change that commit, us included.

You do not have to trust our API. It has no Stellar key, and you can check every release that it shows against the network. A setup plan decides who can release your contract, so [make it on your own computer](install.md#your-own-server) when that contract matters.

## Attacks

Each test below is in the `test` files of [`contracts/`](../contracts). The names in the last column without a test are cases of [`testdata/vectors.json`](../testdata/vectors.json). Workflow runs on GitHub also tried [twelve attacks on testnet](../evidence/README.md#refusals).

| Attack | What stops it | Test or case |
|---|---|---|
| Forge a token, edit a claim, switch the algorithm | The verifier checks the RSA signature before it reads a claim | `refuses_every_changed_byte`, `accepts_exactly_the_valid_wycheproof_signatures` |
| Use the token of a fork, or of a new repository with the old name | GitHub's numeric ids | Case `another_repository`, `another_owner` |
| Use another workflow, branch or environment of the same repository | Checks 13 to 16 of the [protocol](protocol.md#token-checks) | Case `another_workflow`, `another_branch`, `another_environment` |
| Change the shared workflow, or release a wasm that it did not build | A rule pins the commit of that file, and the file signs only its own build | Case `pinned_workflow_at_another_commit` |
| Copy a token from a log or from the network | A token names one call and one nonce | `accepts_a_token_once`, `accepts_a_token_only_for_its_call_and_rule` |
| Run an old release again to bring back old code | Only the first attempt of a run counts | Case `second_attempt` |
| Start the release from outside with `pull_request_target` or `workflow_run` | Four events are allowed | Case `event_pull_request_target`, `event_workflow_run` |
| Release from a prepared machine | Only runners that GitHub hosts | Case `self_hosted_runner` |
| Hide claims in the name of a branch or workflow | A JSON parser reads the token, and text with escapes is refused | Case `workflow_name_that_looks_like_claims` |
| Take over a workflow and call `set_admin` | The policy allows the listed functions only | `allows_only_the_listed_functions_of_the_target` |
| Use one token for two calls | A workflow signs for one call at a time | `lets_a_workflow_sign_for_one_call_at_a_time` |
| Use a rule without its signer | The policy counts the signers | `needs_every_signer_of_the_rule` |
| Release without the person whom a rule names, or claim that they approved | The policy counts the signers, and the account asks the person | `releases_only_with_the_workflow_and_the_person_that_a_rule_names` |
| Take the name of a new contract before its first run | That run deploys only the wasm that it built, stops when the address has a contract, and counts only its own transaction | `deploys a contract` in [`run.test.ts`](../action/src/run.test.ts) |
| Let a workflow change its own account | The account, its owner, its verifier and its policy cannot be targets | `gives_a_workflow_no_power_over_the_account`, `deploys_only_with_valid_rules` |
| Lock the owner out | Rule 0 changes only when the old and the new owner sign | `keeps_the_rule_of_the_owner_unchanged`, `changes_the_owner_when_the_old_and_the_new_one_sign` |
| Install a false signing key | Only a token of the pinned workflow can propose keys, and they wait in public | `gives_every_proposal_its_code`, `a_set_does_not_become_active_before_its_wait_is_over` |
| Send an old key proposal again | A proposal names the active set, and a newer token wins | `a_new_set_vouches_for_the_one_after_it`, `only_a_newer_token_replaces_the_waiting_set` |

## Limits

**Permission to upgrade is full control.** New code can change the admin or move funds. Nilkey removes the key that someone can steal. The people who review the environment still decide what gets released.

**Rules for any tag.** Whoever can push a tag supplies the source and the workflow file. A new run on an old tag can bring old code back. Prefer a rule for a branch, or protect your tags with a ruleset.

**Runs that wait for approval.** A run that waits stays a first attempt. Cancel the ones you do not want.

**Workflows that react to strangers.** A workflow with `actions: write` can start your release workflow, and the contract cannot see who was behind that. It still releases only what is on your branch. We allow it on purpose for our demo contract: [`visitor-release.yml`](../.github/workflows/visitor-release.yml) starts a release when anyone opens an issue. For a real contract, give this right to no workflow that a stranger can trigger, and require a review for the environment.

**The name of a new contract.** Everybody can publish and deploy under a free name in the Registry on testnet. When somebody takes yours before your [first run](install.md#from-a-workflow-run), they control the contract at that address. Your run stops and says so, as long as your workflow has the line `first-version: true`. Without that line it cannot know who deployed the contract, so delete the line only after your own run has done it. If somebody only published your exact wasm under your name, your run still deploys your contract. The name stays theirs, and the Registry refuses your later publications with code 3.

**The build job.** It runs the code of your dependencies, so it can produce a bad wasm together with the matching hash. Compare the hash with a build of your own before you approve. Bad code in a dependency changes that build too, so lock your dependencies and read their updates.

**A person who approves.** `npm run approve` builds the commit again and signs only for the same wasm. It cannot say whether the code is good, so the person still reads everything that changed since the last release. They need a clone for that: GitHub also shows the commits of a fork under the address of your repository. To take an approval back before it ends, change the key of that account, or let the owner remove the rule. The person cannot stop the owner, who can change the contract alone.

**The owner.**

- An owner that is a contract must not accept the release account as its signer. Each would then approve the other, without any key.
- The constructor refuses the owner as a target. `add_context_rule` and `set_owner` cannot know what an owner depends on, so check that before you approve them.
- `set_owner` changes rule 0 and nothing else. List the other rules after a handover.
- People who sign together in a wallet see a hash, not the call. Each of them should compute it with the SDK.
- The owner of our demo needs two of three keys, but all three are on one computer. They show how it works and protect nothing.

**The RPC node.** The SDK refuses to sign when the node asks for anything besides the intended call. It does take the current ledger and the fee from the node. A dishonest node could keep a signature of the owner and use it months later, or let the approval of a person last for months. `npm run approve` prints the last ledger, so that you can compare it with an explorer. Use a node that you trust, and keep little money on the account that pays the fees.

**Moving repositories.** After you transfer your repository, its tokens stop to match and the owner has to add a new rule. A new name has the same effect when the rule trusts a file in your repository. The same holds for Nilkey: our verifiers accept new signing keys only from `lidxgoesgiri/Nilkey`, so this repository has to stay where it is.

**New signing keys.** [`key-watch.yml`](../.github/workflows/key-watch.yml) looks for them every hour. GitHub can be late with that: on 23 December 2026 the first scheduled run came seven hours after its time. Until the verifier has a new key, it refuses the releases that GitHub signs with it (4006). GitHub stops that schedule after 60 days without activity in this repository, and then somebody has to start the workflow. An active key has to sign for the next set. If GitHub replaced all of its keys at once, the verifier could not follow. Owners would then add a rule with a new verifier. If GitHub withdraws a key while it waits, anyone can still activate it until the next proposal removes it.

**Rent.** Stellar archives data when nobody pays rent for it. A release extends the lifetime of the rules, the signing key and the contracts to 30 days. It leaves out the code of the contracts, because rent can rise far: on 22 December 2026, 30 days for this code cost about 45,000 XLM on testnet, 170 times the usual price. [Anyone can pay](install.md#later) for the code. When it expires, the next release restores it and pays for seven days.

## What becomes public

The token stays in the transaction for good. It contains the name of the repository, the commit, the number of the run, the workflow, the environment and the GitHub user who started the run. Keep that in mind for a private repository.
