<h1 align="center">🔑 Nilkey</h1>

<p align="center"><b>Upgrade a Stellar contract from GitHub Actions without storing a key that can do it.</b></p>

<p align="center"><a href="https://nilkey.vercel.app">nilkey.vercel.app</a></p>

<p align="center">
  <a href="https://github.com/lidxgoesgiri/Nilkey/actions/workflows/ci.yml"><img src="https://github.com/lidxgoesgiri/Nilkey/actions/workflows/ci.yml/badge.svg?branch=main" alt="ci"></a>
  <a href="https://github.com/lidxgoesgiri/Nilkey/actions/workflows/demo-release.yml"><img src="https://github.com/lidxgoesgiri/Nilkey/actions/workflows/demo-release.yml/badge.svg?branch=main" alt="demo-release"></a>
  <a href="https://nilkey.vercel.app/releases"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fnilkey-api.vercel.app%2Fapi%2Fv1%2Freleases&query=%24.items%5B0%5D.ledger&label=newest%20release&prefix=ledger%20&color=1433d6" alt="Newest release"></a>
  <a href="docs/security.md"><img src="https://img.shields.io/badge/Testnet_only_%C2%B7_not_audited-b45309" alt="Testnet only, not audited"></a>
</p>

<p align="center">
  <kbd><a href="https://youtu.be/VVg_hVg7NYE">▶️ Watch</a></kbd>
  <kbd><a href="https://nilkey.vercel.app/lab">⚔️ Attack it</a></kbd>
  <kbd><a href="https://nilkey.vercel.app/demo">🚀 Start a release</a></kbd>
  <kbd><a href="https://nilkey.vercel.app/check">🔍 Check your repo</a></kbd>
  <kbd><a href="https://nilkey.vercel.app/install">📦 Install</a></kbd>
</p>

<p align="center">
  <a href="https://youtu.be/VVg_hVg7NYE"><img src="docs/images/video.png" alt="The demo video of Nilkey, 1 minute and 36 seconds" width="640"></a><br>
  <a href="https://youtu.be/VVg_hVg7NYE">▶️ Watch the demo (1:36)</a>
</p>

<a id="why"></a>

## 😱 The problem

Nilkey is for you if you release Stellar contracts from GitHub Actions with a stored secret key. Whoever gets that key can replace the contract. On 22 December 2026 we counted at least 88 public repositories that deploy with one.[^count]

## 💡 The idea

