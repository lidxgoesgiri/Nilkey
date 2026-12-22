#![no_std]
//! Types that more than one contract uses.

use soroban_sdk::{contracttype, BytesN, Map, Symbol};

/// A function that a release may call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowedCall {
    pub function: Symbol,
    /// Arguments with a fixed value: their position and the SHA-256 hash of their XDR.
    pub pinned: Map<u32, BytesN<32>>,
}
