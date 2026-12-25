//! These tests run the compiled contracts, which are the ones that get deployed.

extern crate std;

use std::{
    fmt::Debug,
    format, fs,
    panic::{catch_unwind, AssertUnwindSafe},
    slice,
    string::String,
    vec,
    vec::Vec,
};

use demo_app::DemoAppClient;
use oidc_verifier::IssuerKey;
use release_types::AllowedCall;
use serde::Deserialize;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    map,
    testutils::{Address as _, Deployer as _, EnvTestConfig, Ledger as _},
    xdr::{
        self, ContractEventBody, HashIdPreimage, HashIdPreimageSorobanAuthorization,
        InvokeContractArgs, Limits, ReadXdr, ScError, ScErrorCode, ScVal,
        SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction,
        SorobanAuthorizedInvocation, SorobanCredentials, ToXdr, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Executable, IntoVal, Symbol, TryFromVal, Val,
};
use stellar_accounts::smart_account::{
    AuthDigestPreimage, AuthPayload, ContextRuleType, Signer, SmartAccountError,
};

use crate::{ReleaseAccountClient, ReleaseRule, OWNER_RULE};

const RELEASE_RULE: u32 = 1;
const EXPIRATION_LEDGER: u32 = 60;

#[derive(Deserialize)]
struct Vectors {
    issuer_keys: Vec<Key>,
    release: Release,
}

#[derive(Deserialize)]
struct Key {
    kid_hash: String,
    modulus: String,
}

/// An upgrade of `target` to `wasm` by `account`. The SDK signed it, so the tests that use it also
/// check that the SDK and the contracts agree on every byte.
#[derive(Deserialize)]
struct Release {
    network_passphrase: String,
    ledger_time: u64,
    account: String,
    target: String,
    verifier: String,
    identity: String,
    wasm: String,
    authorizations: Vec<Authorization>,
    approved: Approved,
}

#[derive(Deserialize)]
struct Authorization {
    token: Vec<String>,
    signed: String,
}

/// The first authorization once more, for a rule that a person has to sign too.
#[derive(Deserialize)]
struct Approved {
    approver: String,
    approval: String,
    signed: String,
}

fn unhex(text: &str) -> Vec<u8> {
    hex::decode(text).unwrap()
}

fn decoded(authorization: &str) -> SorobanAuthorizationEntry {
    SorobanAuthorizationEntry::from_xdr(unhex(authorization), Limits::none()).unwrap()
}

fn compiled(contract: &str) -> Vec<u8> {
    let target = concat!(env!("CARGO_MANIFEST_DIR"), "/../target");
    let path = format!("{target}/wasm32v1-none/release/{contract}.wasm");
    fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}. Run `stellar contract build` first"))
}

/// An owner that approves everything it is asked to.
#[contract]
struct Owner;

#[contractimpl]
impl CustomAccountInterface for Owner {
    type Error = SmartAccountError;
    type Signature = Val;

    fn __check_auth(
        _e: Env,
        _signature_payload: Hash<32>,
        _signature: Val,
        _auth_contexts: soroban_sdk::Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        Ok(())
    }
}

/// A contract that can call others, but that cannot sign for a call of someone else.
#[contract]
struct Timelock;

#[contractimpl]
impl Timelock {
    pub fn take_over(e: Env, account: Address) {
        ReleaseAccountClient::new(&e, &account).set_owner(&e.current_contract_address());
    }
}

/// A demo app whose admin is a release account. One workflow may upgrade it.
struct World {
    env: Env,
    release: Release,
    owner: Address,
    verifier: Address,
    policy: Address,
    account: Address,
    app: Address,
    new_wasm: BytesN<32>,
}

impl World {
    fn new() -> Self {
        let world = Self::without_account();
        world.deploy_account(&[world.rule(&world.app)]);
        world.deploy_app();
        world
    }

