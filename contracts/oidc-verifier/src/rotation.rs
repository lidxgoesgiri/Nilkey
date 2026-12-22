use soroban_sdk::{contractevent, contracttype, Bytes, Vec};

use crate::keys::IssuerKey;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeySet {
    pub generation: u32,
    pub keys: Vec<IssuerKey>,
    pub pending: Option<PendingKeySet>,
    pub rotation: Option<Bytes>,
    pub activation_delay: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingKeySet {
    pub keys: Vec<IssuerKey>,
    pub activates_at: u64,
}

#[contractevent]
pub struct KeySetProposed {
    pub generation: u32,
    pub activates_at: u64,
}

#[contractevent]
pub struct KeySetProposalCancelled {
    pub generation: u32,
}

#[contractevent]
pub struct KeySetActivated {
    pub generation: u32,
    pub key_count: u32,
}
