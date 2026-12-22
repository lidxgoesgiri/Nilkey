# Nilkey

**Upgrade a Stellar contract from GitHub Actions without storing a release key.**

> Status: in development, testnet only, not audited. Values marked `TBD` are filled in after the first deployment.

[Live demo](TBD) · [API reference](TBD) · [Architecture](docs/architecture.md) · [Security](docs/security.md)

## What it does

Teams that release Stellar contracts from CI keep a secret key in GitHub. Whoever gets that key can replace the contract's code.

Nilkey removes the key. GitHub signs a short-lived token for every workflow run. A Nilkey release account becomes the admin of your contract and accepts that token as the signature for one exact call: this network, this contract, this function, this wasm hash, this nonce. The check runs on-chain, in Soroban. A run from another repository, branch, workflow or environment is refused, and the error code says why.

**Who it is for:** teams that release Stellar contracts from GitHub Actions.

## How to run

You need Node.js 22.18 or newer. The demo needs no account, no secret and no `.env` file.

```bash
git clone https://github.com/lidxgoesgiri/Nilkey.git
cd Nilkey
npm ci
npm run demo
```

`npm run demo` talks to the contracts on testnet and does two things:

1. It replays 12 attacks against the deployed verifier and checks that each one is refused with the expected error code.
2. It re-verifies one release from its transaction. It uses the latest release that the RPC node still has, or the copy in `evidence/testnet/` when the node has dropped it (nodes keep 7 days).

### Run the API locally

```bash
docker compose up
```

This starts PostgreSQL and the API on `http://localhost:8080`, filled with a snapshot of real testnet releases that is verified again during import. No secrets are needed. Starting a live release is off in this mode, because it needs a GitHub token.

### Environment variables

Only needed to run the API outside Docker. See `backend/.env.example`.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `HMAC_SECRET` | yes | At least 32 characters. Used to pseudonymise requester IPs. |
| `CRON_SECRET` | on Vercel | Protects the scheduled sync |
| `GITHUB_PAT` | no | Fine-grained token for one repository, Actions: write. Enables live releases. |
| `RPC_URL` | no | Defaults to the public testnet RPC |

### Commands

| Command | What it does |
|---|---|
| `npm run demo` | Attacks and release verification against testnet |
| `npm test` | SDK, action and API tests |
| `npm run test:contracts` | Contract tests, in Docker |
| `npm run verify:deployment` | Compares testnet with `contracts/deployments/testnet.json` |
| `npm run verify` | Lint, type check and all of the tests above |

## Verify it yourself

| Contract | Testnet ID | Wasm hash |
|---|---|---|
| `oidc-verifier` | TBD | TBD |
| `release-policy` | TBD | TBD |
| `release-account` (demo) | TBD | TBD |
| `demo-app` | TBD | TBD |

| Release | GitHub run | Transaction |
|---|---|---|
| TBD | TBD | TBD |

To see a refusal from GitHub itself, fork this repository and run the `demo-release` workflow in your fork. The contract answers `RepositoryMismatch (4010)`.

## How it works

```mermaid
sequenceDiagram
    participant W as Workflow run
    participant G as GitHub OIDC
    participant A as Release account
    participant V as Verifier
    participant P as Policy
    participant C as Your contract
    W->>W: build the wasm, prepare one authorization, hash it
    W->>G: ask for a token with that hash as audience
    G-->>W: token signed by GitHub
    W->>A: transaction with the token as signature
    A->>V: verify signature, repository, workflow, ref, time
    A->>P: is this function allowed for this rule?
    A-->>C: upgrade(wasm_hash)
```

Details: [docs/protocol.md](docs/protocol.md).

## What is real and what is recorded

| Part | Status |
|---|---|
| Token verification, policy, upgrade | TBD |
| Attack replay | TBD |
| Release history in Docker | TBD |
| Issuer key rotation | TBD |
| Mainnet | Not deployed |

## Limits

- Permission to upgrade is full control of the target contract. New code can change the admin or move funds. Nilkey removes the key that can be stolen; required reviewers on the GitHub environment decide what gets released.
- The demo's own GitHub environment has no required reviewers, so that visitors can start a release. A real project should require them.
- The chain proves which run asked for an upgrade. It does not prove that the wasm was built from that commit.
- You trust GitHub's signing keys and the people who administer the repository.
- New GitHub signing keys are added on-chain by a pinned workflow after a delay. If GitHub switched to an unannounced key, releases would stop until the owner points the account to a new verifier.
- Tokens stay on-chain forever. They contain the repository name, commit, run ID, workflow, environment and the GitHub username that started the run.
- GitHub is the only supported issuer.
- On mainnet you still need one key to pay fees. It has no rights over the contract.

## Prior work and credits

- Built on [OpenZeppelin Stellar Contracts](https://github.com/OpenZeppelin/stellar-contracts) 0.8.0 (MIT) and the Stellar SDKs (Apache-2.0).
- RSA test vectors from [Wycheproof](https://github.com/C2SP/wycheproof) (Apache-2.0).
- The idea of using a GitHub token as an on-chain signer was explored earlier by Knos on Solana and FreeCodeFund on EVM. TBD: links and what differs.

## License

MIT