    fn without_account() -> Self {
        let Vectors {
            issuer_keys,
            release,
        } = serde_json::from_str(include_str!("../../../testdata/vectors.json")).unwrap();
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        let passphrase = Bytes::from_slice(&env, release.network_passphrase.as_bytes());
        let network_id = env.crypto().sha256(&passphrase).to_array();
        env.ledger().set_network_id(network_id);
        env.ledger().set_timestamp(release.ledger_time);

        let bytes = |text: &str| Bytes::from_slice(&env, &unhex(text));
        let keys = issuer_keys.iter().map(|key| IssuerKey {
            kid_hash: bytes(&key.kid_hash).try_into().unwrap(),
            modulus: bytes(&key.modulus).try_into().unwrap(),
        });
        let keys = soroban_sdk::Vec::from_iter(&env, keys);
        let verifier = Address::from_str(&env, &release.verifier);
        let args = (keys, None::<Bytes>, 0_u64);
        env.register_at(&verifier, compiled("oidc_verifier").as_slice(), args);
        let new_wasm = unhex(&release.wasm);
        Self {
            owner: env.register(Owner, ()),
            policy: env.register(compiled("release_policy").as_slice(), ()),
            account: Address::from_str(&env, &release.account),
            app: Address::from_str(&env, &release.target),
            new_wasm: env.deployer().upload_contract_wasm(new_wasm.as_slice()),
            verifier,
            release,
            env,
        }
    }

    fn deploy_account(&self, rules: &[ReleaseRule]) {
        let rules = soroban_sdk::Vec::from_slice(&self.env, rules);
        let args = (&self.owner, &self.verifier, &self.policy, rules);
        let wasm = compiled("release_account");
        self.env.register_at(&self.account, wasm.as_slice(), args);
    }

    fn deploy_app(&self) {
        let wasm = compiled("demo_app");
        self.env
            .register_at(&self.app, wasm.as_slice(), (&self.account,));
    }

    fn new_policy(&self) -> Address {
        let wasm = compiled("release_policy");
        self.env.register(wasm.as_slice(), ())
    }

    /// Lets the workflow of the vectors call `upgrade` on a contract.
    fn rule(&self, target: &Address) -> ReleaseRule {
        ReleaseRule {
            name: soroban_sdk::String::from_str(&self.env, "release"),
            target: target.clone(),
            identity: self.identity(),
            calls: self.calls(),
        }
    }

    /// `upgrade(new_wasm_hash, operator)`, where the operator is the account.
    fn calls(&self) -> soroban_sdk::Vec<AllowedCall> {
        let env = &self.env;
        let operator = env.crypto().sha256(&self.account.clone().to_xdr(env));
        let upgrade = AllowedCall {
            function: Symbol::new(env, "upgrade"),
            pinned: map![env, (1, operator.to_bytes())],
        };
        soroban_sdk::vec![env, upgrade]
    }

    fn identity(&self) -> Bytes {
        Bytes::from_slice(&self.env, &unhex(&self.release.identity))
    }