npm accepts a token that GitHub signs for each workflow run, and [Stellar's JavaScript SDK](https://github.com/stellar/js-stellar-sdk/blob/f17ef09e75575dd78f6eff08d6f58093e3bded75/.github/workflows/npm_publish.yml) is published that way. Nilkey brings this to contracts: a second contract, the release account, becomes the admin of yours. It accepts GitHub's [OIDC token](https://docs.github.com/en/actions/concepts/security/openid-connect) as the signature for one exact call, if 21 checks on Stellar pass.

## ⏱️ Pick your time

| You have | Do this | You see |
|---|---|---|
| 10 seconds | [⚔️ Attack our contract from the wrong environment](https://nilkey.vercel.app/lab?attack=other-environment) | The contract refuses it |
| 30 seconds | [🔍 Check your repository](https://nilkey.vercel.app/check) or [one that uses Nilkey](https://nilkey.vercel.app/check?repo=lidxgoesgiri/nilkey-example) | Names of its stored keys |
| 1 minute | [💻 Clone and run the demo](#how-to-run) | 12 attacks fail, the newest release passes |
| 1.5 minutes | [▶️ Watch the video](https://youtu.be/VVg_hVg7NYE) | A real release, then 12 attacks |
| 2 minutes | [🚀 Start a release](https://nilkey.vercel.app/demo) | A real upgrade on testnet |

You need no wallet. The release needs a GitHub account.

<details>
<summary>How a release starts</summary>

The button on the demo page opens [an issue](https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md) that is filled in. Submit it, and [a workflow](.github/workflows/visitor-release.yml) starts a real upgrade of our demo contract.

The page shows the run until it is in a ledger. The workflow then answers in the issue with the transaction. Visitors who come within five minutes of each other share one release. The issue stays public under your name. The token names GitHub's bot as the one who started the run.

</details>

## ⚔️ Can you fool the contract?

[![Twelve attacks in the lab of the website, simulated without a transaction: the contract refuses each one](docs/images/attacks.gif)](https://nilkey.vercel.app/lab)

Each dot is one check. The red one failed.

GitHub signed these three tokens. What stops them?

**Right repository, wrong environment?**

<details>
<summary>Answer</summary>

Check 13, Environment, stops it with 4012 `EnvironmentMismatch`. The job ran in `Probe-Case`, and the release account wants `testnet-release`.

[Send this token yourself](https://nilkey.vercel.app/lab?attack=other-environment): press "Run attack".

[![The lab after this attack: the contract refused the token at check 13 of 21](docs/images/attack-refused.png)](https://nilkey.vercel.app/lab?attack=other-environment)

</details>

**Right workflow, wrong branch?**

<details>
<summary>Answer</summary>

Check 16, Branch or tag, stops it with 4015 `RefMismatch`. The run started from `chore/other-branch`, and the release account wants `main`.

[Send this token yourself](https://nilkey.vercel.app/lab?attack=other-branch): press "Run attack".

</details>

**A finished release, run again?**

<details>
<summary>Answer</summary>

Check 18, First attempt, stops it with 4017 `RerunNotAllowed`. Only the first attempt of a run counts, so an old run cannot bring old code back.

[Send this token yourself](https://nilkey.vercel.app/lab?attack=rerun): press "Run attack".

</details>

<details>
<summary>All 12 attacks</summary>

The contract on testnet answers each one in a simulation, so there is no transaction. We changed the first five tokens ourselves. The other seven are as GitHub signed them for our own runs.

Each link opens the lab with that attack selected. Press "Run attack" there.

The replay comes too late here. While a token is still valid, a second use fails too, because the [network accepts each nonce once](docs/protocol.md#what-a-token-approves).

| Attack | Stops at | Try it |
|---|---|---|
| **Forged signature**<br>One bit of the signature is different. | 7. GitHub's signature | [Try](https://nilkey.vercel.app/lab?attack=forged-signature) |
| **Edited token**<br>It names another repository now. | 7. GitHub's signature | [Try](https://nilkey.vercel.app/lab?attack=edited-claims) |
| **Borrowed key name**<br>The attacker signs and says that GitHub did. | 7. GitHub's signature | [Try](https://nilkey.vercel.app/lab?attack=borrowed-key-id) |
| **Unknown key**<br>The attacker signs under a name of their own. | 6. Known key | [Try](https://nilkey.vercel.app/lab?attack=unknown-key) |
| **No signature required**<br>The token says that nobody has to sign it. | 5. Algorithm | [Try](https://nilkey.vercel.app/lab?attack=alg-none) |
| **Another repository**<br>It tries to upgrade our contract. | 11. Repository | [Try](https://nilkey.vercel.app/lab?attack=other-repository) |
| **Another environment**<br>The job ran outside the right one. | 13. Environment | [Try](https://nilkey.vercel.app/lab?attack=other-environment) |
| **Another workflow**<br>The file is a different one. | 14. Workflow file | [Try](https://nilkey.vercel.app/lab?attack=other-workflow) |
| **Another branch**<br>The right workflow started from it. | 16. Branch or tag | [Try](https://nilkey.vercel.app/lab?attack=other-branch) |
| **Second attempt**<br>Somebody ran a finished release again. | 18. First attempt | [Try](https://nilkey.vercel.app/lab?attack=rerun) |
| **Approval for another call**<br>The token is real, the call is not the one it names. | 10. This exact call | [Try](https://nilkey.vercel.app/lab?attack=retarget) |
| **Replay**<br>The same token and the same call, once more. | 21. Not expired | [Try](https://nilkey.vercel.app/lab?attack=replay) |

</details>

<a id="how-to-run"></a>

## 🚀 How to run

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/lidxgoesgiri/Nilkey.git
cd Nilkey
npm ci
npm run demo
```

> [!TIP]
> No key, no `.env` file, 5 to 25 seconds.

<details>
<summary>What the demo prints</summary>

This is from 29 December 2026. The demo exits with 0 when every line says `ok`.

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
https://github.com/lidxgoesgiri/Nilkey/actions/runs/52317411004

ok     signature                   GitHub signed the token of the run
ok     audience                    The token is for this call and no other
ok     identity                    The run is of the workflow that may release
ok     time                        The token was valid when the ledger closed
ok     call                        The transaction made the call that the run signed
ok     contract                    The contract names the same run and commit

https://stellar.expert/explorer/testnet/tx/88d4fde8a84053c0c5d4fc1aeb91ea39db19090167f32d24b54fc9b29f4ce4fa
```

</details>

<details>
<summary>Run the API</summary>

`npm run dev` starts it on http://localhost:3000. Try it:

```bash
curl -X POST http://localhost:3000/api/v1/attacks/forged-signature/runs
curl http://localhost:3000/api/v1/releases
curl http://localhost:3000/api/v1/inspections/e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd
```

The second request reads our own releases of the last seven days from testnet and keeps them in a database inside the process. If that takes longer than four seconds, the answer has what was read so far and says `"stale": true`, so ask again.

The third one checks a single release again. It takes the transaction of any contract that uses Nilkey.

</details>

<details>
<summary>Run the website</summary>

```bash
cd frontend
npm ci
npm run build
npm start
```

Open http://localhost:3001. The website asks the API at nilkey-api.vercel.app, so nothing else has to run.

</details>

## 🧭 How a release works

```mermaid
---
config:
  sequence:
    width: 115
    actorMargin: 20
    diagramMarginX: 125
    mirrorActors: false
---
sequenceDiagram
    participant W as Workflow run
    participant G as GitHub
    participant A as Release<br>account
    participant V as Verifier
    participant P as Policy
    participant C as Your contract
    W->>W: build the wasm,<br>prepare one call,<br>hash it
    W->>G: ask for a token<br>for this hash
    G-->>W: token with<br>GitHub's signature
    W->>A: transaction with token as signature
    A->>V: check signature,<br>repository, workflow,<br>environment,<br>branch, time
    A->>P: may this workflow make this call?
    A-->>C: upgrade(new_wasm_hash)
```

The token stays in the transaction, so anyone can [check a release again](docs/protocol.md#check-a-release-without-us).

<details>
<summary>All 21 checks</summary>

The verifier makes them in this order and stops at the first one that fails. [Protocol](docs/protocol.md#token-checks) says what each one compares.

| # | Check | Error |
|---|---|---|
| 1 | Call hash | 4001 |
| 2 | Release rule | 4002 |
| 3 | Token size | 4003 |
| 4 | Token format | 4004 |
| 5 | Algorithm | 4005 |
| 6 | Known key | 4006 |
| 7 | GitHub's signature | 4007 |
| 8 | Claims | 4004 |
| 9 | Issuer | 4008 |
| 10 | This exact call | 4009 |
| 11 | Repository | 4010 |
| 12 | Repository owner | 4011 |
| 13 | Environment | 4012 |
| 14 | Workflow file | 4013 |
| 15 | Workflow commit | 4014 |
| 16 | Branch or tag | 4015 |
| 17 | Event | 4016 |
| 18 | First attempt | 4017 |
| 19 | GitHub's runner | 4018 |
| 20 | Not too early | 4019 |
| 21 | Not expired | 4020 |

</details>

[Architecture](docs/architecture.md) · [Protocol](docs/protocol.md) · [Security](docs/security.md) · [API](api/openapi.yaml)

<a id="use-it-for-your-contract"></a>

## 🛠️ Use it for your contract

Your contract needs `upgrade(new_wasm_hash)` or `upgrade(new_wasm_hash, operator)`.

1. [Get the commands and the workflow](https://nilkey.vercel.app/install) for your contract.
2. Run the commands. A release account becomes the admin, and your own key can [take the contract back](docs/install.md#later).
3. Commit the workflow and start it. An example:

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

[What you need](docs/install.md) · [Example](https://github.com/lidxgoesgiri/nilkey-example)

<details>
<summary>Deploy the first version</summary>

When your contract does not exist yet, a run can [deploy the first version](docs/install.md#from-a-workflow-run) through the Stellar Registry. The release account is then the admin from the start, so no key is ever the admin. `npm run first-version` writes that workflow.

The constructor has to take one address, the admin. For any other constructor, you [deploy once from your own computer](docs/install.md#from-your-own-computer) with a key that GitHub never gets. That key has no rights anymore after you hand the contract over.

</details>

<details>
<summary>Let a person approve</summary>

If GitHub alone should not be able to release, let the rule [name a person too](docs/install.md#let-a-person-approve-each-release). One command builds the commit again on their computer and signs only when that gives the same wasm. The contract refuses a release that has only one of the two signatures.

</details>

<details>
<summary>Publish in the Stellar Registry</summary>

The run that upgrades your contract can also [publish the wasm there](docs/install.md#publish-in-the-stellar-registry), with a second rule and still without a key.

</details>

<details>
<summary>Use a Perch account</summary>

When a Perch account is the admin of your contract, it can stay. [One grant of its owner](docs/install.md#use-a-perch-account) lets the workflow in.

</details>

## 🔗 See it on the network

<a href="https://nilkey.vercel.app/releases/0027870227467411456-0000000001"><img src="docs/images/release.png" alt="The release of 28 December 2026 on the website: its transaction, and the repository, workflow and environment that the token names" width="640"></a>

| What | On testnet |
|---|---|
| Verifier, checks the token | [`CBW7SDPG…V6PIVM`](https://stellar.expert/explorer/testnet/contract/CBW7SDPGKWEY5Y2NK5UG52QYCVBC7KCGZCL4FDCN56KRTT72AEV6PIVM) |
| Policy, limits the calls | [`CAJCJ7SZ…CGZIJJ`](https://stellar.expert/explorer/testnet/contract/CAJCJ7SZUHUAKXJVYQIELFIYPQAL6E7GWIQ72RRDQBFYHN4GEWCGZIJJ) |
| Release account | [`CDWOFXNJ…QCOT4C`](https://stellar.expert/explorer/testnet/contract/CDWOFXNJ6DEAUDXI6XLGR3GIU2RBRSCNQO24AWTI5G5ZJ36ZWGQCOT4C) |
| Demo contract | [`CCE2UYBY…3XILKT`](https://stellar.expert/explorer/testnet/contract/CCE2UYBYBM55TGEUNFTQIZCUHMM42X6JE7BK3VABCA5JNCONEZ3XILKT) |
| Release of 28 December 2026 | [`88d4fde8…`](https://stellar.expert/explorer/testnet/tx/88d4fde8a84053c0c5d4fc1aeb91ea39db19090167f32d24b54fc9b29f4ce4fa) |
| Attack sent for real, refused | [`4ae1db29…`](https://stellar.expert/explorer/testnet/tx/4ae1db297994793253e8e6fe5ff658da8edb6e0aa76bbe1c3894e3872eae4367) |
| Run that deployed a contract | [`c17233fc…`](https://stellar.expert/explorer/testnet/tx/c17233fc4189fc96845eebfff4b6083c85f274f8660ea6761490fcfe735ad7ec) |

[All releases](https://nilkey.vercel.app/releases) · [14 releases as files](evidence/README.md)

## ✅ What is real

| State | Part |
|---|---|
| ✅ Real | Contracts and releases on testnet |
| 🧪 Simulated | The 12 attacks, without a transaction |
| ⛔ Not yet | Mainnet, an audit, a user outside this project |

<details>
<summary>State of every part</summary>

| Part | State |
|---|---|
| Contracts | Built from commit [`ac20a5c`](https://github.com/lidxgoesgiri/Nilkey/commit/ac20a5cc6a6f3d94faca245e59a8aa0113e47918). `npm run verify:deployment` compares them with this repository. [`testnet.json`](contracts/deployments/testnet.json) has the hash of each wasm, and four more contracts that exist for tests. |
| Upgrades | Of the [fourteen](evidence/README.md#releases) that we saved, five are of this repository and nine of [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example). Neither stores a key for them. |
| First version | A run [deployed one contract](evidence/README.md#a-contract-that-a-run-deployed) of nilkey-example. The command `npm run first-version` plans this. The API and the website do not. |
| Approval of a person | [One release](evidence/README.md#the-approval-of-a-person) needed it, after the contract had refused a run without it. We made the key of that person for this test. |
| Perch account | [One release](evidence/README.md#a-perch-account), through an account that we made for it. |
| Refusals | We saved [thirteen](evidence/README.md#refusals) from runs on GitHub. A node tries each call first, so a refused one leaves no transaction. One run skipped that, and its transaction failed on the network. |
| Second build | Another machine repeated [five builds](evidence/README.md#a-second-build) of nilkey-example and got the same wasm each time. The wasm of the demo contract does not say how it was built, so `npm run rebuild` refuses it. |
| Stellar Registry | Runs published five versions of [nilkey-example](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example), two of [nilkey-example-first](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-first) and one of [nilkey-example-perch](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-perch). Everybody can publish in this registry on testnet. |
| Workflows | All have run on GitHub. [`visitor-release.yml`](.github/workflows/visitor-release.yml) answered [its first issue](https://github.com/lidxgoesgiri/Nilkey/issues/55), which is our own. Two have a schedule: [`key-watch.yml`](https://github.com/lidxgoesgiri/Nilkey/actions/workflows/key-watch.yml?query=event%3Aschedule) every hour, and [`demo-release.yml`](https://github.com/lidxgoesgiri/Nilkey/actions/workflows/demo-release.yml?query=event%3Aschedule) every Monday and Thursday. |
| New signing keys | A token of GitHub [changed the keys](evidence/README.md#new-signing-keys) of a verifier that exists for this test. The verifier of the demo still has its first keys, because GitHub has not changed them since. |
| Installation | [nilkey-example](https://github.com/lidxgoesgiri/nilkey-example#how-it-was-installed) followed the plan of our API. Its workflow is the [one above](#use-it-for-your-contract) at an older commit and with two lines for the Registry, and [this run](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867491274) released a new version with it. |
| API | Runs at [nilkey-api.vercel.app](https://nilkey-api.vercel.app/api/v1/releases). It has no GitHub token, so a request for a live release gets a 503 there. The [issue](https://github.com/lidxgoesgiri/Nilkey/issues/new?template=release.md) needs none. |
| Website | Gets the attacks, the releases and the plans from the API. The pages [Demo](https://nilkey.vercel.app/demo) and [Check](https://nilkey.vercel.app/check) also read GitHub, without a token. The home page sends the 12 attacks once in a visit, or when you press the button if your system asks for less motion. Its release is one that we recorded, and says so. |

Only the example on the page Check and the tests use made-up data.

</details>

## ⚠️ Limits

- **An upgrade can change everything,** so review your code as before.
- **You [trust GitHub](docs/security.md#who-you-trust),** the admins of your repository and our pinned workflow, unless [a person](docs/install.md#let-a-person-approve-each-release) approves too.
- **A release proves which run made it,** not whether the code is good.
- **The used token stays public,** with the GitHub name of whoever started the run.

[All limits](docs/security.md#limits)

## 📚 Reference

<details>
<summary>💸 Costs</summary>

An account without rights over your contract sends the transaction and pays the fee. On testnet, the action creates one for each run. On mainnet you would store the key of such an account.

The [third release](evidence/README.md#releases) used 36 million instructions, 9% of what a transaction may use. It cost 0.0026 XLM without rent, and the ledger closed three seconds after GitHub issued the token. The upload of the new code cost another 0.30 XLM, which an upgrade with a key has to pay too.

Rent comes on top and changes with the network. A release pays for the rules, the signing key and the instances of the contracts, and leaves out their code. [Security](docs/security.md#limits) has the reason and the numbers.

</details>

<details>
<summary>🔧 Environment variables</summary>

All of them are optional. [`.env.example`](.env.example) has the same list. The website has two of its own in [`frontend/.env.example`](frontend/.env.example).

| Variable | What it adds |
|---|---|
| `DATABASE_URL` | A PostgreSQL database that keeps releases for longer than seven days |
| `GITHUB_PAT` | Lets the API start the demo workflow. A fine-grained token for one repository with Actions: write. |
| `RPC_URL` | Another Stellar RPC node |
| `PORT` | Another port than 3000 |
| `OWNER_KEYS` | For `npm run owner`: the secret keys of the owner of a release account, with commas between them |
| `APPROVER_KEYS` | For `npm run approve`: the secret keys of the person who approves releases, with commas between them |

</details>

<details>
<summary>🧰 Commands</summary>

| Command | What it does |
|---|---|
| `npm run demo` | Runs the attacks and checks the newest release again, with the key that GitHub publishes |
| `npm run rebuild -- <transaction>` | Checks a release of any contract again. Repeats its build when the [shared workflow](docs/architecture.md#the-shared-workflow) made it, which needs git and Docker. |
| `npm run dev` | Starts the API |
| `npm run first-version -- --repository …` | Plans a contract that does not exist yet and writes the workflow that [deploys it](docs/install.md#from-a-workflow-run) |
| `npm run owner -- <call>` | Makes a call that only the owner of a release account can make, such as `revoke`, `update-workflow` or `add-approver` |
| `npm run approve -- --account C… …` | Approves a release as [the person](docs/install.md#let-a-person-approve-each-release) whom the rule names. Builds the commit again with git and Docker, signs only the same wasm, and prints the approval. |
| `npm run deploy -- <folder> <commit>` | Deploys the contracts to testnet from a folder with the wasm files, and writes their addresses to [`testnet.json`](contracts/deployments/testnet.json). The keys that it makes stay in your `.env`. |
| `npm run verify:deployment` | Compares testnet with that file |
| `npm run count:keys` | Repeats the [count of repositories](#why) that store a key. On 29 December 2026 it read 215 files and counted 90 repositories. In 81 of them the file shows the command that gets the key. We also looked for mainnet in these files: 39 of the 90 have a job or an option for it. Needs a GitHub token in `GITHUB_TOKEN`, because GitHub's code search wants an account. |
| `npm run lint` | Checks the format and the style of the code |
| `npm run typecheck` | Checks the types |
| `npm test` | Tests the SDK, the action, the API and the workflows |
| `npm test` in `frontend/` | Builds the website and tests it in Chrome, which has to be installed |
| `cargo test` in `contracts/` | Tests the contracts. Run `stellar contract build` first. |

</details>

## 🙏 Prior work

- [OpenZeppelin](https://github.com/OpenZeppelin/stellar-contracts): rules, signers and policies
- [Wycheproof](https://github.com/C2SP/wycheproof): RSA test vectors
- [Stellar Registry demo](https://github.com/stellar-registry/actions-demo): model for our publishing limits
- [Perch](https://github.com/stellar-registry/perch): smart account that can use our verifier
- [Knos](https://github.com/drexthealpha/Knos): idea for updating GitHub's public keys
- [FreeCodeFund](https://docs.freecodefund.xyz/concepts/oidc): GitHub tokens on EVM chains
- [8B](https://8b.com): website design templates

<details>
<summary>How they relate</summary>

The release account gets its rules, signers and policies from OpenZeppelin Stellar Contracts 0.8.0. We copied no code from Knos, FreeCodeFund or Perch.

Knos checks GitHub's signature on Solana and NEAR to pay for work. It [takes new keys of GitHub](https://github.com/drexthealpha/Knos/blob/6a6ad218086a3109e412e9ed416e3dee64d14238/docs/reference/OIDC.md#the-trust-root-of-the-second-deployment) only with a token of one pinned workflow, and our key rotation follows the same idea. FreeCodeFund links a repository to its maintainer. In both, a token proves a fact to a contract. [zkLogin](https://docs.sui.io/sui-stack/zklogin-integration/zklogin) on Sui and [Keyless](https://aptos.dev/build/guides/aptos-keyless/how-keyless-works) on Aptos use the token that a person gets when they sign in. It vouches for a temporary key, and that key signs. In Nilkey the token is the signature of a Stellar account and approves one exact call.

The demo of the Stellar Registry stores a key in GitHub that can only publish, under listed names and for one author. Our second rule sets the same limits for a workflow without a key.

Perch comes from the same project. It has [an open issue](https://github.com/stellar-registry/perch/issues/20) for publishing from CI without a stored key, which names an on-chain verifier as a possible later step. With ours, a Perch account can do that.

[`THIRD_PARTY.md`](frontend/THIRD_PARTY.md) also names the icons and the fonts of the website.

OpenZeppelin, Knos and 8B have the MIT license. Wycheproof, Perch and FreeCodeFund have Apache-2.0.

</details>

## 📄 License

[MIT](LICENSE)

[^count]: A script read the 210 workflow files GitHub's code search found for `stellar contract deploy` and similar commands. In 88 repositories, a workflow deploys and takes a Stellar key from its secrets. We checked 22 by hand. `npm run count:keys` repeats it.
