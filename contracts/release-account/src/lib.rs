//! A Stellar smart account that lets GitHub workflows release contracts.
//!
//! Rule 0 belongs to the owner and covers every call. Each other rule lets one workflow identity
//! make a few calls to one contract. The rules, signers and policies are those of OpenZeppelin's
//! `stellar-accounts`. This contract sets them up, and keeps the owner from locking themselves out.
#![no_std]

#[cfg(test)]
mod test;

use release_types::AllowedCall;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    map, panic_with_error, vec, Address, Bytes, BytesN, Env, Map, String, Val, Vec,
};
use stellar_accounts::smart_account::{
    self, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer, SmartAccount,
    SmartAccountError, SMART_ACCOUNT_EXTEND_AMOUNT, SMART_ACCOUNT_TTL_THRESHOLD,
};

const OWNER_RULE: u32 = 0;
const MAX_RELEASE_RULES: u32 = 4;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AccountError {
    /// An account starts with one to four release rules.
    InvalidRules = 4201,
    /// A workflow cannot get power over the account itself, its owner, its verifier or its policy.
    InvalidTarget = 4202,
    /// The rule of the owner only changes through `set_owner`.
    OwnerRuleLocked = 4203,
    /// A workflow signs for one call at a time.
    SingleCallOnly = 4204,
    /// Without a policy, a rule would allow every function of its target.
    PolicyRequired = 4205,
}

/// Lets one workflow identity make a few calls to one contract.
#[contracttype]
#[derive(Clone)]
pub struct ReleaseRule {
    /// At most 20 bytes.
    pub name: String,
    pub target: Address,
    pub identity: Bytes,
    pub calls: Vec<AllowedCall>,
}

#[contract]
pub struct ReleaseAccount;

#[contractimpl]
impl ReleaseAccount {
    /// Creates rule 0 for the owner, and a rule with the next number for each release rule.
    pub fn __constructor(
        e: &Env,
        owner: Address,
        verifier: Address,
        policy: Address,
        rules: Vec<ReleaseRule>,
    ) {
        if rules.is_empty() || rules.len() > MAX_RELEASE_RULES {
            panic_with_error!(e, AccountError::InvalidRules);
        }
        smart_account::add_context_rule(
            e,
            &ContextRuleType::Default,
            &String::from_str(e, "owner"),
            None,
            &vec![e, Signer::Delegated(owner.clone())],
            &Map::new(e),
        );
        let protected = [
            e.current_contract_address(),
            owner,
            verifier.clone(),
            policy.clone(),
        ];
        for rule in rules.iter() {
            if protected.contains(&rule.target) {
                panic_with_error!(e, AccountError::InvalidTarget);
            }
            smart_account::add_context_rule(
                e,
                &ContextRuleType::CallContract(rule.target),
                &rule.name,
                None,
                &vec![e, Signer::External(verifier.clone(), rule.identity)],
                &map![e, (policy.clone(), rule.calls.to_val())],
            );
        }
    }

    /// Hands the account over. The account has to approve this twice: first through its old owner,
    /// then through the new one, so an owner that cannot sign for it cannot lock the account.
    pub fn set_owner(e: &Env, new_owner: Address) {
        e.current_contract_address().require_auth();
        let owner = smart_account::get_context_rule(e, OWNER_RULE).signer_ids;
        smart_account::add_signer(e, OWNER_RULE, &Signer::Delegated(new_owner));
        smart_account::remove_signer(e, OWNER_RULE, owner.get_unchecked(0));
        // Asking `new_owner` itself would prove less: a contract counts as signed for its own
        // calls. The simulation lists the second approval only for a new address object.
        e.current_contract_address().require_auth();
    }
}

#[contractimpl]
impl CustomAccountInterface for ReleaseAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        e: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        let mut rules = signatures.context_rule_ids.iter();
        // The policy would record every call in the authorization, even one that never runs.
        if auth_contexts.len() != 1 && rules.any(|rule| rule != OWNER_RULE) {
            panic_with_error!(&e, AccountError::SingleCallOnly);
        }
        // The library only keeps the rules alive. This leaves out the code: its rent can exceed
        // what a transaction may pay. Anyone can pay it separately.
        e.deployer().extend_ttl_for_contract_instance(
            e.current_contract_address(),
            SMART_ACCOUNT_TTL_THRESHOLD,
            SMART_ACCOUNT_EXTEND_AMOUNT,
        );
        smart_account::do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for ReleaseAccount {
    fn add_context_rule(
        e: &Env,
        context_type: ContextRuleType,
        name: String,
        valid_until: Option<u32>,
        signers: Vec<Signer>,
        policies: Map<Address, Val>,
    ) -> ContextRule {
        e.current_contract_address().require_auth();
        if policies.is_empty() {
            panic_with_error!(e, AccountError::PolicyRequired);
        }
        smart_account::add_context_rule(e, &context_type, &name, valid_until, &signers, &policies)
    }

    fn update_context_rule_valid_until(
        e: &Env,
        context_rule_id: u32,
        valid_until: Option<u32>,
    ) -> ContextRule {
        authorize_change(e, context_rule_id);
        smart_account::update_context_rule_valid_until(e, context_rule_id, valid_until)
    }

    fn remove_context_rule(e: &Env, context_rule_id: u32) {
        authorize_change(e, context_rule_id);
        smart_account::remove_context_rule(e, context_rule_id);
    }

    fn add_signer(e: &Env, context_rule_id: u32, signer: Signer) -> u32 {
        authorize_change(e, context_rule_id);
        smart_account::add_signer(e, context_rule_id, &signer)
    }

    fn remove_signer(e: &Env, context_rule_id: u32, signer_id: u32) {
        authorize_change(e, context_rule_id);
        smart_account::remove_signer(e, context_rule_id, signer_id);
    }

    fn add_policy(e: &Env, context_rule_id: u32, policy: Address, install_param: Val) -> u32 {
        authorize_change(e, context_rule_id);
        smart_account::add_policy(e, context_rule_id, &policy, install_param)
    }

    fn remove_policy(e: &Env, context_rule_id: u32, policy_id: u32) {
        e.current_contract_address().require_auth();
        let policies = smart_account::get_context_rule(e, context_rule_id).policy_ids;
        if policies.len() == 1 {
            panic_with_error!(e, AccountError::PolicyRequired);
        }
        smart_account::remove_policy(e, context_rule_id, policy_id);
    }
}

fn authorize_change(e: &Env, context_rule_id: u32) {
    e.current_contract_address().require_auth();
    if context_rule_id == OWNER_RULE {
        panic_with_error!(e, AccountError::OwnerRuleLocked);
    }
}
