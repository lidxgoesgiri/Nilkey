# Nilkey

**Upgrade a Stellar contract from GitHub Actions without storing a key that can do it.**

Testnet only. Not audited.

[Website](https://nilkey.vercel.app) · [Install](docs/install.md) · [How it works](docs/architecture.md) · [Protocol](docs/protocol.md) · [Security](docs/security.md) · [API](api/openapi.yaml)

## Why

A team that releases Stellar contracts from GitHub Actions stores a secret key in GitHub. Whoever gets that key can replace the contract. On 22 December 2026, at least 88 public repositories did this.[^count] [See whether yours does](https://nilkey.vercel.app/check).

With Nilkey, the admin of your contract is a release account: a contract that accepts GitHub's signature. GitHub signs a token for each workflow run that asks for one. The run asks for a token that names one exact call, and puts it into the transaction. The release account then checks GitHub's RSA signature, the repository, the workflow file, the branch, the environment and the call. All of this happens on Stellar. No server decides anything, ours included.

A run can also [deploy the first version](docs/install.md#from-a-workflow-run) of a contract. The release account is then its admin from the start, so no key is ever the admin.

A run from a fork, another branch or another workflow gets a token too, and the contract refuses it.

[![The lab of the website: the contract refuses a token at check 13 of 21, because its job ran in another environment](docs/images/attack-refused.png)](https://nilkey.vercel.app/lab?attack=other-environment)

GitHub signed this token for a job in another environment. [Send it to the contract yourself](https://nilkey.vercel.app/lab?attack=other-environment), or one of the eleven others.

To see a release that it accepts, press "Start a release" on the [demo page](https://nilkey.vercel.app/demo). That opens [an issue](https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md) that is filled in. Submit it, and [a workflow](.github/workflows/visitor-release.yml) starts a real upgrade of the demo contract. The page shows the run until it is in a ledger, about two minutes later, and the workflow answers in the issue with the transaction. You need a GitHub account, and no key.

## How to run

You need [Node.js](https://nodejs.org) 22.18 or newer. The demo needs no account, no key and no `.env` file.

```bash
git clone https://github.com/lidxgoesgiri/Nilkey.git
cd Nilkey
npm ci
npm run demo
```

The demo uses the contracts on testnet and takes a few seconds. On 23 December 2026 it printed:

```text
Attacks on the contract that checks tokens, CBW7SDPGKWEY5Y2NK5UG52QYCVBC7KCGZCL4FDCN56KRTT72AEV6PIVM

ok     Forged signature            rejected 4007 SignatureInvalid
ok     Edited token                rejected 4007 SignatureInvalid
ok     Borrowed key name           rejected 4007 SignatureInvalid
ok     Unknown key                 rejected 4006 UnknownKey
ok     No signature required       rejected 4005 UnsupportedAlgorithm
ok     Another repository          rejected 4010 RepositoryMismatch
ok     Another environment         rejected 4012 EnvironmentMismatch
ok     Another workflow            rejected 4013 WorkflowMismatch
ok     Another branch              rejected 4015 RefMismatch
ok     Second attempt              rejected 4017 RerunNotAllowed
ok     Approval for another call   rejected 4009 AudienceMismatch
ok     Replay                      rejected 4020 TokenExpired

The newest release on testnet, checked without the contracts
https://github.com/lidxgoesgiri/Nilkey/actions/runs/51296768141

ok     signature                   GitHub signed the token of the run
ok     audience                    The token is for this call and no other
ok     identity                    The run is of the workflow that may release
ok     time                        The token was valid when the ledger closed
ok     call                        The transaction made the call that the run signed
ok     contract                    The contract names the same run and commit

https://stellar.expert/explorer/testnet/tx/b4dda414cb9ad82945339b9f227fb6ffe644673d7c88ab78f046d1c9a0418020
```

It exits with 0 when every line says `ok`.

`npm run dev` starts the API on http://localhost:3000. Try it:

```bash
curl -X POST http://localhost:3000/api/v1/attacks/forged-signature/runs
curl http://localhost:3000/api/v1/releases
curl http://localhost:3000/api/v1/inspections/e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd
```

The second request reads our own releases of the last seven days from testnet and keeps them in a database inside the process. If that takes longer than four seconds, the answer has what was read so far and says `"stale": true`, so ask again. The third one checks a single release again. It takes the transaction of any contract that uses Nilkey.

### Website

It is online at [nilkey.vercel.app](https://nilkey.vercel.app). To run it yourself:

```bash
cd frontend
npm ci
npm run build
npm start
```

Open http://localhost:3001. The first screen sends 12 attacks to the contract on testnet, as simulations without a transaction, and shows at which check each one stops. Read the same attacks check by check in the Lab, look at a release, see whether a repository stores a key, or make a plan for your own contract. The website asks the API at nilkey-api.vercel.app, so nothing else has to run.

### Environment variables

All of them are optional. [`.env.example`](.env.example) has the same list. The website has two of its own in [`frontend/.env.example`](frontend/.env.example).

| Variable | What it adds |
|---|---|
| `DATABASE_URL` | A PostgreSQL database that keeps releases for longer than seven days |
| `GITHUB_PAT` | Lets the API start the demo workflow. A fine-grained token for one repository with Actions: write. |
| `RPC_URL` | Another Stellar RPC node |
| `PORT` | Another port than 3000 |

### Commands

| Command | What it does |
|---|---|
| `npm run demo` | Runs the attacks and checks the newest release again |
| `npm run rebuild -- <transaction>` | Checks a release of any contract again. Repeats its build when the shared workflow made it, which needs git and Docker. |
| `npm run dev` | Starts the API |
| `npm run first-version -- --repository …` | Plans a contract that does not exist yet and writes the workflow that [deploys it](docs/install.md#from-a-workflow-run) |
| `npm test` | Tests the SDK, the action, the API and the workflows |
| `npm test` in `frontend/` | Builds the website and tests it in Chrome, which has to be installed |
| `npm run count:keys` | Repeats the [count of repositories](#why) that store a key. Needs a GitHub token in `GITHUB_TOKEN`, because GitHub's code search wants an account. |
| `npm run verify:deployment` | Compares testnet with [`contracts/deployments/testnet.json`](contracts/deployments/testnet.json) |
| `cargo test` in `contracts/` | Tests the contracts. Run `stellar contract build` first. |

## See it on the network

| Contract | Address on testnet |
|---|---|
| Verifier: checks the tokens of GitHub | [`CBW7SDPG…V6PIVM`](https://stellar.expert/explorer/testnet/contract/CBW7SDPGKWEY5Y2NK5UG52QYCVBC7KCGZCL4FDCN56KRTT72AEV6PIVM) |
| Policy: limits what a release may call | [`CAJCJ7SZ…CGZIJJ`](https://stellar.expert/explorer/testnet/contract/CAJCJ7SZUHUAKXJVYQIELFIYPQAL6E7GWIQ72RRDQBFYHN4GEWCGZIJJ) |
| Release account: the admin of the demo contract | [`CDWOFXNJ…QCOT4C`](https://stellar.expert/explorer/testnet/contract/CDWOFXNJ6DEAUDXI6XLGR3GIU2RBRSCNQO24AWTI5G5ZJ36ZWGQCOT4C) |
| Demo contract | [`CCE2UYBY…3XILKT`](https://stellar.expert/explorer/testnet/contract/CCE2UYBYBM55TGEUNFTQIZCUHMM42X6JE7BK3VABCA5JNCONEZ3XILKT) |

[`testnet.json`](contracts/deployments/testnet.json) has the other four, which exist for tests, and the hash of each wasm.

[Evidence](evidence/README.md) has runs that used these contracts in December 2026: fourteen upgrades without a stored key, nine of them in [another repository](https://github.com/lidxgoesgiri/nilkey-example), a [new contract](evidence/README.md#a-contract-that-a-run-deployed) that a run deployed, and twelve attacks that the contracts refused. Seven of the upgrades also [published their wasm](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example) in the Stellar Registry. One was signed for a [Perch account](evidence/README.md#a-perch-account), and one needed [the approval of a person](evidence/README.md#the-approval-of-a-person) too. For five of them and for the new contract, another machine [built the commit again](evidence/README.md#a-second-build) and got the same wasm. One attack went to the network without asking a node first, and [its transaction failed](https://stellar.expert/explorer/testnet/tx/4ae1db297994793253e8e6fe5ff658da8edb6e0aa76bbe1c3894e3872eae4367). [`demo-release.yml`](.github/workflows/demo-release.yml) has a schedule that upgrades the demo contract again every Monday and Thursday.

## How a release works

```mermaid
sequenceDiagram
    participant W as Workflow run
    participant G as GitHub
    participant A as Release account
    participant V as Verifier
    participant P as Policy
    participant C as Your contract
    W->>W: build the wasm, prepare one call, hash it
    W->>G: ask for a token for this hash
    G-->>W: token with GitHub's signature
    W->>A: transaction with the token as the signature
    A->>V: signature, repository, workflow, branch, time
    A->>P: may this workflow make this call?
    A-->>C: upgrade(new_wasm_hash)
```

The transaction keeps the token, so everyone can check a release years later with GitHub's public key and without our contracts. `npm run demo` does this for the newest release, with the key that GitHub publishes. When the [shared workflow](docs/architecture.md#the-shared-workflow) made the release, `npm run rebuild` also repeats the build and compares the two files.

[![A release on the website: the run that asked for it, the call that it made, and five checks that passed](docs/images/release.png)](https://nilkey.vercel.app/releases/0027482744107909120-0000000001)

The website shows [the releases of the demo contract](https://nilkey.vercel.app/releases) with these five checks.

## Use it for your contract

Your contract stays as it is when it has `upgrade(new_wasm_hash, operator)` or `upgrade(new_wasm_hash)`. Ask the API for a plan, run its commands and commit the workflow that it writes for you:

```yaml
name: release
on: { workflow_dispatch: }
permissions: {}
jobs:
  release:
    # The release account trusts this workflow only at this commit.
    uses: lidxgoesgiri/Nilkey/.github/workflows/release.yml@93e09081e4e25fdd00438792f2c21d82f70cb5f3
    permissions: { contents: read, id-token: write, attestations: write }
    with:
      environment: "production"
      account: C...
      contract: C...
      call: upgrade-hash-only
      package: "token"
```

[Install Nilkey](docs/install.md) has the steps, and [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example) is a repository that took them.

When your contract does not exist yet, a run can [deploy the first version](docs/install.md#deploy-the-first-version) through the Stellar Registry. `npm run first-version` writes that workflow. The constructor has to take one address, the admin. For any other constructor, you deploy once from your own computer, with a key that GitHub never gets. That key has no rights anymore after you hand the contract over.

If GitHub alone should not be able to release, let the rule [name a person too](docs/install.md#let-a-person-approve-each-release). One command builds the commit again on their computer and signs only when that gives the same wasm. The contract refuses a release that has only one of the two signatures.

The same run can [publish the wasm in the Stellar Registry](docs/install.md#publish-in-the-stellar-registry), with a second rule and still without a key. When a [Perch account](docs/install.md#use-a-perch-account) is the admin of your contract, it can stay: one grant of its owner lets the workflow in.

## What is real

| Part | State |
|---|---|
| Contracts | On testnet, built from commit [`ac20a5c`](https://github.com/lidxgoesgiri/Nilkey/commit/ac20a5cc6a6f3d94faca245e59a8aa0113e47918). `npm run verify:deployment` compares them with this repository. |
| Attacks | The contract on testnet answers each one. Seven of the twelve tokens are as GitHub signed them for our own runs, and we changed the other five. The node simulates the call, so there is no transaction. |
| Releases | By workflow runs. The [evidence](evidence/README.md#releases) has fourteen, with a transaction for each. |
| First versions | A run [deployed one contract](evidence/README.md#a-contract-that-a-run-deployed) of nilkey-example. The command `npm run first-version` plans this. The API and the website do not. |
| Approval of a person | [One release](evidence/README.md#the-approval-of-a-person) needed it, after the contract had refused a run without it. We made the key of that person for this test. |
| Perch accounts | [One release](evidence/README.md#a-perch-account), through an account that we made for it |
| Second build | [Five](evidence/README.md#a-second-build), all of nilkey-example. The wasm of the demo contract does not say how it was built, so `npm run rebuild` refuses it. |
| Stellar Registry | Workflow runs published five versions of [nilkey-example](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example), two of [nilkey-example-first](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-first) and one of [nilkey-example-perch](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-perch) in the registry on testnet where everybody can publish |
| Workflows | All have run on GitHub. [`visitor-release.yml`](.github/workflows/visitor-release.yml) started a release for [its first issue](https://github.com/lidxgoesgiri/Nilkey/issues/55), which is our own. Two also run on a schedule: [`key-watch.yml`](https://github.com/lidxgoesgiri/Nilkey/actions/workflows/key-watch.yml?query=event%3Aschedule) and [`demo-release.yml`](https://github.com/lidxgoesgiri/Nilkey/actions/workflows/demo-release.yml?query=event%3Aschedule). |
| New signing keys | A token of GitHub [changed the keys](evidence/README.md#new-signing-keys) of a verifier that exists for this test. The verifier of the demo still has its first keys, because GitHub has not changed them since. |
| Installation | [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example#how-it-was-installed) followed the plan of our API. Its workflow is the [one above](#use-it-for-your-contract) at an older commit and with two lines for the Registry, and [this run](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867491274) released a new version with it. |
| API | Runs at [nilkey-api.vercel.app](https://nilkey-api.vercel.app/api/v1/releases). It has no GitHub token, so a request for a live release gets a 503 there. The [issue](https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md) needs none. |
| Website | Runs at [nilkey.vercel.app](https://nilkey.vercel.app). The attacks, the releases and the plans come from the API. The demo page asks GitHub how far a run is, and the page [Check](https://nilkey.vercel.app/check) reads the workflows of a public repository there, both without a token. Its first file is an example that we wrote, and says so. The home page sends the 12 attacks by itself once in a visit, or when you press the button if your system asks for less motion. Its release is one that we recorded, and says so. |

Only the example on the page Check and the tests use made-up data.

## Costs

The [third release](evidence/README.md#releases) used 36 million instructions, 9% of what a transaction may use. It cost 0.0026 XLM without rent, and the ledger closed three seconds after GitHub issued the token. The upload of the new code cost another 0.30 XLM, which an upgrade with a key has to pay too.

Rent comes on top and changes with the network. A release pays for the rules, the signing key and the instances of the contracts, and leaves out their code. [Security](docs/security.md#limits) has the reason and the numbers.

## Limits

- **Permission to upgrade is full control.** New code can change the admin or move funds. Nilkey removes the key that someone can steal. The people who review the GitHub environment still decide what gets released.
- **A release proves which run asked for it.** With the [shared workflow](docs/architecture.md#the-shared-workflow) it also shows that the run built the wasm from its commit, and everyone can [repeat that build](docs/security.md#what-a-release-proves). It says nothing about the quality of the code.
- **You trust GitHub**, and the admins of your repository, unless your rule also [names a person](docs/install.md#let-a-person-approve-each-release).
- **The token stays public**, with the names of the repository and of the GitHub user who started the run.

[Security](docs/security.md#limits) has all of them.

## Prior work

- [OpenZeppelin Stellar Contracts](https://github.com/OpenZeppelin/stellar-contracts) 0.8.0 (MIT) gives the release account its rules, signers and policies.
- [Wycheproof](https://github.com/C2SP/wycheproof) (Apache-2.0) supplies the RSA test vectors.
- The [demo of the Stellar Registry](https://github.com/stellar-registry/actions-demo) stores a key in GitHub that can only publish, under listed names and for one author. Our second rule sets the same limits for a workflow without a key.
- [Perch](https://github.com/stellar-registry/perch) (Apache-2.0) is the smart account of the same project. Its developers [look for a way](https://github.com/stellar-registry/perch/issues/20) to publish from CI without a stored key. With our verifier, a Perch account can do that.
- [Knos](https://github.com/drexthealpha/Knos) (MIT) checks GitHub's signature on Solana and NEAR to pay for work. It [takes new keys of GitHub](https://github.com/drexthealpha/Knos/blob/6a6ad218086a3109e412e9ed416e3dee64d14238/docs/reference/OIDC.md#the-trust-root-of-the-second-deployment) only with a token of one pinned workflow. Our key rotation follows the same idea.
- [FreeCodeFund](https://docs.freecodefund.xyz/concepts/oidc) (Apache-2.0) checks GitHub tokens on EVM chains to link a repository to its maintainer.

In Knos and FreeCodeFund a token proves a fact to a contract. In Nilkey the token is the signature of a Stellar account and approves one exact call. We copied no code from Knos, FreeCodeFund or Perch.

The design of the website is based on templates by [8B](https://8b.com) (MIT). [`THIRD_PARTY.md`](frontend/THIRD_PARTY.md) also names the icons and the fonts.

## License

[MIT](LICENSE)

[^count]: We searched GitHub's code for `"stellar contract deploy" path:.github/workflows` and similar commands, read all 210 files that we found, and counted the repositories with a workflow that deploys and takes a Stellar key from its secrets. We checked 22 of the 88 by hand. `npm run count:keys` repeats the search and the count. On 26 December it read 214 files and counted 90 repositories. In 81 of them the file shows the command that gets the key.