    fn account(&self) -> ReleaseAccountClient<'_> {
        ReleaseAccountClient::new(&self.env, &self.account)
    }

    fn app(&self) -> DemoAppClient<'_> {
        DemoAppClient::new(&self.env, &self.app)
    }

    /// Whether the upgrade of the vectors runs with these authorizations.
    fn upgrades_with(&self, authorizations: &[SorobanAuthorizationEntry]) -> bool {
        self.env.set_auths(authorizations);
        let result = self.app().try_upgrade(&self.new_wasm, &self.account);
        result.is_ok()
    }

    /// The authorization that the SDK signed.
    fn signed(&self, index: usize) -> SorobanAuthorizationEntry {
        decoded(&self.release.authorizations[index].signed)
    }

    fn upgrade(&self) -> SorobanAuthorizedInvocation {
        self.invocation(&self.app, "upgrade", (&self.new_wasm, &self.account))
    }

    fn invocation(
        &self,
        contract: &Address,
        function: &str,
        args: impl IntoVal<Env, soroban_sdk::Vec<Val>>,
    ) -> SorobanAuthorizedInvocation {
        SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: contract.into(),
                function_name: function.try_into().unwrap(),
                args: args.into_val(&self.env).into(),
            }),
            sub_invocations: VecM::default(),
        }
    }

    /// An authorization of the release account.
    fn authorization(
        &self,
        signers: &[(Signer, Bytes)],
        context_rule_ids: &[u32],
        root_invocation: SorobanAuthorizedInvocation,
    ) -> SorobanAuthorizationEntry {
        let signature = self.signature(signers, context_rule_ids);
        entry(&self.account, 1, signature, root_invocation)
    }

    /// The approval of a person: the account names them, and they answer the account.
    fn approval(
        &self,
        person: &Address,
        rule: u32,
        nonce: i64,
        call: &SorobanAuthorizedInvocation,
    ) -> [SorobanAuthorizationEntry; 2] {
        let env = &self.env;
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: xdr::Hash(env.ledger().get().network_id),
            nonce,
            signature_expiration_ledger: EXPIRATION_LEDGER,
            invocation: call.clone(),
        });
        let preimage = Bytes::from_slice(env, &preimage.to_xdr(Limits::none()).unwrap());
        let question = AuthDigestPreimage {
            account: self.account.clone(),
            signature_payload: env.crypto().sha256(&preimage).to_bytes(),
            context_rule_ids: soroban_sdk::vec![env, rule],
        };
        let answer = self.invocation(&self.account, "__check_auth", (question,));
        let signer = (Signer::Delegated(person.clone()), Bytes::new(env));
        let signature = self.signature(&[signer], &[rule]);
        [
            entry(&self.account, nonce, signature, call.clone()),
            entry(person, nonce, ScVal::Void, answer),
        ]
    }

    /// What the release account reads as its signature.
    fn signature(&self, signers: &[(Signer, Bytes)], context_rule_ids: &[u32]) -> ScVal {
        let mut payload = AuthPayload {
            signers: map![&self.env],
            context_rule_ids: soroban_sdk::Vec::from_slice(&self.env, context_rule_ids),
        };
        for (signer, signature) in signers {
            payload.signers.set(signer.clone(), signature.clone());
        }
        let payload: Val = payload.into_val(&self.env);
        ScVal::try_from_val(&self.env, &payload).unwrap()
    }

    /// The errors behind the last call. Its caller only learns that an authorization failed.
    fn errors(&self) -> Vec<ScError> {
        let mut errors = vec![];
        for event in self.env.host().get_diagnostic_events().unwrap().0 {
            let ContractEventBody::V0(body) = event.event.body;
            errors.extend(body.topics.iter().filter_map(|topic| match topic {
                ScVal::Error(error) => Some(error.clone()),
                _ => None,
            }));
        }
        errors
    }

    /// The error code of the contract that refused the last call.
    fn refusal(&self) -> Vec<u32> {
        let codes = self.errors().into_iter().filter_map(|error| match error {
            ScError::Contract(code) => Some(code),
            _ => None,
        });
        let mut codes = Vec::from_iter(codes);
        codes.dedup();
        codes
    }
}

fn entry(
    address: &Address,
    nonce: i64,
    signature: ScVal,
    root_invocation: SorobanAuthorizedInvocation,
) -> SorobanAuthorizationEntry {
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: address.into(),
            nonce,
            signature_expiration_ledger: EXPIRATION_LEDGER,
            signature,
        }),
        root_invocation,
    }
}

/// The error of a call that the called contract refused itself.
fn code<T, E: Debug>(result: Result<T, Result<soroban_sdk::Error, E>>) -> u32 {
    let Err(error) = result else {
        panic!("not refused")
    };
    error.unwrap().get_code()
}

