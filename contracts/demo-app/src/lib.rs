//! A contract that tells which workflow run built it, and that its admin can upgrade.
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, BytesN, Env,
    String,
};
use stellar_contract_utils::upgradeable::{self, Upgradeable};

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AppError {
    /// Only the admin can upgrade the contract.
    NotAdmin = 4301,
}

/// Where this version of the contract was built.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub run_id: String,
    pub commit: String,
}

#[contracttype]
enum DataKey {
    Admin,
    Pings,
}

#[contract]
pub struct DemoApp;

#[contractimpl]
impl DemoApp {
    pub fn __constructor(e: &Env, admin: Address) {
        e.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// The workflow run and the commit, or `local` for a build outside a workflow.
    pub fn release(e: &Env) -> Release {
        let run_id = option_env!("NILKEY_RUN_ID").unwrap_or("local");
        let commit = option_env!("NILKEY_COMMIT").unwrap_or("local");
        Release {
            run_id: String::from_str(e, run_id),
            commit: String::from_str(e, commit),
        }
    }

    /// Adds one to a counter that survives upgrades.
    pub fn ping(e: &Env) -> u32 {
        let pings = Self::pings(e) + 1;
        e.storage().instance().set(&DataKey::Pings, &pings);
        pings
    }

    pub fn pings(e: &Env) -> u32 {
        e.storage().instance().get(&DataKey::Pings).unwrap_or(0)
    }

    pub fn admin(e: &Env) -> Address {
        e.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn set_admin(e: &Env, new_admin: Address) {
        Self::admin(e).require_auth();
        e.storage().instance().set(&DataKey::Admin, &new_admin);
    }
}

#[contractimpl]
impl Upgradeable for DemoApp {
    fn upgrade(e: &Env, new_wasm_hash: BytesN<32>, operator: Address) {
        operator.require_auth();
        if operator != Self::admin(e) {
            panic_with_error!(e, AppError::NotAdmin);
        }
        upgradeable::upgrade(e, &new_wasm_hash);
    }
}
