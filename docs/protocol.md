# Protocol

The contracts, the SDK and the action agree on the bytes below. [`testdata/vectors.json`](../testdata/vectors.json) has examples of all of them, and the Rust and TypeScript tests both read that file.

## Identity

An identity names the workflow runs that a rule trusts. It is 135 bytes long.

| Offset | Size | Field | Value |
|---|---|---|---|
| 0 | 1 | Version | `01` |
| 1 | 1 | Ref mode | `00` for one ref, `01` for any tag |
| 2 | 1 | Workflow mode | `00` when the workflow file comes from the same ref as the source, `01` when it is pinned to a commit |
| 3 | 8 | `repository_id` | Big-endian, not 0 |
| 11 | 8 | `repository_owner_id` | Big-endian, not 0 |
| 19 | 32 | Environment | SHA-256 of its name |
| 51 | 32 | Workflow file | SHA-256 of `owner/repo/.github/workflows/file.yml` |
| 83 | 32 | Ref | SHA-256 of a full ref such as `refs/heads/main`. Zeros for any tag. |
| 115 | 20 | Workflow commit | Zeros unless the workflow is pinned |

Each identity has one valid form, so equal bytes mean equal signers. Upper and lower case matter in names: `Release` and `release` are two environments.

`encodeIdentity()` in [`sdk/src/identity.ts`](../sdk/src/identity.ts) writes it, [`identity.rs`](../contracts/oidc-verifier/src/identity.rs) reads it.

## What a token approves

Stellar asks a contract account to sign `signature_payload`: a hash of the network, a nonce, the last valid ledger, the account and the call with its arguments. OpenZeppelin's smart account adds the number of the rule:

```text
digest   = SHA256(XDR(ScVal::Map {
             account:           Address,
             context_rule_ids:  Vec[U32],
             signature_payload: Bytes }))

audience = "nilkey:release:v1:" + digest in lowercase hex
```

The run asks GitHub for a token with this audience. The token goes into the transaction as the signature:

```text
Map {
  context_rule_ids: Vec[U32(rule)],
  signers: Map { Vec[Symbol("External"), Address(verifier), Bytes(identity)]: Bytes(token) }
}
```

A token therefore fits one call. The network accepts each nonce once, and the SDK lets the approval end after 60 ledgers, which is about five minutes.

### A person besides the workflow

A rule can have a second signer, the address of a person. The policy wants every signer of a rule, so a release then needs both. The signature has one more entry, which comes first:

```text
signers: Map {
  Vec[Symbol("Delegated"), Address(person)]: Bytes(),
  Vec[Symbol("External"), Address(verifier), Bytes(identity)]: Bytes(token)
}
```

This entry proves nothing. The account therefore asks the network whether the person approves the following call, and the transaction has a second authorization with their signature:

```text
account.__check_auth(Map { account, context_rule_ids, signature_payload })
```

It has the same map that the digest is made of, so it is for the same nonce, last ledger and call. The person signs it before the run starts. Their authorization, as XDR in base64, is what we call an approval.

Both authorizations have the same nonce and the same last ledger. The run reads the two from the approval and knows from them what the account has to sign. `npm run approve` sets the last ledger 17,280 ledgers ahead, which is about a day.

The digest does not name the signers. A token is good for its call with or without an approval, and only the policy counts who signed.

### Perch accounts

