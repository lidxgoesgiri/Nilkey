//! The signing keys, and how the rotation workflow replaces them.

use std::panic::catch_unwind;

use soroban_sdk::{Address, IntoVal as _, Map, Symbol, Val};

use super::*;
use crate::{
    KeySet, KeySetActivated, KeySetProposalCancelled, KeySetProposed,
    VerifierError::{self, *},
};

/// The ledger time of a new verifier, and how long its proposals wait.
const START: u64 = 1_798_000_030;
const DELAY: u64 = 600;

#[derive(Deserialize)]
pub struct KeySets {
    network_passphrase: String,
    verifier: String,
    rotation: String,
    proposals: Vec<Proposal>,
}

#[derive(Deserialize)]
struct Proposal {
    name: String,
    code: Option<u32>,
    keys: Vec<Key>,
    token: Vec<String>,
}

/// A verifier that accepts proposals.
struct World {
    env: Env,
    client: OidcVerifierClient<'static>,
    vectors: Vectors,
}

impl World {
    fn new(contract: impl Register) -> Self {
        Self::with_delay(contract, DELAY)
    }

    fn with_delay(contract: impl Register, delay: u64) -> Self {
        let env = test_env();
        let vectors = vectors();
        let sets = &vectors.key_sets;
        let passphrase = Bytes::from_slice(&env, sets.network_passphrase.as_bytes());
        let network_id = env.crypto().sha256(&passphrase).to_array();
        env.ledger().set_network_id(network_id);
        env.ledger().set_timestamp(START);

        let address = Address::from_str(&env, &sets.verifier);
        let keys = issuer_keys(&env, &vectors.issuer_keys);
        let rotation = Bytes::from_slice(&env, &unhex(&sets.rotation));
        env.register_at(&address, contract, (keys, Some(rotation), delay));
        Self {
            client: OidcVerifierClient::new(&env, &address),
            env,
            vectors,
        }
    }

    fn proposal(&self, name: &str) -> &Proposal {
        let mut proposals = self.vectors.key_sets.proposals.iter();
        proposals.find(|proposal| proposal.name == name).unwrap()
    }

    fn keys(&self, name: &str) -> soroban_sdk::Vec<IssuerKey> {
        issuer_keys(&self.env, &self.proposal(name).keys)
    }

    fn propose(&self, name: &str) -> Result<Option<u64>, VerifierError> {
        self.propose_keys(&self.keys(name), name)
    }

    /// Proposes these keys with the token of the proposal that has this name.
    fn propose_keys(
        &self,
        keys: &soroban_sdk::Vec<IssuerKey>,
        name: &str,
    ) -> Result<Option<u64>, VerifierError> {
        let token = self.proposal(name).token.join(".");
        let token = Bytes::from_slice(&self.env, token.as_bytes());
        let answer = self.client.try_propose_key_set(keys, &token);
        answer.map(Result::unwrap).map_err(Result::unwrap)
    }

    fn activate(&self) -> Result<u32, VerifierError> {
        let answer = self.client.try_activate_key_set();
        answer.map(Result::unwrap).map_err(Result::unwrap)
    }

    /// What `verify` answers to one of the shared tokens.
    fn refusal(&self, name: &str) -> Option<u32> {
        let mut cases = self.vectors.verify.iter();
        refusal(&self.client, cases.find(|case| case.name == name).unwrap())
    }

    fn set_seconds_after_start(&self, seconds: u64) {
        self.env.ledger().set_timestamp(START + seconds);
    }
}

// ---- Sets ----

#[test]
fn shows_everything_that_decides_which_tokens_are_accepted() {
    let world = World::new(OidcVerifier);
    let mut expected = KeySet {
        generation: 1,
        keys: issuer_keys(&world.env, &world.vectors.issuer_keys),
        pending_keys: None,
        activates_at: None,
        rotation: Some(Bytes::from_slice(
            &world.env,
            &unhex(&world.vectors.key_sets.rotation),
        )),
        activation_delay: DELAY,
    };
    assert_eq!(world.client.key_set(), expected);

    world.propose("next").unwrap();
    expected.pending_keys = Some(world.keys("next"));
    expected.activates_at = Some(START + DELAY);
    assert_eq!(world.client.key_set(), expected);
}