// ---- Releases ----

#[test]
fn upgrades_a_contract_with_the_token_of_a_run() {
    for index in 0..2 {
        let world = World::new();
        let upgraded = world.upgrades_with(&[world.signed(index)]);
        assert!(upgraded, "{:?}", world.errors());
        let instructions = world.env.cost_estimate().resources().instructions;
        std::println!("a release takes {instructions} instructions");
        assert!(instructions < 120_000_000, "{instructions} instructions");

        let installed = Executable::Wasm(world.new_wasm.clone());
        assert_eq!(world.app.executable(), Some(installed));
    }
}

/// The rent of code can exceed what a transaction may pay. A release must work even then.
#[test]
fn a_release_keeps_the_contracts_alive_but_pays_no_rent_for_code() {
    let world = World::new();
    assert!(world.upgrades_with(&[world.signed(1)]));

    let deployer = world.env.deployer();
    let contracts = [&world.verifier, &world.policy, &world.account];
    let instances = contracts.map(|contract| deployer.get_contract_instance_ttl(contract));
    assert_eq!(instances, [30 * 17_280; 3]);
    let code = contracts.map(|contract| deployer.get_contract_code_ttl(contract));
    let since_upload = world.env.ledger().get().min_persistent_entry_ttl - 1;
    assert_eq!(code, [since_upload; 3]);
}

#[test]
fn accepts_a_token_once() {
    let world = World::new();
    assert!(world.upgrades_with(&[world.signed(1)]));
    world.deploy_app();
    assert!(!world.upgrades_with(&[world.signed(1)]));
    let used = ScError::Auth(ScErrorCode::ExistingValue);
    assert!(world.errors().contains(&used), "{:?}", world.errors());
}

#[test]
fn accepts_a_token_only_for_its_call_and_rule() {
    let world = World::new();
    let token = world.release.authorizations[0].token.join(".");
    let token = Bytes::from_slice(&world.env, token.as_bytes());
    let signer = |verifier: &Address, identity: Bytes| {
        let signer = Signer::External(verifier.clone(), identity);
        [(signer, token.clone())]
    };
    let refusal = |signers: &[(Signer, Bytes)], rules: &[u32]| {
        let authorization = world.authorization(signers, rules, world.upgrade());
        assert!(!world.upgrades_with(&[authorization]));
        world.refusal()
    };

    // The token was issued for the same upgrade, but for an authorization with another nonce.
    let workflow = signer(&world.verifier, world.identity());
    assert_eq!(refusal(&workflow, &[RELEASE_RULE]), [4009]);
    assert_eq!(refusal(&[], &[RELEASE_RULE]), [4105]);

    let (rule_of_the_owner, no_such_rule) = (0, 2);
    assert_eq!(refusal(&workflow, &[rule_of_the_owner]), [3002]);
    assert_eq!(refusal(&workflow, &[no_such_rule]), [3000]);
    assert_eq!(refusal(&workflow, &[]), [3014]);

    let mut identity = world.identity();
    identity.set(10, identity.get(10).unwrap() ^ 1);
    let other_workflow = signer(&world.verifier, identity);
    assert_eq!(refusal(&other_workflow, &[RELEASE_RULE]), [3016]);
    let other_verifier = signer(&Address::generate(&world.env), world.identity());
    assert_eq!(refusal(&other_verifier, &[RELEASE_RULE]), [3016]);
}