[Perch](https://github.com/stellar-registry/perch) is a smart account from the Stellar Registry project. It takes the same signature for another digest of the same three values:

```text
bound  = SHA256("perch/account/auth-addr-v1" || account (32 bytes) || signature_payload)
digest = SHA256(bound || XDR(ScVal::Vec[U32(rule)]))
```

A Perch account names this digest `addr_oz_v1` in the answer of `capabilities()`. The SDK asks for it before each release. An account without that function gets the digest of OpenZeppelin, and one that names another digest gets no signature.

## Token checks

The verifier stops at the first check that fails and reports its code. It reads no claim before it has verified the signature. It checks the times last, so an old token still shows which other rule it breaks.

| # | Check | Error |
|---|---|---|
| 1 | The hash to sign has 32 bytes | 4001 `InvalidHash` |
| 2 | The identity follows the format above | 4002 `InvalidIdentity` |
| 3 | The token has at most 8192 bytes | 4003 `TokenTooLarge` |
| 4 | Three parts of base64url, a readable header, a signature of 256 bytes | 4004 `MalformedToken` |
| 5 | `alg` is `RS256` | 4005 `UnsupportedAlgorithm` |
| 6 | The verifier has a key with this `kid` | 4006 `UnknownKey` |
| 7 | The RSA signature is valid | 4007 `SignatureInvalid` |
| 8 | Every claim that is compared is there once, without escaped characters | 4004 `MalformedToken` |
| 9 | `iss` is `https://token.actions.githubusercontent.com` | 4008 `IssuerMismatch` |
| 10 | `aud` is the audience of this call | 4009 `AudienceMismatch` |
| 11 | `repository_id` matches | 4010 `RepositoryMismatch` |
| 12 | `repository_owner_id` matches | 4011 `OwnerMismatch` |
| 13 | `environment` matches | 4012 `EnvironmentMismatch` |
| 14 | `job_workflow_ref` names the workflow file, at the ref of the run unless it is pinned | 4013 `WorkflowMismatch` |
| 15 | `job_workflow_sha` is the pinned commit | 4014 `WorkflowCommitMismatch` |
| 16 | `ref` matches, or is a tag when any tag is allowed | 4015 `RefMismatch` |
| 17 | `event_name` is `push`, `workflow_dispatch`, `release` or `schedule` | 4016 `EventNotAllowed` |
| 18 | `run_attempt` is 1 | 4017 `RerunNotAllowed` |
| 19 | `runner_environment` is `github-hosted` | 4018 `RunnerNotAllowed` |
| 20 | `nbf` and `iat` are at most 60 seconds ahead of the ledger | 4019 `TokenNotYetValid` |
| 21 | `exp` is later than the ledger | 4020 `TokenExpired` |

The signature is RSASSA-PKCS1-v1_5 with SHA-256, a modulus of 2048 bits and the exponent 65537. The verifier refuses a signature that is not smaller than the modulus. It builds the 256 bytes that the decrypted signature must have and compares all of them, so there is no padding to parse.

## Rules and calls

A rule of a release account names one contract, one identity and a list of calls. Rule 0 belongs to the owner and has no list. The policy checks each call of the other rules.

| Code | Contract | Meaning |
|---|---|---|
| 4101 `NotInstalled` | Policy | The rule has no list of calls |
| 4102 `AlreadyInstalled` | Policy | The rule has a list already |
| 4103 `InvalidParams` | Policy | The list has no function or more than four, one of them twice, or more than eight fixed arguments |
| 4104 `UnsupportedRule` | Policy | The rule has no signer, or is not for one other contract |
| 4105 `SignersMissing` | Policy | A signer of the rule did not sign |
| 4106 `CallNotAllowed` | Policy | The rule does not allow this function or contract |
| 4107 `ArgumentMismatch` | Policy | An argument is not the fixed one |
| 4201 `InvalidRules` | Account | A new account needs one to four rules |
| 4202 `InvalidTarget` | Account | The target is the account, its owner, its verifier or its policy |
| 4203 `OwnerRuleLocked` | Account | Rule 0 changes only through `set_owner` |
| 4204 `SingleCallOnly` | Account | A workflow signs for one call at a time |
| 4205 `PolicyRequired` | Account | A rule without a policy would allow every function |

A list fixes an argument by the SHA-256 of its XDR. For `upgrade(new_wasm_hash, operator)` the operator is fixed to the account. Two functions of the Stellar Registry have fixed arguments too:

- `publish_hash(wasm_name, author, wasm_hash, version)`: the name, and the account as the author
- `deploy(wasm_name, version, contract_name, admin, init, deployer)`: everything but the version. Both names are the same, the account is the admin and the only argument of the constructor, and there is no deployer.

`explainError()` in the SDK turns a code into a sentence that says what to do.

## Signing keys

The verifier stores the SHA-256 of each `kid` with its modulus. GitHub changes its keys now and then, and nobody has admin rights to install the new ones. Instead, [`rotate-keys.yml`](../.github/workflows/rotate-keys.yml) reads the keys that GitHub publishes and requests a token for them. It stops when the key that signed this token is not among them, because such a set would refuse GitHub's next token.

```text
payload  = network id (32) || verifier address (56 ASCII) || generation (u32) || number of keys (u32)
           || for each key, by ascending kid hash: kid hash (32) || modulus (256)
audience = "nilkey:keys:v1:" + SHA256(payload) in lowercase hex
```

1. The verifier checks this token like any other. The identity comes from its constructor and pins the workflow file to one commit.
2. The active keys verify the token, so each set vouches for the next one. `generation` is the number of the active set, which makes old tokens useless after a change.
3. The new set waits. The wait is fixed at deployment, between ten minutes and thirty days. Our testnet verifier waits ten minutes.
4. Then anyone can activate it.

A token that is newer than the last accepted one replaces the waiting set. If it carries the active keys, it withdraws the waiting set.

| Code | Meaning |
|---|---|
| 4030 `InvalidKeySet` | No key or more than 16, not sorted, or a key that is not RSA-2048 |
| 4031 `KeySetUnchanged` | These keys are active already |
| 4032 `StaleProposal` | A proposal with a token at least as new was accepted before |
| 4033 `NoPendingKeySet` | No set waits |
| 4034 `ActivationTooEarly` | The wait is not over |
| 4035 `RotationDisabled` | This verifier was deployed without a rotation workflow |
| 4036 `InvalidActivationDelay` | The wait at deployment is too short or too long |

## Check a release without us

The transaction of a release has everything in it. `inspectRelease()` in [`sdk/src/inspect.ts`](../sdk/src/inspect.ts) uses only the transaction, the event of the policy, the time of the ledger and GitHub's public key. It calls none of our contracts and asks no server of ours:

1. Take the token out of the authorization in the transaction.
2. Verify its signature with GitHub's key.
3. Compute the digest from the authorization and compare it with the audience of the token.
4. Compare the claims with the identity, and the call with the event.
5. Check that the token was valid when the ledger closed.

`npm run demo` does this for the newest release.
