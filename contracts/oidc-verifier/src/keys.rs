//! The signing keys of the token issuer.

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

#[contracttype]
pub enum DataKey {
    /// The `kid_hash` of every key, in ascending order.
    KidHashes,
    /// The modulus of the key with this `kid_hash`.
    Key(BytesN<32>),
}

pub fn install(e: &Env, keys: &Vec<IssuerKey>) -> Result<(), VerifierError> {
    if keys.is_empty() || keys.len() > MAX_KEYS {
        return Err(InvalidKeySet);
    }
    let mut kid_hashes: Vec<BytesN<32>> = Vec::new(e);
    for IssuerKey { kid_hash, modulus } in keys.iter() {
        let sorted = kid_hashes.last().is_none_or(|previous| previous < kid_hash);
        if !sorted || !rsa::is_usable(&modulus.to_array()) {
            return Err(InvalidKeySet);
        }
        e.storage()
            .persistent()
            .set(&DataKey::Key(kid_hash.clone()), &modulus);
        kid_hashes.push_back(kid_hash);
    }
    e.storage().instance().set(&DataKey::KidHashes, &kid_hashes);
    Ok(())
}

/// The modulus for a key id. Using a key keeps it and the contract alive.
pub fn find(e: &Env, kid_hash: &[u8; 32]) -> Result<[u8; 256], VerifierError> {
    let key = DataKey::Key(BytesN::from_array(e, kid_hash));
    let storage = e.storage().persistent();
    let modulus: BytesN<256> = storage.get(&key).ok_or(UnknownKey)?;
    storage.extend_ttl(&key, LIFETIME - DAY_IN_LEDGERS, LIFETIME);
    e.storage()
        .instance()
        .extend_ttl(LIFETIME - DAY_IN_LEDGERS, LIFETIME);
    Ok(modulus.to_array())
}

pub fn all(e: &Env) -> Vec<IssuerKey> {
    let kid_hashes: Vec<BytesN<32>> = e.storage().instance().get(&DataKey::KidHashes).unwrap();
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