#[test]
fn releases_only_with_the_workflow_and_the_person_that_a_rule_names() {
    let world = World::new();
    let env = &world.env;
    let approved = &world.release.approved;
    let person = Address::from_str(env, &approved.approver);
    env.register_at(&person, Owner, ());
    env.mock_all_auths();
    let signer = Signer::Delegated(person.clone());
    world.account().add_signer(&RELEASE_RULE, &signer);

    let of_the_person = world.approval(&person, RELEASE_RULE, 1, &world.upgrade());
    let of_the_workflow = [world.signed(0)];
    for alone in [&of_the_person[..], &of_the_workflow[..]] {
        assert!(!world.upgrades_with(alone));
        assert_eq!(world.refusal(), [4105]);
    }

    // A run can claim that the person approved, but the account asks them.
    let signed = decoded(&approved.signed);
    assert!(!world.upgrades_with(slice::from_ref(&signed)));
    let missing = ScError::Auth(ScErrorCode::InvalidAction);
    assert!(world.errors().contains(&missing), "{:?}", world.errors());

    let upgraded = world.upgrades_with(&[signed, decoded(&approved.approval)]);
    assert!(upgraded, "{:?}", world.errors());
    let installed = Executable::Wasm(world.new_wasm.clone());
    assert_eq!(world.app.executable(), Some(installed));
}

#[test]
fn lets_a_workflow_sign_for_one_call_at_a_time() {
    let world = World::new();
    let mut upgrades = world.upgrade();
    upgrades.sub_invocations = vec![world.upgrade()].try_into().unwrap();

    let rules = [RELEASE_RULE; 2];
    assert!(!world.upgrades_with(&[world.authorization(&[], &rules, upgrades)]));
    assert_eq!(world.refusal(), [4204]);
}

#[test]
fn gives_a_workflow_no_power_over_the_account() {
    let world = World::new();
    let thief = Address::generate(&world.env);
    let set_owner = world.invocation(&world.account, "set_owner", (&thief,));
    let authorization = world.authorization(&[], &[RELEASE_RULE], set_owner);

    world.env.set_auths(&[authorization]);
    assert!(world.account().try_set_owner(&thief).is_err());
    assert_eq!(world.refusal(), [3002]);
}

// ---- The owner ----

#[test]
fn starts_with_an_owner_and_its_release_rules() {
    let world = World::new();
    let env = &world.env;
    let account = world.account();
    assert_eq!(account.get_context_rules_count(), 2);

    let owner = account.get_context_rule(&0);
    assert_eq!(owner.context_type, ContextRuleType::Default);
    let signer = Signer::Delegated(world.owner.clone());
    assert_eq!(owner.signers, soroban_sdk::vec![env, signer]);
    assert!(owner.policies.is_empty());
    assert_eq!(owner.valid_until, None);

    let release = account.get_context_rule(&RELEASE_RULE);
    let target = ContextRuleType::CallContract(world.app.clone());
    assert_eq!(release.context_type, target);
    let signer = Signer::External(world.verifier.clone(), world.identity());
    assert_eq!(release.signers, soroban_sdk::vec![env, signer]);
    let policies = soroban_sdk::vec![env, world.policy.clone()];
    assert_eq!(release.policies, policies);
    assert_eq!(release.valid_until, None);
}

/// Changes something in the account, and tells whether that worked.
type Change = fn(&World) -> bool;