#[test]
fn refuses_key_sets_that_are_not_sorted_rsa_2048_keys() {
    let World { env, client, .. } = World::new(OidcVerifier);
    let key = |kid: u8, first: u8, last: u8| {
        let mut modulus = [1; 256];
        (modulus[0], modulus[255]) = (first, last);
        IssuerKey {
            kid_hash: BytesN::from_array(&env, &[kid; 32]),
            modulus: BytesN::from_array(&env, &modulus),
        }
    };
    let set = |size: u8| (0..size).map(|kid| key(kid, 0x80, 1)).collect();
    // The keys are checked first, so with an empty token a valid set gets another code.
    let refusal = |keys: Vec<IssuerKey>| {
        let keys = soroban_sdk::Vec::from_iter(&env, keys);
        let answer = client.try_propose_key_set(&keys, &Bytes::new(&env));
        answer.unwrap_err().unwrap()
    };

    for keys in [vec![key(1, 0x80, 1), key(2, 0xff, 3)], set(1), set(16)] {
        assert_eq!(refusal(keys), MalformedToken);
    }
    for (name, keys) in [
        ("no key", set(0)),
        ("17 keys", set(17)),
        ("a repeated key id", vec![key(1, 0x80, 1), key(1, 0x80, 1)]),
        (
            "key ids that go down",
            vec![key(2, 0x80, 1), key(1, 0x80, 1)],
        ),
        ("a modulus of 2047 bits", vec![key(1, 0x7f, 1)]),
        ("an even modulus", vec![key(1, 0x80, 2)]),
    ] {
        assert_eq!(refusal(keys), InvalidKeySet, "{name}");
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #4030)")]
fn does_not_deploy_without_keys() {
    deploy(&test_env(), OidcVerifier, &[]);
}

/// Whoever can change the rotation workflow could propose any key.
#[test]
#[should_panic(expected = "Error(Contract, #4002)")]
fn does_not_deploy_with_a_rotation_workflow_that_can_change() {
    let env = test_env();
    let Vectors {
        issuer_keys: keys,
        verify,
        ..
    } = vectors();
    let release = Bytes::from_slice(&env, &unhex(&verify[0].identity));
    env.register(
        OidcVerifier,
        (issuer_keys(&env, &keys), Some(release), DELAY),
    );
}

/// Users need time to leave, and the keys must arrive before the issuer signs with them.
#[test]
fn deploys_only_with_a_wait_of_ten_minutes_to_thirty_days() {
    let is_refused = |delay: u64| {
        let deployment = catch_unwind(|| World::with_delay(OidcVerifier, delay));
        let Err(panic) = deployment else {
            return false;
        };
        let message = panic.downcast::<String>().unwrap();
        assert!(message.contains("Error(Contract, #4036)"), "{message}");
        true
    };
    let longest = 30 * 24 * 60 * 60;
    assert!(!is_refused(600) && !is_refused(longest));
    for delay in [0, 599, longest + 1, u64::MAX] {
        assert!(is_refused(delay), "{delay} seconds");
    }
}

// ---- Proposals ----

fn check_proposals(new_world: impl Fn() -> World) {
    let mut wrong = vec![];
    for Proposal { name, code, .. } in &new_world().vectors.key_sets.proposals {
        let answer = new_world().propose(name).err().map(|error| error as u32);
        if answer != *code {
            wrong.push(format!("{name}: {answer:?} instead of {code:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn gives_every_proposal_its_code() {
    check_proposals(|| World::new(OidcVerifier));
}

#[test]
fn gives_every_proposal_its_code_as_wasm() {
    check_proposals(|| World::new(compiled().as_slice()));
}

#[test]
fn a_proposed_set_replaces_the_keys_after_the_wait() {
    let world = World::new(OidcVerifier);
    let World { env, client, .. } = &world;
    let (signed_by_the_new_key, signed_by_the_old_key) = ("unknown_key", "signed_by_the_spare_key");

    assert_eq!(world.propose("next"), Ok(Some(START + DELAY)));
    let proposed = KeySetProposed {
        generation: 2,
        activates_at: START + DELAY,
    };
    assert_eq!(env.events().all(), [proposed.to_xdr(env, &client.address)]);
    assert_eq!(world.refusal(signed_by_the_new_key), Some(4006));
    assert_eq!(world.refusal(signed_by_the_old_key), None);

    world.set_seconds_after_start(DELAY);
    assert_eq!(world.activate(), Ok(2));
    let activated = KeySetActivated {
        generation: 2,
        key_count: 2,
    };
    assert_eq!(env.events().all(), [activated.to_xdr(env, &client.address)]);
    assert_eq!(world.refusal(signed_by_the_new_key), None);
    assert_eq!(world.refusal(signed_by_the_old_key), Some(4006));

    let set = client.key_set();
    assert_eq!((set.generation, set.keys), (2, world.keys("next")));
    assert_eq!((set.pending_keys, set.activates_at), (None, None));
}

#[test]
fn a_set_does_not_become_active_before_its_wait_is_over() {
    let world = World::new(OidcVerifier);
    assert_eq!(world.activate(), Err(NoPendingKeySet));

    world.propose("next").unwrap();
    world.set_seconds_after_start(DELAY - 1);
    assert_eq!(world.activate(), Err(ActivationTooEarly));
    world.set_seconds_after_start(DELAY);
    assert_eq!(world.activate(), Ok(2));
    assert_eq!(world.activate(), Err(NoPendingKeySet));
}

#[test]
fn a_new_set_vouches_for_the_one_after_it() {
    let world = World::new(OidcVerifier);
    world.propose("next").unwrap();
    world.set_seconds_after_start(DELAY);
    world.activate().unwrap();

    // A key of both sets signed this token, but the token was requested while the first was active.
    assert_eq!(world.propose("newer"), Err(AudienceMismatch));
    assert_eq!(world.propose("after_next"), Ok(Some(START + DELAY + DELAY)));
}

#[test]
fn proposing_the_waiting_set_again_does_not_restart_the_wait() {
    let world = World::new(OidcVerifier);
    world.propose("next").unwrap();

    world.set_seconds_after_start(50);
    assert_eq!(world.propose("next"), Ok(Some(START + DELAY)));
    assert!(world.env.events().all().events().is_empty());
}

/// Reading a key skips an entry that it does not know, but comparing two keys does not.
#[test]
fn unknown_entries_in_the_keys_do_not_restart_the_wait() {
    let world = World::new(OidcVerifier);
    let env = &world.env;
    let plain = world.keys("next");
    let padded = plain.iter().map(|key| {
        let key: Val = key.into_val(env);
        let mut entries: Map<Symbol, Val> = key.into_val(env);
        entries.set(Symbol::new(env, "note"), Val::VOID.to_val());
        entries
    });
    let padded: Val = soroban_sdk::Vec::from_iter(env, padded).into_val(env);
    let padded: soroban_sdk::Vec<IssuerKey> = padded.into_val(env);
    assert_ne!(padded, plain);

    let first = world.propose_keys(&padded, "next");
    assert_eq!(first, Ok(Some(START + DELAY)));
    world.set_seconds_after_start(50);
    for keys in [&padded, &plain] {
        let again = world.propose_keys(keys, "next_again");
        assert_eq!(again, first);
    }
}

#[test]
fn only_a_newer_token_replaces_the_waiting_set() {
    let world = World::new(OidcVerifier);
    world.propose("next").unwrap();
    for name in ["older", "sixteen_keys"] {
        assert_eq!(world.propose(name), Err(StaleProposal), "{name}");
    }
    let waiting = || world.client.key_set().pending_keys;
    assert_eq!(waiting(), Some(world.keys("next")));

    world.set_seconds_after_start(50);
    assert_eq!(world.propose("newer"), Ok(Some(START + 50 + DELAY)));
    assert_eq!(waiting(), Some(world.keys("newer")));
}

#[test]
fn proposing_the_waiting_set_again_protects_it_from_older_tokens() {
    let world = World::new(OidcVerifier);
    world.propose("next").unwrap();
    world.propose("next_again").unwrap();
    assert_eq!(world.propose("newer"), Err(StaleProposal));
}

#[test]
fn proposing_the_active_set_withdraws_the_waiting_one() {
    let world = World::new(OidcVerifier);
    world.propose("next").unwrap();

    assert_eq!(world.propose("active"), Ok(None));
    let cancelled = KeySetProposalCancelled { generation: 2 };
    let cancelled = cancelled.to_xdr(&world.env, &world.client.address);
    assert_eq!(world.env.events().all(), [cancelled]);
    assert_eq!(world.client.key_set().pending_keys, None);

    // The token of the withdrawn set has not expired, but it must not bring the set back.
    assert_eq!(world.propose("next"), Err(StaleProposal));
    assert_eq!(world.propose("newer"), Ok(Some(START + DELAY)));
}

#[test]
fn keys_never_change_without_a_rotation_workflow() {
    let env = test_env();
    let keys = recording().issuer_keys;
    let client = deploy(&env, OidcVerifier, &keys);

    let answer = client.try_propose_key_set(&issuer_keys(&env, &keys), &Bytes::new(&env));
    assert_eq!(answer, Err(Ok(RotationDisabled)));
    assert_eq!(client.key_set().rotation, None);
}

/// The network allows 400 million instructions per transaction.
#[test]
fn sixteen_new_keys_need_less_than_a_quarter_of_a_transaction() {
    let world = World::new(compiled().as_slice());
    let instructions = || world.env.cost_estimate().resources().instructions;

    world.propose("sixteen_keys").unwrap();
    let proposal = instructions();
    world.set_seconds_after_start(DELAY);
    world.activate().unwrap();
    let activation = instructions();
    std::println!("16 keys: proposal {proposal}, activation {activation} instructions");
    assert!(proposal.max(activation) < 100_000_000);
}
