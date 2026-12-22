//! Replaces the signing keys when the issuer changes its own. There is no admin.
//!
//! One workflow, pinned to a commit, reads the keys that the issuer publishes and requests a token
//! for their hash. The active keys verify that token, so every set vouches for the next one. The
//! next set then waits in public, so that whoever distrusts it has time to stop using the contract.

use core::ops::RangeInclusive;

use soroban_sdk::{contractevent, contracttype, Bytes, Env, Vec};

use crate::{
    error::VerifierError::{self, *},
    identity::{Identity, WorkflowRule},
    keys::{self, DataKey, IssuerKey},
    token,
};

/// Users need time to leave, and the next keys must arrive before the issuer signs with them.
const ACTIVATION_DELAYS: RangeInclusive<u64> = 10 * 60..=30 * 24 * 60 * 60;

/// Everything that decides which tokens are accepted.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeySet {
    /// The number of the active set. The first one is 1.
    pub generation: u32,
    pub keys: Vec<IssuerKey>,
    /// The set that waits to replace the active one, and when it can. Both are there, or neither.
    pub pending_keys: Option<Vec<IssuerKey>>,
    pub activates_at: Option<u64>,
    /// The identity of the workflow that may propose keys. Without one the keys never change.
    pub rotation: Option<Bytes>,
    /// How long a proposed set waits, in seconds.
    pub activation_delay: u64,
}

/// A set that waits to become active.
#[contracttype]
struct PendingKeySet {
    keys: Vec<IssuerKey>,
    activates_at: u64,
}

/// A set started to wait. `key_set` shows its keys.
#[contractevent]
pub struct KeySetProposed {
    /// The number that the set gets when it becomes active.
    pub generation: u32,
    pub activates_at: u64,
}

/// The waiting set was withdrawn, because the issuer went back to the active keys.
#[contractevent]
pub struct KeySetProposalCancelled {
    pub generation: u32,
}

/// The waiting set replaced the active one.
#[contractevent]
pub struct KeySetActivated {
    pub generation: u32,
    pub key_count: u32,
}

/// Decides, once and for all, which workflow may propose keys and how long they wait.
pub fn configure(
    e: &Env,
    workflow: Option<Bytes>,
    activation_delay: u64,
) -> Result<(), VerifierError> {
    let storage = e.storage().instance();
    if let Some(identity) = workflow {
        // Whoever can change the code of the workflow could propose any key.
        let WorkflowRule::Commit(_) = Identity::decode(&identity)?.workflow else {
            return Err(InvalidIdentity);
        };
        if !ACTIVATION_DELAYS.contains(&activation_delay) {
            return Err(InvalidActivationDelay);
        }
        storage.set(&DataKey::Rotation, &identity);
    }
    storage.set(&DataKey::ActivationDelay, &activation_delay);
    Ok(())
}

pub fn describe(e: &Env) -> KeySet {
    let storage = e.storage().instance();
    let pending = pending(e).map(|set| (set.keys, set.activates_at));
    let (pending_keys, activates_at) = pending.unzip();
    KeySet {
        generation: keys::generation(e),
        keys: keys::all(e),
        pending_keys,
        activates_at,
        rotation: storage.get(&DataKey::Rotation),
        activation_delay: storage.get(&DataKey::ActivationDelay).unwrap(),
    }
}

/// Returns when the set can become active, or None when it only withdrew the waiting one.
pub fn propose(e: &Env, keys: Vec<IssuerKey>, token: &Bytes) -> Result<Option<u64>, VerifierError> {
    let instance = e.storage().instance();
    let workflow: Bytes = instance.get(&DataKey::Rotation).ok_or(RotationDisabled)?;
    let workflow = Identity::decode(&workflow)?;
    keys::validate(&keys)?;
    // Reading a key skips an entry that it does not know, but comparing two keys does not.
    let keys = Vec::from_iter(e, keys.iter());
    let run = token::check(e, token::KEY_SET, &hash(e, &keys), &workflow, token)?;

    let newest: Option<u64> = instance.get(&DataKey::NewestProposal);
    let is_newer = newest.is_none_or(|newest| run.issued_at > newest);
    if is_newer {
        instance.set(&DataKey::NewestProposal, &run.issued_at);
    }
    let pending = pending(e);
    if let Some(same) = pending.as_ref().filter(|pending| pending.keys == keys) {
        return Ok(Some(same.activates_at));
    }
    let unchanged = keys == keys::all(e);
    if unchanged && pending.is_none() {
        return Err(KeySetUnchanged);
    }
    // Tokens stay valid for minutes. An old one must not undo what a newer accepted one did.
    if !is_newer {
        return Err(StaleProposal);
    }

    let persistent = e.storage().persistent();
    let generation = keys::generation(e) + 1;
    if unchanged {
        persistent.remove(&DataKey::Pending);
        KeySetProposalCancelled { generation }.publish(e);
        return Ok(None);
    }
    let delay: u64 = instance.get(&DataKey::ActivationDelay).unwrap();
    let activates_at = e.ledger().timestamp() + delay;
    persistent.set(&DataKey::Pending, &PendingKeySet { keys, activates_at });
    KeySetProposed {
        generation,
        activates_at,
    }
    .publish(e);
    Ok(Some(activates_at))
}

/// Returns the number of the set that is active from now on.
pub fn activate(e: &Env) -> Result<u32, VerifierError> {
    let PendingKeySet { keys, activates_at } = pending(e).ok_or(NoPendingKeySet)?;
    if e.ledger().timestamp() < activates_at {
        return Err(ActivationTooEarly);
    }
    e.storage().persistent().remove(&DataKey::Pending);
    let generation = keys::activate(e, &keys);
    KeySetActivated {
        generation,
        key_count: keys.len(),
    }
    .publish(e);
    Ok(generation)
}

fn pending(e: &Env) -> Option<PendingKeySet> {
    e.storage().persistent().get(&DataKey::Pending)
}

/// What the workflow requests its token for: these keys, in this contract, after the active set.
fn hash(e: &Env, keys: &Vec<IssuerKey>) -> [u8; 32] {
    let mut address = [0; 56];
    let contract = e.current_contract_address();
    contract.to_string().copy_into_slice(&mut address);

    let mut text = Bytes::from(e.ledger().network_id());
    text.extend_from_array(&address);
    text.extend_from_array(&keys::generation(e).to_be_bytes());
    text.extend_from_array(&keys.len().to_be_bytes());
    for IssuerKey { kid_hash, modulus } in keys.iter() {
        text.append(&kid_hash.into());
        text.append(&modulus.into());
    }
    e.crypto().sha256(&text).to_array()
}