#[test]
fn changes_only_with_an_approval() {
    let changes: [(&str, Change); 9] = [
        ("set_owner", |world| {
            let new_owner = Address::generate(&world.env);
            world.account().try_set_owner(&new_owner).is_ok()
        }),
        ("add_context_rule", |world| {
            let env = &world.env;
            let target = ContextRuleType::CallContract(world.app.clone());
            let name = soroban_sdk::String::from_str(env, "second");
            let signer = Signer::External(world.verifier.clone(), world.identity());
            let policies = map![env, (world.policy.clone(), world.calls().to_val())];
            let signers = soroban_sdk::vec![env, signer];
            let account = world.account();
            let added = account.try_add_context_rule(&target, &name, &None, &signers, &policies);
            added.is_ok()
        }),
        ("update_context_rule_name", |world| {
            let name = soroban_sdk::String::from_str(&world.env, "other");
            let account = world.account();
            let updated = account.try_update_context_rule_name(&RELEASE_RULE, &name);
            updated.is_ok()
        }),
        ("update_context_rule_valid_until", |world| {
            let expiry = Some(EXPIRATION_LEDGER);
            let account = world.account();
            let updated = account.try_update_context_rule_valid_until(&RELEASE_RULE, &expiry);
            updated.is_ok()
        }),
        ("remove_context_rule", |world| {
            let removed = world.account().try_remove_context_rule(&RELEASE_RULE);
            removed.is_ok()
        }),
        ("add_signer", |world| {
            let signer = Signer::Delegated(Address::generate(&world.env));
            world
                .account()
                .try_add_signer(&RELEASE_RULE, &signer)
                .is_ok()
        }),
        ("remove_signer", |world| {
            let account = world.account();
            let signers = account.get_context_rule(&RELEASE_RULE).signer_ids;
            let removed = account.try_remove_signer(&RELEASE_RULE, &signers.get_unchecked(0));
            removed.is_ok()
        }),
        ("add_policy", |world| {
            let calls = world.calls().to_val();
            let account = world.account();
            let added = account.try_add_policy(&RELEASE_RULE, &world.new_policy(), &calls);
            added.is_ok()
        }),
        ("remove_policy", |world| {
            let account = world.account();
            let policy = account.get_policy_id(&world.policy);
            account.try_remove_policy(&RELEASE_RULE, &policy).is_ok()
        }),
    ];
    for (function, change) in changes {
        let world = World::new();
        world.env.mock_all_auths();
        // The last policy of a rule cannot be removed.
        let calls = world.calls().to_val();
        let second = world.new_policy();
        world.account().add_policy(&RELEASE_RULE, &second, &calls);

        world.env.set_auths(&[]);
        assert!(!change(&world), "{function} works without an approval");
        let missing = ScError::Auth(ScErrorCode::InvalidAction);
        assert!(
            world.errors().contains(&missing),
            "{function}: {:?}",
            world.errors()
        );

        world.env.mock_all_auths();
        assert!(change(&world), "{function}: {:?}", world.errors());
    }
}

#[test]
fn stops_releases_when_the_owner_removes_the_rule() {
    let world = World::new();
    world.env.mock_all_auths();
    world.account().remove_context_rule(&RELEASE_RULE);

    assert!(!world.upgrades_with(&[world.signed(1)]));
    assert_eq!(world.refusal(), [3000]);
}

#[test]
fn keeps_the_rule_of_the_owner_unchanged() {
    let world = World::new();
    world.env.mock_all_auths();
    let account = world.account();
    let signer = Signer::Delegated(Address::generate(&world.env));
    let calls = world.calls().to_val();

    assert_eq!(code(account.try_remove_context_rule(&0)), 4203);
    let expiry = account.try_update_context_rule_valid_until(&0, &Some(100));
    assert_eq!(code(expiry), 4203);
    assert_eq!(code(account.try_add_signer(&0, &signer)), 4203);
    assert_eq!(code(account.try_remove_signer(&0, &0)), 4203);
    let policy = account.try_add_policy(&0, &world.policy, &calls);
    assert_eq!(code(policy), 4203);
}

#[test]
fn keeps_a_policy_on_every_release_rule() {
    let world = World::new();
    world.env.mock_all_auths();
    let account = world.account();
    let old = account.get_policy_id(&world.policy);
    let refused = account.try_remove_policy(&RELEASE_RULE, &old);
    assert_eq!(code(refused), 4205);

    let replacement = world.new_policy();
    account.add_policy(&RELEASE_RULE, &replacement, &world.calls().to_val());
    account.remove_policy(&RELEASE_RULE, &old);
    let policies = account.get_context_rule(&RELEASE_RULE).policies;
    assert_eq!(policies, soroban_sdk::vec![&world.env, replacement]);
}

