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
pub use rotation::{KeySet, KeySetActivated, KeySetProposalCancelled, KeySetProposed};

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
    /// Starts with these signing keys, sorted by `kid_hash`. Only runs with the identity
    /// `rotation` can propose other keys, and those wait `activation_delay` seconds,
    /// which is between ten minutes and thirty days.
    pub fn __constructor(
        e: &Env,
        keys: Vec<IssuerKey>,
        rotation: Option<Bytes>,
        activation_delay: u64,
    ) {
        keys::validate(&keys)
            .and_then(|()| rotation::configure(e, rotation, activation_delay))
            .unwrap_or_else(|error| panic_with_error!(e, error));
        keys::activate(e, &keys);
    }

    /// The signing keys that tokens are checked against, and how they can change.
    pub fn key_set(e: &Env) -> KeySet {
        rotation::describe(e)
    }

    /// Proposes the keys that the issuer publishes now, with a token that the rotation workflow
    /// requested for them. Anyone can send it. Returns when the set can become active. Proposing
    /// the active set withdraws the waiting one and returns nothing.
    pub fn propose_key_set(
        e: &Env,
        keys: Vec<IssuerKey>,
        token: Bytes,
    ) -> Result<Option<u64>, VerifierError> {
        rotation::propose(e, keys, &token)
    }

    /// Activates the waiting set once its wait is over, and returns its number. Anyone can call it.
    pub fn activate_key_set(e: &Env) -> Result<u32, VerifierError> {
        rotation::activate(e)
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
    let run = token::check(e, token::RELEASE, &hash.to_array(), &identity, sig_data)?;
    Ok(TokenAccepted {
        repository_id: identity.repository_id,
        run_id: run.id,
        commit: BytesN::from_array(e, &run.commit),
        hash,
    })
}
