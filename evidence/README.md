# Evidence from testnet

All of this happened on 23 December 2026, with the [contracts on testnet](../contracts/deployments/testnet.json). Each file is what a workflow run on GitHub wrote down, unchanged.

## Releases

Each row is one call, signed with a token of its own. Neither repository stores a secret.

| Released | Run | Transaction | File |
|---|---|---|---|
| The demo contract | [51295457114](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51295457114) | [`97a1ebc3…`](https://stellar.expert/explorer/testnet/tx/97a1ebc3cf48294a0790853f897c5a83e734abc16cf3f9d3a9731ed74263580f) | [`release-1`](testnet/release-1.json) |
| The demo contract, a second time | [51295864447](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51295864447) | [`c1f7d4e4…`](https://stellar.expert/explorer/testnet/tx/c1f7d4e4e91c92a01ff7b717765d0f6ba1841eca66b9d720eb1d6839e554299b) | [`release-2`](testnet/release-2.json) |
| The demo contract, a third time | [51296768141](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51296768141) | [`b4dda414…`](https://stellar.expert/explorer/testnet/tx/b4dda414cb9ad82945339b9f227fb6ffe644673d7c88ab78f046d1c9a0418020) | [`release-3`](testnet/release-3.json) |
| The arena, a contract for tests | [51297184662](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297184662) | [`b7a226a2…`](https://stellar.expert/explorer/testnet/tx/b7a226a28c7b4fc9fdea5702873e660bccc5ef6e3c317560ed45bec6429afab2) | [`arena-release`](testnet/arena-release.json) |
| The contract of [another repository](https://github.com/lidxgoesgiri/nilkey-example) that installed Nilkey | [51300241887](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51300241887) | [`0afe466e…`](https://stellar.expert/explorer/testnet/tx/0afe466e1269cacaad6572c99a041e3eb76af0d72614a563bfd4c1813c576091) | [`example-release`](testnet/example-release.json) |
| The arena, after its owner had [stopped and restored](#the-owner-stops-a-workflow) the workflow | [51396044104](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51396044104) | [`a79640c2…`](https://stellar.expert/explorer/testnet/tx/a79640c2376952bec6b69356340856329b0cc671b6ab9aa2a45a0d8cdc8e771c) | [`arena-release-2`](testnet/arena-release-2.json) |
| The contract of the other repository, a second time | [51403108942](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51403108942) | [`b429e9e9…`](https://stellar.expert/explorer/testnet/tx/b429e9e9bfcde9bb6c9ba00cfc9053e8ea1bf58f9d642560ac9d587802e2ac45) | [`example-release-2`](testnet/example-release-2.json) |
| The wasm of that contract, in the [Stellar Registry](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example) as `nilkey-example` 0.1.2 | the same | [`9b5c1273…`](https://stellar.expert/explorer/testnet/tx/9b5c1273fa51bb28c966ec53f203f60a9c06c60481872437a649452fd497ed28) | [`example-publish`](testnet/example-publish.json) |
| The contract of the other repository, a third time, by the [shared workflow](../docs/architecture.md#the-shared-workflow) | [51413483659](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51413483659) | [`719ccabe…`](https://stellar.expert/explorer/testnet/tx/719ccabe8f6e3486ebb832ad5210b49e950769b29b49114fda362f5a26e66852) | [`example-release-3`](testnet/example-release-3.json) |
| The wasm of that contract, as `nilkey-example` 0.1.5 | the same | [`c6b66512…`](https://stellar.expert/explorer/testnet/tx/c6b66512e5d7f6a399f1cf2f69f44c3c4a42fb4190e4870650deba5c4a4f35ed) | [`example-publish-2`](testnet/example-publish-2.json) |
| The contract of the other repository, a fourth time, by a [newer commit](#a-newer-shared-workflow) of the shared workflow | [51423327273](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51423327273) | [`e8e07389…`](https://stellar.expert/explorer/testnet/tx/e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd) | [`example-release-4`](testnet/example-release-4.json) |
| The wasm of that contract, as `nilkey-example` 0.1.8 | the same | [`abe32886…`](https://stellar.expert/explorer/testnet/tx/abe3288618abc0b7c331238357295653fd9bf9475974e7f828bd7ea226161013) | [`example-publish-3`](testnet/example-publish-3.json) |

The owner of the release account had [allowed this workflow to publish](https://stellar.expert/explorer/testnet/tx/a96e1f03f64733010ba99d37e1ea760fd264312450dfc1eda3a5dd1bd28d3a52) with a second rule, only under this name.

For the last four rows, the contract has a [new release account](https://stellar.expert/explorer/testnet/tx/e429421e3d68f8728455c4fbdcb82be7d0f6ef054198acf4d83906a2d2bd3e27). It trusts only the shared workflow, at one commit.

## A second build

[This run](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51424128432) got one input, the transaction of the last upgrade above. It checked GitHub's signature, built the commit that the token names on a machine of its own, and compared the two files. Both have the hash `52d9a343a255a0e68e727a9bf4ba8c8103a8c741e06f9007a6979dc3e954a2e9`.

The releases before that one do not [record how they were built](../docs/architecture.md#the-shared-workflow), so `npm run rebuild` refuses them.

## Refusals

A node tries each call before anybody sends it, so a refused call costs nothing and leaves no transaction. Only the upload of a new wasm comes earlier and has one. One run skipped that try and sent its call, so the network itself refused it and kept the failed transaction.

| Attempt | Answer | Run | File |
|---|---|---|---|
| Upgrade the demo contract from another repository | 4010 `RepositoryMismatch` | [51300247837](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51300247837) | [`other-repository`](testnet/other-repository.json) |
| Release with another workflow file | 4013 `WorkflowMismatch` | [51297184662](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297184662) | [`other-workflow`](testnet/other-workflow.json) |
| The same, sent without asking a node first | 4013 `WorkflowMismatch`, in the failed transaction [`4ae1db29…`](https://stellar.expert/explorer/testnet/tx/4ae1db297994793253e8e6fe5ff658da8edb6e0aa76bbe1c3894e3872eae4367) | [51396044104](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51396044104) | [`other-workflow-sent`](testnet/other-workflow-sent.json) |
| Release with a job of its own, when the rule names the shared workflow | 4013 `WorkflowMismatch` | [51413489600](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51413489600) | [`example-own-job`](testnet/example-own-job.json) |
| Release from another environment | 4012 `EnvironmentMismatch` | [51409795313](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51409795313) | [`other-environment`](testnet/other-environment.json) |
| Release with the shared workflow at another commit than the rule names | 4014 `WorkflowCommitMismatch` | [51422456746](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51422456746) | [`other-workflow-commit`](testnet/other-workflow-commit.json) |
| Release from another branch | 4015 `RefMismatch` | [51295025844](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51295025844) | [`other-branch`](testnet/other-branch.json) |
| Run a finished release again | 4017 `RerunNotAllowed` | [51295457114, attempt 2](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51295457114/attempts/2) | [`rerun`](testnet/rerun.json) |
| Swap the wasm after the run has signed | 4009 `AudienceMismatch` | [51297184662](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297184662) | [`arena-swapped-wasm`](testnet/arena-swapped-wasm.json) |
| Make somebody else the admin, with a token for exactly that call | 4106 `CallNotAllowed` | [51297184662](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297184662) | [`arena-takeover`](testnet/arena-takeover.json) |
| Send a signed upgrade a second time | `nonce already exists`, from the network itself | [51297184662](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297184662) | [`arena-replay`](testnet/arena-replay.json) |
| Release after the owner has revoked the rule | 3000 `ContextRuleNotFound` | [51300999189](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51300999189) | [`arena-revoked`](testnet/arena-revoked.json) |

## The owner stops a workflow

Two of the three keys of the owner signed each step. No workflow run took part.

| Step | Transaction |
|---|---|
| The owner revokes the rule of the arena, and the last run above gets refused | [`a6397811…`](https://stellar.expert/explorer/testnet/tx/a6397811debda19634f3f9b6818057a18d5c3dddf919f900ddb740a35fc174bb) |
| The owner adds the rule again, under a new number | [`1e5c9cfa…`](https://stellar.expert/explorer/testnet/tx/1e5c9cfae7439fb54fe8e2b37b9c5cfe82e1468f97bc8f08c0acf2afd40605f3) |

## A newer shared workflow

The owner of the release account of nilkey-example moved both of its rules to another commit of `release.yml`, with [`update-workflow`](../docs/install.md#later). The rules kept their numbers, and the contract kept its admin.

| Rule | The new commit gets in | The old commit goes out |
|---|---|---|
| 1, to upgrade | [`e3c00825…`](https://stellar.expert/explorer/testnet/tx/e3c008257040ede2c0aec84d19808951036c217b5c75cf1e878d9dc937785daf) | [`4827096f…`](https://stellar.expert/explorer/testnet/tx/4827096f23a9eb9fffcbf73aafd9501442a95625e1b60f06d6726cb389113613) |
| 2, to publish | [`21bc5e90…`](https://stellar.expert/explorer/testnet/tx/21bc5e90607fdae18ca0cf92bde058881fd7dd70289b138b9e86660440cd1986) | [`a22006ac…`](https://stellar.expert/explorer/testnet/tx/a22006ac53f810ed265645b64c321113e1ac24bef22999405e387bf16589bd7b) |

A run that still called the old commit [got refused](#refusals). The next one called the new commit and released version 5.

## New signing keys

| Step | Run | Transaction |
|---|---|---|
| The rotation workflow proposes the keys that GitHub publishes | [51297625145](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297625145) | [`b3fa0b69…`](https://stellar.expert/explorer/testnet/tx/b3fa0b69aff9775d35d223c2e0224f663ffe8522872fe7675794eeb041748beb) |
| The keys become active after a wait of ten minutes | [51300191327](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51300191327) | [`22caa836…`](https://stellar.expert/explorer/testnet/tx/22caa8367807cbf1d36e879012916cb2144162f5fd31e4e96b048e1702130a10) |

## Check it yourself

- `npm run demo` shows the tokens of four of these refusals to the contract again. It also checks the newest release.
- `npm run rebuild -- e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd` repeats the [second build](#a-second-build) on your computer. It needs git and Docker.
- `npx vitest run scripts/evidence.test.ts` checks every token in these files: that GitHub signed it, and that it is for the call and the workflow in the file.