#[test]
fn adds_only_rules_that_have_a_policy() {
    let world = World::new();
    let env = &world.env;
    env.mock_all_auths();
    let name = soroban_sdk::String::from_str(env, "second");
    let workflow = Signer::External(world.verifier.clone(), world.identity());
    let signers = soroban_sdk::vec![env, workflow];
    let add = |target, policies| {
        let account = world.account();
        account.try_add_context_rule(&target, &name, &None, &signers, &policies)
    };

    let app = ContextRuleType::CallContract(world.app.clone());
    let every_contract = ContextRuleType::Default;
    for target in [app.clone(), every_contract] {
        assert_eq!(code(add(target, map![env])), 4205);
    }
    let calls = world.calls().to_val();
    let added = add(app, map![env, (world.policy.clone(), calls)]);
    assert_eq!(added.unwrap().unwrap().id, 2);
}

#[test]
fn changes_the_owner_when_the_old_and_the_new_one_sign() {
    let world = World::new();
    let env = &world.env;
    let new_owner = env.register(Owner, ());
    let set_owner = world.invocation(&world.account, "set_owner", (&new_owner,));
    let [old_rule, old_owner] = world.approval(&world.owner, OWNER_RULE, 1, &set_owner);
    let [new_rule, answer] = world.approval(&new_owner, OWNER_RULE, 2, &set_owner);
    let approvals = [old_rule, old_owner, new_rule, answer];

    for missing in 0..approvals.len() {
        let mut others = approvals.to_vec();
        others.remove(missing);
        env.set_auths(&others);
        let result = world.account().try_set_owner(&new_owner);
        assert!(result.is_err(), "without approval {missing}");
    }

    env.set_auths(&approvals);
    world.account().set_owner(&new_owner);
    let signers = world.account().get_context_rule(&0).signers;
    let new_signer = Signer::Delegated(new_owner);
    assert_eq!(signers, soroban_sdk::vec![env, new_signer]);
}

/// A contract counts as signed for its own calls. That says nothing about the calls of others,
/// and those are what an owner has to sign.
#[test]
fn refuses_an_owner_that_can_only_make_calls() {
    let world = World::new();
    let timelock = world.env.register(Timelock, ());
    let set_owner = world.invocation(&world.account, "set_owner", (&timelock,));
    let old = world.approval(&world.owner, OWNER_RULE, 1, &set_owner);
    let new = world.approval(&timelock, OWNER_RULE, 2, &set_owner);

    world.env.set_auths(&[old, new].concat());
    let timelock = TimelockClient::new(&world.env, &timelock);
    assert!(timelock.try_take_over(&world.account).is_err());
}

// ---- Deployment ----

#[test]
fn deploys_only_with_valid_rules() {
    let refusal = |rules: fn(&World) -> Vec<ReleaseRule>| {
        let world = World::without_account();
        let rules = rules(&world);
        let deployment = catch_unwind(AssertUnwindSafe(|| world.deploy_account(&rules)));
        assert!(deployment.is_err());
        world.refusal()
    };
    assert_eq!(refusal(|_| vec![]), [4201]);
    assert_eq!(refusal(|w| vec![w.rule(&w.app); 5]), [4201]);

    assert_eq!(refusal(|w| vec![w.rule(&w.account)]), [4202]);
    assert_eq!(refusal(|w| vec![w.rule(&w.owner)]), [4202]);
    assert_eq!(refusal(|w| vec![w.rule(&w.verifier)]), [4202]);
    let last_is_the_policy = |w: &World| vec![w.rule(&w.app), w.rule(&w.policy)];
    assert_eq!(refusal(last_is_the_policy), [4202]);
}

#[test]
fn stays_under_half_of_the_size_limit() {
    for contract in [
        "demo_app",
        "oidc_verifier",
        "release_account",
        "release_policy",
    ] {
        let size = compiled(contract).len();
        std::println!("{contract}: {size} bytes");
        assert!(size <= 64 * 1024, "{contract}: {size} bytes");
    }
}
