//! A policy that limits a rule of a Stellar smart account to a list of contract calls.
//!
//! The rule names the contract and the signers. This policy names the functions that may be
//! called, and can fix the value of an argument. An account leaves it to the policies of a rule to
//! check that its signers are present, so this policy does that too.
#![no_std]

#[cfg(test)]
mod test;

use release_types::AllowedCall;
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    xdr::ToXdr,
    Address, Env, Symbol, Val, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

use PolicyError::*;

const MAX_CALLS: u32 = 4;
const MAX_PINS: usize = 8;
const DAY_IN_LEDGERS: u32 = 17_280;
const LIFETIME: u32 = 30 * DAY_IN_LEDGERS;

/// Why the policy refused. A call is refused for the first check that fails, in this order.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum PolicyError {
    /// The policy is not installed for this rule.
    NotInstalled = 4101,
    /// The policy is already installed for this rule.
    AlreadyInstalled = 4102,
    /// The list has no functions or more than four, a function twice, or more than eight pins.
    InvalidParams = 4103,
    /// The rule has no signer, or is not for calls to one other contract.
    UnsupportedRule = 4104,
    /// A signer of the rule did not sign.
    SignersMissing = 4105,
    /// The rule does not allow this function or contract.
    CallNotAllowed = 4106,
    /// An argument is not the pinned one.
    ArgumentMismatch = 4107,
}

/// An account made a call that its rule allows.
#[contractevent]
pub struct ReleaseAuthorized {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub target: Address,
    pub context_rule_id: u32,
    pub function: Symbol,
    pub args: Vec<Val>,
}

#[contracttype]
pub enum DataKey {
    /// The calls that a rule of an account allows.
    Calls(Address, u32),
}

#[contract]
pub struct ReleasePolicy;

#[contractimpl]
impl ReleasePolicy {
    /// The calls that a rule of an account allows.
    pub fn allowed_calls(
        e: &Env,
        smart_account: Address,
        context_rule_id: u32,
    ) -> Vec<AllowedCall> {
        find(e, DataKey::Calls(smart_account, context_rule_id))
            .unwrap_or_else(|error| panic_with_error!(e, error))
    }
}

#[contractimpl]
impl Policy for ReleasePolicy {
    type AccountParams = Vec<AllowedCall>;

    /// Records a call that the rule allows, and fails for every other one.
    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        check(
            e,
            context,
            &authenticated_signers,
            &context_rule,
            smart_account,
        )
        .unwrap_or_else(|error| panic_with_error!(e, error))
        .publish(e);
    }

    /// Stores the calls that a rule allows.
    fn install(
        e: &Env,
        install_params: Vec<AllowedCall>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if !is_supported(&context_rule, &smart_account) {
            panic_with_error!(e, UnsupportedRule);
        }
        let key = DataKey::Calls(smart_account, context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, AlreadyInstalled);
        }
        if !are_valid(&install_params) {
            panic_with_error!(e, InvalidParams);
        }
        e.storage().persistent().set(&key, &install_params);
        keep_alive(e, &key);
    }

    /// Forgets the calls of a rule.
    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = DataKey::Calls(smart_account, context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, NotInstalled);
        }
        e.storage().persistent().remove(&key);
    }
}

fn check(
    e: &Env,
    context: Context,
    authenticated_signers: &Vec<Signer>,
    rule: &ContextRule,
    smart_account: Address,
) -> Result<ReleaseAuthorized, PolicyError> {
    let calls = find(e, DataKey::Calls(smart_account.clone(), rule.id))?;
    // Without this check, a rule could be used without any signature.
    if authenticated_signers.is_empty() || authenticated_signers.len() != rule.signers.len() {
        return Err(SignersMissing);
    }
    let Context::Contract(ContractContext {
        contract: target,
        fn_name: function,
        args,
    }) = context
    else {
        return Err(CallNotAllowed);
    };
    if rule.context_type != ContextRuleType::CallContract(target.clone()) {
        return Err(CallNotAllowed);
    }
    let call = calls
        .iter()
        .find(|call| call.function == function)
        .ok_or(CallNotAllowed)?;
    for (index, hash) in call.pinned.iter() {
        let arg = args.get(index).ok_or(ArgumentMismatch)?;
        if e.crypto().sha256(&arg.to_xdr(e)).to_bytes() != hash {
            return Err(ArgumentMismatch);
        }
    }
    Ok(ReleaseAuthorized {
        smart_account,
        target,
        context_rule_id: rule.id,
        function,
        args,
    })
}

fn is_supported(rule: &ContextRule, smart_account: &Address) -> bool {
    let ContextRuleType::CallContract(target) = &rule.context_type else {
        return false;
    };
    target != smart_account && !rule.signers.is_empty()
}

fn are_valid(calls: &Vec<AllowedCall>) -> bool {
    let is_unique = |function: Symbol| calls.iter().filter(|c| c.function == function).count() == 1;
    (1..=MAX_CALLS).contains(&calls.len())
        && calls.iter().all(|call| {
            // This reads every pin, so a malformed one fails now and not at the first release.
            call.pinned.iter().count() <= MAX_PINS && is_unique(call.function)
        })
}

/// Using a list keeps it and the contract alive.
fn find(e: &Env, key: DataKey) -> Result<Vec<AllowedCall>, PolicyError> {
    let calls = e.storage().persistent().get(&key).ok_or(NotInstalled)?;
    keep_alive(e, &key);
    Ok(calls)
}

fn keep_alive(e: &Env, key: &DataKey) {
    let threshold = LIFETIME - DAY_IN_LEDGERS;
    e.storage()
        .persistent()
        .extend_ttl(key, threshold, LIFETIME);
    // Not the code: its rent can exceed what a transaction may pay. Anyone can pay it separately.
    let this = e.current_contract_address();
    e.deployer()
        .extend_ttl_for_contract_instance(this, threshold, LIFETIME);
}
