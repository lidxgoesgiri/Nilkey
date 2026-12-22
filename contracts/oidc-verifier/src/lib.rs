//! Verifies GitHub Actions OIDC tokens as signatures for Stellar smart accounts.
//!
//! The "public key" of a signer is an [`identity`]: the repository, environment, workflow and ref
//! that a run must have. The "signature" is the token of one run, requested for one hash.
#![no_std]

mod base64url;
mod error;
mod identity;
mod keys;
mod rotation;
mod rsa;
#[cfg(test)]
mod test;
mod token;

use soroban_sdk::{
    contract, contractevent, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};
use stellar_accounts::verifiers::Verifier;

use error::VerifierError;
use identity::Identity;
pub use keys::IssuerKey;
pub use rotation::{
    KeySet, KeySetActivated, KeySetProposalCancelled, KeySetProposed, PendingKeySet,
};

/// A token was accepted. Anyone can call `verify`, so this event does not prove a release.
#[contractevent]
pub struct TokenAccepted {
    #[topic]
    pub repository_id: u64,
    pub run_id: u64,
    pub commit: BytesN<20>,
    pub hash: BytesN<32>,
}

#[contract]
pub struct OidcVerifier;

#[contractimpl]
impl OidcVerifier {
    /// Installs the signing keys of the issuer, sorted by `kid_hash`.
    pub fn __constructor(
        e: &Env,
        keys: Vec<IssuerKey>,
        _rotation: Option<Bytes>,
        _activation_delay: u64,
    ) {
        keys::install(e, &keys).unwrap_or_else(|error| panic_with_error!(e, error));
    }

    /// The signing keys that tokens are checked against.
    pub fn key_set(e: &Env) -> KeySet {
        KeySet {
            generation: 0,
            keys: keys::all(e),
            pending: None,
            rotation: None,
            activation_delay: 0,
        }
    }

    pub fn propose_key_set(
        _e: &Env,
        _keys: Vec<IssuerKey>,
        _token: Bytes,
    ) -> Result<Option<u64>, VerifierError> {
        Ok(None)
    }

    pub fn activate_key_set(_e: &Env) -> Result<u32, VerifierError> {
        Ok(0)
    }
}

#[contractimpl]
impl Verifier for OidcVerifier {
    type KeyData = Bytes;
    type SigData = Bytes;

    /// Returns true when `sig_data` is a token that a run with the identity `key_data` requested
    /// for `hash`. Fails with the error of the first rule that the token breaks.
    fn verify(e: &Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        check(e, hash, &key_data, &sig_data)
            .unwrap_or_else(|error| panic_with_error!(e, error))
            .publish(e);
        true
    }

    /// An identity has one encoding, so a valid one is returned unchanged.
    fn canonicalize_key(e: &Env, key_data: Bytes) -> Bytes {
        Identity::decode(&key_data).unwrap_or_else(|error| panic_with_error!(e, error));
        key_data
    }

    fn batch_canonicalize_key(e: &Env, key_data: Vec<Bytes>) -> Vec<Bytes> {
        Vec::from_iter(e, key_data.iter().map(|key| Self::canonicalize_key(e, key)))
    }
}

fn check(
    e: &Env,
    hash: Bytes,
    key_data: &Bytes,
    sig_data: &Bytes,
) -> Result<TokenAccepted, VerifierError> {
    let hash: BytesN<32> = hash.try_into().map_err(|_| VerifierError::InvalidHash)?;
    let identity = Identity::decode(key_data)?;
    let run = token::check(e, &hash.to_array(), &identity, sig_data)?;
    Ok(TokenAccepted {
        repository_id: identity.repository_id,
        run_id: run.id,
        commit: BytesN::from_array(e, &run.commit),
        hash,
    })
}
