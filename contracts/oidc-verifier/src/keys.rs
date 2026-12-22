//! The active signing keys of the token issuer.

use soroban_sdk::{contracttype, BytesN, Env, Vec};

use crate::{
    error::VerifierError::{self, InvalidKeySet, UnknownKey},
    rsa,
};

const MAX_KEYS: u32 = 16;
const DAY_IN_LEDGERS: u32 = 17_280;
const LIFETIME: u32 = 30 * DAY_IN_LEDGERS;

/// One RSA key of the issuer. `kid_hash` is the SHA-256 of the key id in the token header.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssuerKey {
    pub kid_hash: BytesN<32>,
    pub modulus: BytesN<256>,
}

/// Everything that the contract stores.
#[contracttype]
pub enum DataKey {
    /// The number of the active set. The first one is 1.
    Generation,
    /// The `kid_hash` of every active key, in ascending order.
    KidHashes,
    /// The modulus of the active key with this `kid_hash`.
    Key(BytesN<32>),
    /// The identity of the workflow that may propose keys.
    Rotation,
    /// How long a proposed set waits, in seconds.
    ActivationDelay,
    /// When the token of the newest proposal was issued.
    NewestProposal,
    /// The set that waits to become active.
    Pending,
}

/// A set is sorted without repeats, so that equal sets are equal lists and have one hash.
pub fn validate(keys: &Vec<IssuerKey>) -> Result<(), VerifierError> {
    if keys.is_empty() || keys.len() > MAX_KEYS {
        return Err(InvalidKeySet);
    }
    let mut previous: Option<BytesN<32>> = None;
    for IssuerKey { kid_hash, modulus } in keys.iter() {
        let sorted = previous.is_none_or(|previous| previous < kid_hash);
        if !sorted || !rsa::is_usable(&modulus.to_array()) {
            return Err(InvalidKeySet);
        }
        previous = Some(kid_hash);
    }
    Ok(())
}

/// Replaces the active set with a valid one, and returns the number of the new set.
pub fn activate(e: &Env, keys: &Vec<IssuerKey>) -> u32 {
    let persistent = e.storage().persistent();
    let kid_hashes = Vec::from_iter(e, keys.iter().map(|key| key.kid_hash));
    for old in kid_hashes_of_active(e) {
        if !kid_hashes.contains(&old) {
            persistent.remove(&DataKey::Key(old));
        }
    }
    for IssuerKey { kid_hash, modulus } in keys.iter() {
        persistent.set(&DataKey::Key(kid_hash), &modulus);
    }

    let instance = e.storage().instance();
    let generation = generation(e) + 1;
    instance.set(&DataKey::KidHashes, &kid_hashes);
    instance.set(&DataKey::Generation, &generation);
    generation
}

/// The modulus for a key id. Using a key keeps it and the contract alive.
pub fn find(e: &Env, kid_hash: &[u8; 32]) -> Result<[u8; 256], VerifierError> {
    let key = DataKey::Key(BytesN::from_array(e, kid_hash));
    let storage = e.storage().persistent();
    let modulus: BytesN<256> = storage.get(&key).ok_or(UnknownKey)?;
    let threshold = LIFETIME - DAY_IN_LEDGERS;
    storage.extend_ttl(&key, threshold, LIFETIME);
    // Not the code: its rent can exceed what a transaction may pay. Anyone can pay it separately.
    let this = e.current_contract_address();
    e.deployer()
        .extend_ttl_for_contract_instance(this, threshold, LIFETIME);
    Ok(modulus.to_array())
}

pub fn all(e: &Env) -> Vec<IssuerKey> {
    let kid_hashes = kid_hashes_of_active(e);
    let keys = kid_hashes.iter().map(|kid_hash| {
        let modulus = e
            .storage()
            .persistent()
            .get(&DataKey::Key(kid_hash.clone()))
            .unwrap();
        IssuerKey { kid_hash, modulus }
    });
    Vec::from_iter(e, keys)
}

/// 0 until the constructor has activated the first set.
pub fn generation(e: &Env) -> u32 {
    let number = e.storage().instance().get(&DataKey::Generation);
    number.unwrap_or_default()
}

fn kid_hashes_of_active(e: &Env) -> Vec<BytesN<32>> {
    let kid_hashes = e.storage().instance().get(&DataKey::KidHashes);
    kid_hashes.unwrap_or_else(|| Vec::new(e))
}
