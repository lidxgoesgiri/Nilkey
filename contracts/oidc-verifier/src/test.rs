extern crate std;

use std::{format, fs, string::String, vec, vec::Vec};

use serde::Deserialize;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        EnvTestConfig, Events as _, Ledger as _, Register,
    },
    xdr::ScErrorType,
    Bytes, BytesN, Env, Event as _,
};

use crate::{
    error::VerifierError,
    keys::{self, DataKey, IssuerKey},
    rsa, OidcVerifier, OidcVerifierClient, TokenAccepted,
};

#[derive(Deserialize)]
struct Key {
    kid_hash: String,
    modulus: String,
}

#[derive(Deserialize)]
struct Case {
    #[serde(default)]
    name: String,
    code: Option<u32>,
    hash: String,
    identity: String,
    ledger_time: u64,
    token: Vec<String>,
}

fn unhex(text: &str) -> Vec<u8> {
    hex::decode(text).unwrap()
}

fn array<const N: usize>(text: &str) -> [u8; N] {
    unhex(text).try_into().unwrap()
}

fn test_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

fn deploy<'a>(env: &Env, contract: impl Register, keys: &[Key]) -> OidcVerifierClient<'a> {
    let keys = keys.iter().map(|key| IssuerKey {
        kid_hash: BytesN::from_array(env, &array(&key.kid_hash)),
        modulus: BytesN::from_array(env, &array(&key.modulus)),
    });
    let address = env.register(contract, (soroban_sdk::Vec::from_iter(env, keys),));
    OidcVerifierClient::new(env, &address)
}

/// The wasm that gets deployed.
fn compiled() -> Vec<u8> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/wasm32v1-none/release/oidc_verifier.wasm"
    );
    fs::read(path).unwrap_or_else(|e| panic!("{path}: {e}. Run `stellar contract build` first"))
}

/// None when the verifier accepts the token, its error code otherwise.
fn refusal(client: &OidcVerifierClient, case: &Case) -> Option<u32> {
    let env = &client.env;
    env.ledger().set_timestamp(case.ledger_time);
    let result = client.try_verify(
        &Bytes::from_slice(env, &unhex(&case.hash)),
        &Bytes::from_slice(env, &unhex(&case.identity)),
        &Bytes::from_slice(env, case.token.join(".").as_bytes()),
    );
    match result {
        Ok(Ok(true)) => None,
        Err(Ok(error)) if error.is_type(ScErrorType::Contract) => Some(error.get_code()),
        other => panic!("{}: {other:?}", case.name),
    }
}

// ---- Shared vectors ----

