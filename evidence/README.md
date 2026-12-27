# Evidence from testnet

All of this happened in December 2026, with the [contracts on testnet](../contracts/deployments/testnet.json): version 7 of the contracts of the other repository on the 25th and 26th (UTC), its [new contract](#a-contract-that-a-run-deployed) on the 27th, everything else on the 23rd. Each file is what a workflow run on GitHub wrote down, unchanged.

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
| A contract whose admin is a [Perch account](#a-perch-account) | [51432189937](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51432189937) | [`442ad2a3…`](https://stellar.expert/explorer/testnet/tx/442ad2a33d646012af28c507d7f34501c99df7c7ee2e244067505c6d371d5183) | [`perch-release`](testnet/perch-release.json) |
| The wasm of that contract, as [`nilkey-example-perch`](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-perch) 0.1.1 | the same | [`01ff19b6…`](https://stellar.expert/explorer/testnet/tx/01ff19b6adf575f89b717f9bc5b361021b2db0cb69269a8b88064efbc326a387) | [`perch-publish`](testnet/perch-publish.json) |
| The contract of the other repository, a fifth time | [51433627403](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51433627403) | [`2ded670a…`](https://stellar.expert/explorer/testnet/tx/2ded670a6f0084fbeb780517dfd60ae84f55e69202ce15ccebecb562a3a8d385) | [`example-release-5`](testnet/example-release-5.json) |
| The wasm of that contract, as `nilkey-example` 0.1.9 | the same | [`6ca3f231…`](https://stellar.expert/explorer/testnet/tx/6ca3f2317684d2326600e6a4ba4d0d2898908e2c3a67e5c71a372fdce903c955) | [`example-publish-4`](testnet/example-publish-4.json) |
| The contract of the other repository, a sixth time | [51867491274](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867491274) | [`6b81b3d3…`](https://stellar.expert/explorer/testnet/tx/6b81b3d3d087c8b9c7f28ad0bf29b36b7c8e8f83f21351f22ba76c3ce4fd07ba) | [`example-release-6`](testnet/example-release-6.json) |
| The wasm of that contract, as `nilkey-example` 0.1.12 | the same | [`dc39f807…`](https://stellar.expert/explorer/testnet/tx/dc39f807f3b640037d2c43879b590c8d65590eeceff6266ae659ecbe0031855a) | [`example-publish-5`](testnet/example-publish-5.json) |
| A contract whose rule also wants [the approval of a person](#the-approval-of-a-person) | [51867670979](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867670979) | [`4e98c65d…`](https://stellar.expert/explorer/testnet/tx/4e98c65d50663c34bc4af7138245d3023b455626baa9fa68a51d9fd6f39b76fb) | [`approved-release`](testnet/approved-release.json) |
| The wasm of [a contract that did not exist yet](#a-contract-that-a-run-deployed), as [`nilkey-example-first`](https://testnet.rgstry.xyz/wasms/unverified/nilkey-example-first) 0.1.1 | [52056835204](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/52056835204) | [`da4b07b1…`](https://stellar.expert/explorer/testnet/tx/da4b07b1b6e6d347abd87fbea7ddd5a7e319c40571da949269e4e88d40cd8665) | [`first-publish`](testnet/first-publish.json) |
| That contract, which the Registry deployed for the run | the same | [`c17233fc…`](https://stellar.expert/explorer/testnet/tx/c17233fc4189fc96845eebfff4b6083c85f274f8660ea6761490fcfe735ad7ec) | [`first-deploy`](testnet/first-deploy.json) |
| The same contract, with the next version | [52057479596](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/52057479596) | [`7a860e38…`](https://stellar.expert/explorer/testnet/tx/7a860e38d33c02acc0e4eacb76d5d16f73025338847145de39eb46846bf1e2e4) | [`first-release`](testnet/first-release.json) |
| The wasm of that version, as `nilkey-example-first` 0.1.3 | the same | [`7da6230f…`](https://stellar.expert/explorer/testnet/tx/7da6230f1860d60c0e78bb18193c450b2cca217b298ee36535a3f9d710d96005) | [`first-publish-2`](testnet/first-publish-2.json) |

The owner of the release account had [allowed this workflow to publish](https://stellar.expert/explorer/testnet/tx/a96e1f03f64733010ba99d37e1ea760fd264312450dfc1eda3a5dd1bd28d3a52) with a second rule, only under this name.

Since its third release, the contract of the other repository has a [new release account](https://stellar.expert/explorer/testnet/tx/e429421e3d68f8728455c4fbdcb82be7d0f6ef054198acf4d83906a2d2bd3e27). It trusts only the shared workflow, at one commit.

## A Perch account

A second contract of the other repository has a [Perch account](../docs/install.md#use-a-perch-account) as its admin, and no release account. We made both for this test.

| Step | Transaction |
|---|---|
| Create the account, with a key as its owner | [`2d81f157…`](https://stellar.expert/explorer/testnet/tx/2d81f157b07296d9f03bd3946e1b61fb264f015d3e79d01939d200a354ac6d33) |
| Create the contract with version 5, and the account as its admin | [`24ab4264…`](https://stellar.expert/explorer/testnet/tx/24ab4264b2b88b30be8cda8b9e4fc08b7a8054663561f2f90a973b26edf67506) |
| The owner lets the workflow in with a grant | [`bd2d0e91…`](https://stellar.expert/explorer/testnet/tx/bd2d0e9169ef937febced5ec7d5e9d520ba9a7527906747f59fd228b63d3c85c) |

The run in the table above then released version 6.

## The approval of a person

A third contract of the other repository has a release account whose rule names [a person](../docs/install.md#let-a-person-approve-each-release) besides the workflow. We made the key of that person for this test. It was on our computer, as were the keys of the owner, and never in GitHub.

| Step | Transaction or run |
|---|---|
| Create the release account | [`41349f96…`](https://stellar.expert/explorer/testnet/tx/41349f96e2086e053c50976090fd88a15f43b6374d260d0387edbb27f96ee02e) |
| Make the account the admin of the contract | [`f614adf9…`](https://stellar.expert/explorer/testnet/tx/f614adf98ba73f59787a9786a807d966680372d69c8f9e00fe5a3b06b1a1a770) |
| The owner adds the person to the rule | [`02a4f241…`](https://stellar.expert/explorer/testnet/tx/02a4f2413bec6bc1273b21072a29e89a276efca78c88f9872f1edf3f3278922d) |
| A run without an approval builds version 7, and the contract [refuses it](#refusals) | [51867253404](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867253404) |
| Another run [builds the commit again](#a-second-build) and gets the same wasm. For a real release, the person does this on their own computer: `npm run approve` builds before it signs. | [51867488192](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51867488192) |
| The person signs for that wasm. A second run of the same commit gets the approval and releases. | [51867670979](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867670979) |

[The transaction](https://stellar.expert/explorer/testnet/tx/4e98c65d50663c34bc4af7138245d3023b455626baa9fa68a51d9fd6f39b76fb) has both: the token of GitHub, and the signature of the person.

## A contract that a run deployed

No key was ever the admin of the fourth contract of the other repository. We created its release account from [the plan for a new contract](../docs/install.md#from-a-workflow-run), when there was no contract yet.

| Step | Transaction or run |
|---|---|
| Create the release account. Its rules name the address that the contract will get. | [`d26bde9d…`](https://stellar.expert/explorer/testnet/tx/d26bde9dd844b14ad547ff2e9445b6ce7cc6f07dd14066f0b1362dffe840781e) |
| Test the key of the owner | [`48ef2ec2…`](https://stellar.expert/explorer/testnet/tx/48ef2ec2010d769eaec7a16796f787b261ea4ae93e9e6221af4212d85ac071ef) |
| A run publishes version 8, and the Registry [deploys the contract](https://stellar.expert/explorer/testnet/tx/c17233fc4189fc96845eebfff4b6083c85f274f8660ea6761490fcfe735ad7ec) with that account as its admin | [52056835204](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/52056835204) |
| The next run still has the line `first-version: true`. It finds the contract and stops before it signs. | [52057104906](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/52057104906) |
| Without that line, a run upgrades the contract to version 9 | [52057479596](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/52057479596) |

## A second build

Each run built a commit on a machine of its own and compared the two files. The hashes are the same. The run for version 7 got a commit that had no release yet. The others got one input, the transaction of a release above, and checked GitHub's signature first.

| Released | Built again | Hash of both files |
|---|---|---|
| Version 5 of the contract of the other repository | [51424128432](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51424128432) | `52d9a343a255a0e68e727a9bf4ba8c8103a8c741e06f9007a6979dc3e954a2e9` |
| Version 6 of the contract with the Perch account | [51432747089](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51432747089) | `ef903ee9ce3ab3ebecb7691f9b17b0eee1025d29e303a50819fc765c9c95b98b` |
| Version 6 of the contract of the other repository | [51434050864](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51434050864) | `3203fac9807fdd1775a5580d7d6cbe769283c1ca65586b3c5668448d3442d881` |
| Version 7 of the contract of the other repository, and of the one with an approver | [51867488192](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51867488192) | `91ed194d0ef557f891995b57b2a37d76e6e8148bb04589cef3938e1a5fe244ee` |
| Version 8, the first one of [the contract that a run deployed](#a-contract-that-a-run-deployed) | [52057084467](https://github.com/lidxgoesgiri/Nilkey/actions/runs/52057084467) | `70c532a7808d2c7082f1e335610c093fce3b0551b6bae4f9b192c7526cad1aa8` |

The releases before these do not [record how they were built](../docs/architecture.md#the-shared-workflow), so `npm run rebuild` refuses them.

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
| Release without the approval of the person whom the rule names | 4105 `SignersMissing` | [51867253404](https://github.com/lidxgoesgiri/nilkey-example/actions/runs/51867253404) | [`approved-missing`](testnet/approved-missing.json) |

## The owner stops a workflow

Two of the three keys of the owner signed each step. No workflow run took part.

| Step | Transaction |
|---|---|
| The owner revokes the rule of the arena, and the last run above gets refused | [`a6397811…`](https://stellar.expert/explorer/testnet/tx/a6397811debda19634f3f9b6818057a18d5c3dddf919f900ddb740a35fc174bb) |
| The owner adds the rule again, under a new number | [`1e5c9cfa…`](https://stellar.expert/explorer/testnet/tx/1e5c9cfae7439fb54fe8e2b37b9c5cfe82e1468f97bc8f08c0acf2afd40605f3) |

## A newer shared workflow

The owner of the release account of nilkey-example moved both of its rules to another commit of `release.yml`, with [`update-workflow`](../docs/install.md#later). That happened three times. The rules kept their numbers, and the contract kept its admin.

| New commit | Rule | It gets in | The old commit goes out |
|---|---|---|---|
| `a5492ab` | 1, to upgrade | [`e3c00825…`](https://stellar.expert/explorer/testnet/tx/e3c008257040ede2c0aec84d19808951036c217b5c75cf1e878d9dc937785daf) | [`4827096f…`](https://stellar.expert/explorer/testnet/tx/4827096f23a9eb9fffcbf73aafd9501442a95625e1b60f06d6726cb389113613) |
| `a5492ab` | 2, to publish | [`21bc5e90…`](https://stellar.expert/explorer/testnet/tx/21bc5e90607fdae18ca0cf92bde058881fd7dd70289b138b9e86660440cd1986) | [`a22006ac…`](https://stellar.expert/explorer/testnet/tx/a22006ac53f810ed265645b64c321113e1ac24bef22999405e387bf16589bd7b) |
| `1fe9858` | 1, to upgrade | [`85d013a9…`](https://stellar.expert/explorer/testnet/tx/85d013a9b4da1fa21b026c420467235180aabdb3c8f91714d0ddb59aa8c02e84) | [`09338274…`](https://stellar.expert/explorer/testnet/tx/093382747a100cc9a036453a7c43d10f3682b91697e5296c38c7197fbd995a50) |
| `1fe9858` | 2, to publish | [`439f7f6b…`](https://stellar.expert/explorer/testnet/tx/439f7f6b0336e48a5e49dfcb20f78e58e8523471c551ff03a386ab8241fac258) | [`37f1a8d0…`](https://stellar.expert/explorer/testnet/tx/37f1a8d033c5423149995d91e8363fbf82c570533c7f9a18a1009f964015b57c) |
| `ab2d534` | 1, to upgrade | [`e0851dc7…`](https://stellar.expert/explorer/testnet/tx/e0851dc751c5a042c6534fb8e7f5daa368aadad7690ed3a6be90fd994c722416) | [`0ea71aa2…`](https://stellar.expert/explorer/testnet/tx/0ea71aa28aa0c7246be45e2336e8d7e14d7902adf027d011f913f718f062c4e1) |
| `ab2d534` | 2, to publish | [`1bcf17c9…`](https://stellar.expert/explorer/testnet/tx/1bcf17c955096591a3344f4466896aa12af28420189fbf90fa218350675abd64) | [`ca428d6e…`](https://stellar.expert/explorer/testnet/tx/ca428d6efab6a147342896bb825a6f5ac08230a538a9c2ef1222291a05d894db) |

After the first change, a run that still called the old commit [got refused](#refusals). The next one called the new commit and released version 5. After the second change, a run released version 6, and after the third, version 7.

## New signing keys

| Step | Run | Transaction |
|---|---|---|
| The rotation workflow proposes the keys that GitHub publishes | [51297625145](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51297625145) | [`b3fa0b69…`](https://stellar.expert/explorer/testnet/tx/b3fa0b69aff9775d35d223c2e0224f663ffe8522872fe7675794eeb041748beb) |
| The keys become active after a wait of ten minutes | [51300191327](https://github.com/lidxgoesgiri/Nilkey/actions/runs/51300191327) | [`22caa836…`](https://stellar.expert/explorer/testnet/tx/22caa8367807cbf1d36e879012916cb2144162f5fd31e4e96b048e1702130a10) |

## Check it yourself

- `npm run demo` shows the tokens of four of these refusals to the contract again. It also checks the newest release.
- `npm run rebuild -- e8e07389e3452500146a18330f44196eb41d1918d9deb164d841df15809cc1bd` repeats a [second build](#a-second-build) on your computer. It needs git and Docker.
- `npx vitest run scripts/evidence.test.ts` checks every token in these files: that GitHub signed it, and that it is for the call and the workflow in the file.