fn check_vectors(contract: impl Register) {
    #[derive(Deserialize)]
    struct Vectors {
        issuer_keys: Vec<Key>,
        verify: Vec<Case>,
    }
    let vectors: Vectors =
        serde_json::from_str(include_str!("../../../testdata/vectors.json")).unwrap();
    let env = test_env();
    let client = deploy(&env, contract, &vectors.issuer_keys);

    let mut wrong = vec![];
    for case in &vectors.verify {
        let code = refusal(&client, case);
        if code != case.code {
            wrong.push(format!(
                "{}: {code:?} instead of {:?}",
                case.name, case.code
            ));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn gives_every_vector_its_code() {
    check_vectors(OidcVerifier);
}

#[test]
fn gives_every_vector_its_code_as_wasm() {
    check_vectors(compiled().as_slice());
}

// ---- A token issued by GitHub ----

#[derive(Deserialize)]
struct Recording {
    run_id: String,
    issuer_keys: Vec<Key>,
    #[serde(flatten)]
    case: Case,
}

fn recording() -> Recording {
    serde_json::from_str(include_str!("../../../testdata/tokens/github.json")).unwrap()
}

#[test]
fn accepts_a_token_issued_by_github() {
    let env = test_env();
    let recording = recording();
    let client = deploy(&env, compiled().as_slice(), &recording.issuer_keys);

    assert_eq!(refusal(&client, &recording.case), None);
    let accepted = TokenAccepted {
        repository_id: 1_506_644_451,
        run_id: recording.run_id.parse().unwrap(),
        commit: BytesN::from_array(&env, &array("57f7c4cc58bae63d1c106b3de5367d6dbc818c2d")),
        hash: BytesN::from_array(&env, &array(&recording.case.hash)),
    };
    assert_eq!(env.events().all(), [accepted.to_xdr(&env, &client.address)]);
}

/// The network allows 400 million instructions per transaction, and an account does more than this.
#[test]
fn needs_less_than_a_tenth_of_a_transaction() {
    let env = test_env();
    let recording = recording();
    let client = deploy(&env, compiled().as_slice(), &recording.issuer_keys);

    assert_eq!(refusal(&client, &recording.case), None);
    let instructions = env.cost_estimate().resources().instructions;
    assert!(instructions < 40_000_000, "{instructions} instructions");
}

#[test]
fn keeps_the_contract_and_the_used_key_alive_for_30_days() {
    let env = test_env();
    let recording = recording();
    let client = deploy(&env, OidcVerifier, &recording.issuer_keys);

    refusal(&client, &recording.case);
    let used = DataKey::Key(BytesN::from_array(
        &env,
        &array(&recording.issuer_keys[0].kid_hash),
    ));
    env.as_contract(&client.address, || {
        assert_eq!(env.storage().instance().get_ttl(), 30 * 17_280);
        assert_eq!(env.storage().persistent().get_ttl(&used), 30 * 17_280);
    });
}

#[test]
fn refuses_every_changed_byte() {
    let env = test_env();
    let Recording {
        issuer_keys, case, ..
    } = recording();
    let client = deploy(&env, OidcVerifier, &issuer_keys);
    assert_eq!(refusal(&client, &case), None);

    let inputs = [
        unhex(&case.hash),
        unhex(&case.identity),
        case.token.join(".").into_bytes(),
    ];
    for input in 0..inputs.len() {
        for index in 0..inputs[input].len() {
            let mut changed = inputs.clone();
            changed[input][index] ^= 1;
            let [hash, identity, token] = changed.map(|bytes| Bytes::from_slice(&env, &bytes));
            let result = client.try_verify(&hash, &identity, &token);
            assert!(result.is_err(), "input {input}, byte {index}: {result:?}");
        }
    }
}

// ---- RSA ----

#[test]
fn accepts_exactly_the_valid_wycheproof_signatures() {
    #[derive(Deserialize)]
    struct File {
        #[serde(rename = "testGroups")]
        groups: Vec<Group>,
    }
    #[derive(Deserialize)]
    struct Group {
        #[serde(rename = "publicKey")]
        key: PublicKey,
        tests: Vec<Test>,
    }
    #[derive(Deserialize)]
    struct PublicKey {
        modulus: String,
        #[serde(rename = "publicExponent")]
        exponent: String,
    }
    #[derive(Deserialize)]
    struct Test {
        #[serde(rename = "tcId")]
        id: u32,
        msg: String,
        sig: String,
        result: String,
    }
    let file: File = serde_json::from_str(include_str!(
        "../../../testdata/wycheproof/rsa_signature_2048_sha256_test.json"
    ))
    .unwrap();
    let env = test_env();

    for Group { key, tests } in file.groups {
        // Two of the 259 cases are for keys with the exponent 3, which the verifier does not have.
        if key.exponent != "010001" {
            assert_eq!(tests.len(), 1);
            continue;
        }
        // The file writes a zero byte in front of the modulus.
        let modulus = array(key.modulus.strip_prefix("00").unwrap());
        for test in tests {
            env.cost_estimate().budget().reset_unlimited();
            let hash = env
                .crypto()
                .sha256(&Bytes::from_slice(&env, &unhex(&test.msg)))
                .to_array();
            let accepted = <[u8; 256]>::try_from(unhex(&test.sig))
                .is_ok_and(|signature| rsa::verify(&modulus, &signature, &hash));
            assert_eq!(accepted, test.result == "valid", "test {}", test.id);
        }
    }
}

// ---- Identities and keys ----

#[test]
fn every_identity_is_its_own_canonical_key() {
    let env = test_env();
    let Recording {
        issuer_keys, case, ..
    } = recording();
    let client = deploy(&env, OidcVerifier, &issuer_keys);
    let identity = Bytes::from_slice(&env, &unhex(&case.identity));
    let mut other = identity.clone();
    other.set(10, 1);
    let too_short = identity.slice(1..);

    assert_eq!(client.canonicalize_key(&identity), identity);
    let batch = soroban_sdk::vec![&env, other, identity];
    assert_eq!(client.batch_canonicalize_key(&batch), batch);
    let refused = Err(Ok(VerifierError::InvalidIdentity.into()));
    assert_eq!(client.try_canonicalize_key(&too_short), refused);
}

#[test]
fn lists_the_installed_keys() {
    let env = test_env();
    let keys = recording().issuer_keys;
    let client = deploy(&env, OidcVerifier, &keys);

    let installed: Vec<_> = client
        .key_set()
        .iter()
        .map(|key| (key.kid_hash.to_array(), key.modulus.to_array()))
        .collect();
    let expected: Vec<_> = keys
        .iter()
        .map(|key| (array(&key.kid_hash), array(&key.modulus)))
        .collect();
    assert_eq!(installed, expected);
}

#[test]
fn refuses_key_sets_that_are_not_sorted_rsa_2048_keys() {
    let env = test_env();
    let client = deploy(&env, OidcVerifier, &recording().issuer_keys);
    let key = |kid: u8, first: u8, last: u8| {
        let mut modulus = [1; 256];
        (modulus[0], modulus[255]) = (first, last);
        IssuerKey {
            kid_hash: BytesN::from_array(&env, &[kid; 32]),
            modulus: BytesN::from_array(&env, &modulus),
        }
    };
    let install = |keys: Vec<IssuerKey>| {
        let keys = soroban_sdk::Vec::from_iter(&env, keys);
        env.as_contract(&client.address, || keys::install(&env, &keys))
    };

    assert_eq!(install(vec![key(1, 0x80, 1), key(2, 0xff, 3)]), Ok(()));
    assert_eq!(
        install((0..16).map(|kid| key(kid, 0x80, 1)).collect()),
        Ok(())
    );
    for (name, keys) in [
        ("no key", vec![]),
        ("17 keys", (0..17).map(|kid| key(kid, 0x80, 1)).collect()),
        ("a repeated key id", vec![key(1, 0x80, 1), key(1, 0x80, 1)]),
        (
            "key ids that go down",
            vec![key(2, 0x80, 1), key(1, 0x80, 1)],
        ),
        ("a modulus of 2047 bits", vec![key(1, 0x7f, 1)]),
        ("an even modulus", vec![key(1, 0x80, 2)]),
    ] {
        assert_eq!(install(keys), Err(VerifierError::InvalidKeySet), "{name}");
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #4030)")]
fn does_not_deploy_without_keys() {
    deploy(&test_env(), OidcVerifier, &[]);
}
