extern crate std;

use release_types::AllowedCall;
use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Events as _, Ledger as _,
    },
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Error, Event as _, IntoVal, Map, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use crate::{DataKey, PolicyError, ReleaseAuthorized, ReleasePolicy, ReleasePolicyClient};

/// A policy that lets one account call `upgrade` on one contract, with that account as operator.
struct Setup<'a> {
    env: Env,
    policy: ReleasePolicyClient<'a>,
    account: Address,
    target: Address,
    signer: Signer,
}

impl Setup<'_> {
    fn new() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        let policy = ReleasePolicyClient::new(&env, &env.register(ReleasePolicy, ()));
        Self {
            account: Address::generate(&env),
            target: Address::generate(&env),
            signer: Signer::External(Address::generate(&env), Bytes::from_array(&env, &[7; 135])),
            policy,
            env,
        }
    }

    fn installed() -> Self {
        let setup = Self::new();
        assert_eq!(setup.install(&setup.calls(), &setup.rule()), Ok(()));
        setup
    }

    fn rule(&self) -> ContextRule {
        let env = &self.env;
        ContextRule {
            id: 1,
            context_type: ContextRuleType::CallContract(self.target.clone()),
            name: String::from_str(env, "release"),
            signers: vec![env, self.signer.clone()],
            signer_ids: vec![env, 1],
            policies: vec![env, self.policy.address.clone()],
            policy_ids: vec![env, 0],
            valid_until: None,
        }
    }

    fn call(&self, function: &str, pins: &[(u32, Val)]) -> AllowedCall {
        let env = &self.env;
        let mut pinned = Map::new(env);
        for (index, value) in pins {
            let hash = env.crypto().sha256(&(*value).to_xdr(env));
            pinned.set(*index, hash.to_bytes());
        }
        AllowedCall {
            function: Symbol::new(env, function),
            pinned,
        }
    }

    /// `upgrade(new_wasm_hash, operator)`, where only the hash is free.
    fn calls(&self) -> Vec<AllowedCall> {
        let operator = self.account.to_val();
        vec![&self.env, self.call("upgrade", &[(1, operator)])]
    }

    fn context(&self, function: &str, args: Vec<Val>) -> Context {
        Context::Contract(ContractContext {
            contract: self.target.clone(),
            fn_name: Symbol::new(&self.env, function),
            args,
        })
    }

    fn upgrade_args(&self) -> Vec<Val> {
        let hash = BytesN::from_array(&self.env, &[9; 32]);
        (hash, self.account.clone()).into_val(&self.env)
    }

    fn install(&self, calls: &Vec<AllowedCall>, rule: &ContextRule) -> Result<(), Error> {
        code(self.policy.try_install(calls, rule, &self.account))
    }

    fn enforce(&self, context: &Context) -> Result<(), Error> {
        let rule = self.rule();
        code(
            self.policy
                .try_enforce(context, &rule.signers, &rule, &self.account),
        )
    }

    fn uninstall(&self) -> Result<(), Error> {
        code(self.policy.try_uninstall(&self.rule(), &self.account))
    }
}

fn code<T, E: std::fmt::Debug>(
    result: Result<Result<(), T>, Result<Error, E>>,
) -> Result<(), Error> {
    result.map(|_| ()).map_err(|error| error.unwrap())
}

fn refused(error: PolicyError) -> Result<(), Error> {
    Err(error.into())
}

#[test]
fn records_every_release_it_allows() {
    let setup = Setup::installed();
    let args = setup.upgrade_args();

    assert_eq!(
        setup.enforce(&setup.context("upgrade", args.clone())),
        Ok(())
    );
    let authorized = ReleaseAuthorized {
        smart_account: setup.account.clone(),
        target: setup.target.clone(),
        context_rule_id: 1,
        function: Symbol::new(&setup.env, "upgrade"),
        args,
    };
    let recorded = authorized.to_xdr(&setup.env, &setup.policy.address);
    assert_eq!(setup.env.events().all(), [recorded]);
}

/// The account leaves this check to the policy. Without it, anyone could release without a token.
#[test]
fn needs_every_signer_of_the_rule() {
    let setup = Setup::installed();
    let env = &setup.env;
    let context = setup.context("upgrade", setup.upgrade_args());
    let other = Signer::Delegated(Address::generate(env));
    let both = vec![env, setup.signer.clone(), other.clone()];
    let enforce = |present: &Vec<Signer>, required: &Vec<Signer>| {
        let rule = ContextRule {
            signers: required.clone(),
            ..setup.rule()
        };
        code(
            setup
                .policy
                .try_enforce(&context, present, &rule, &setup.account),
        )
    };

    assert_eq!(enforce(&both, &both), Ok(()));
    let missing = refused(PolicyError::SignersMissing);
    assert_eq!(enforce(&vec![env], &setup.rule().signers), missing);
    assert_eq!(enforce(&vec![env, other], &both), missing);
    assert_eq!(enforce(&vec![env], &vec![env]), missing);
}

#[test]
fn allows_only_the_listed_functions_of_the_target() {
    let setup = Setup::installed();
    let args = setup.upgrade_args();
    let elsewhere = Context::Contract(ContractContext {
        contract: Address::generate(&setup.env),
        fn_name: Symbol::new(&setup.env, "upgrade"),
        args: args.clone(),
    });
    let deployment = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::from_array(&setup.env, &[9; 32])),
        salt: BytesN::from_array(&setup.env, &[0; 32]),
    });

    for context in [setup.context("set_admin", args), elsewhere, deployment] {
        let result = setup.enforce(&context);
        assert_eq!(result, refused(PolicyError::CallNotAllowed), "{context:?}");
    }
}

#[test]
fn compares_the_pinned_arguments() {
    let setup = Setup::installed();
    let env = &setup.env;
    let hash = BytesN::from_array(env, &[9; 32]);
    let other_operator = (hash.clone(), Address::generate(env)).into_val(env);
    let no_operator = (hash.clone(),).into_val(env);

    for args in [other_operator, no_operator] {
        let result = setup.enforce(&setup.context("upgrade", args));
        assert_eq!(result, refused(PolicyError::ArgumentMismatch));
    }
    let extra = (hash, setup.account.clone(), 1_u32).into_val(env);
    assert_eq!(setup.enforce(&setup.context("upgrade", extra)), Ok(()));
}

#[test]
fn installs_once_per_rule() {
    let setup = Setup::installed();
    let calls = setup.calls();

    let again = setup.install(&calls, &setup.rule());
    assert_eq!(again, refused(PolicyError::AlreadyInstalled));
    let other_rule = ContextRule {
        id: 2,
        ..setup.rule()
    };
    assert_eq!(setup.install(&calls, &other_rule), Ok(()));

    assert_eq!(setup.uninstall(), Ok(()));
    let result = setup.enforce(&setup.context("upgrade", setup.upgrade_args()));
    assert_eq!(result, refused(PolicyError::NotInstalled));
    assert_eq!(setup.policy.allowed_calls(&setup.account, &2), calls);
    assert_eq!(setup.install(&calls, &setup.rule()), Ok(()));
}

#[test]
fn needs_an_installation() {
    let setup = Setup::new();
    let missing = refused(PolicyError::NotInstalled);

    let context = setup.context("upgrade", setup.upgrade_args());
    assert_eq!(setup.enforce(&context), missing);
    assert_eq!(setup.uninstall(), missing);
    let calls = setup.policy.try_allowed_calls(&setup.account, &1);
    assert_eq!(calls, Err(Ok(PolicyError::NotInstalled.into())));
}

#[test]
fn accepts_one_to_four_functions_with_up_to_eight_pins() {
    let setup = Setup::new();
    let env = &setup.env;
    let pins =
        |count: u32| std::vec::Vec::from_iter((0..count).map(|index| (index, Val::from(0_u32))));
    let names = ["a", "b", "c", "d", "e"].map(|name| setup.call(name, &[]));

    let same_name_twice = vec![env, names[0].clone(), setup.call("a", &pins(1))];
    let nine_pins = vec![env, setup.call("a", &pins(9))];
    for calls in [
        vec![env],
        Vec::from_array(env, names.clone()),
        same_name_twice,
        nine_pins,
    ] {
        let result = setup.install(&calls, &setup.rule());
        assert_eq!(result, refused(PolicyError::InvalidParams), "{calls:?}");
    }

    let mut largest = Vec::from_slice(env, &names[..3]);
    largest.push_back(setup.call("d", &pins(8)));
    assert_eq!(setup.install(&largest, &setup.rule()), Ok(()));
    assert_eq!(setup.policy.allowed_calls(&setup.account, &1), largest);
}

#[test]
fn guards_only_rules_for_another_contract_with_signers() {
    let setup = Setup::new();
    let own = ContextRuleType::CallContract(setup.account.clone());
    let unsupported = [
        ContextRule {
            context_type: ContextRuleType::Default,
            ..setup.rule()
        },
        ContextRule {
            context_type: own,
            ..setup.rule()
        },
        ContextRule {
            signers: vec![&setup.env],
            ..setup.rule()
        },
    ];
    for rule in unsupported {
        let result = setup.install(&setup.calls(), &rule);
        assert_eq!(result, refused(PolicyError::UnsupportedRule), "{rule:?}");
    }
}

#[test]
fn obeys_only_the_account_itself() {
    let setup = Setup::installed();
    let (rule, calls) = (setup.rule(), setup.calls());
    let context = setup.context("upgrade", setup.upgrade_args());
    let other_rule = ContextRule {
        id: 2,
        ..setup.rule()
    };

    setup.env.set_auths(&[]);
    let (policy, account) = (&setup.policy, &setup.account);
    assert!(policy.try_install(&calls, &other_rule, account).is_err());
    assert!(policy
        .try_enforce(&context, &rule.signers, &rule, account)
        .is_err());
    assert!(policy.try_uninstall(&rule, account).is_err());
    assert_eq!(policy.allowed_calls(account, &1), calls);
}

#[test]
fn keeps_the_list_and_the_contract_alive_for_30_days() {
    let setup = Setup::installed();
    let days_left = || {
        let storage = setup.env.storage();
        let key = DataKey::Calls(setup.account.clone(), 1);
        setup.env.as_contract(&setup.policy.address, || {
            let ledgers = [
                storage.persistent().get_ttl(&key),
                storage.instance().get_ttl(),
            ];
            ledgers.map(|ledgers| ledgers / 17_280)
        })
    };
    assert_eq!(days_left(), [30, 30]);

    setup.env.ledger().set_sequence_number(7 * 17_280);
    assert_eq!(days_left(), [23, 23]);
    let release = setup.context("upgrade", setup.upgrade_args());
    assert_eq!(setup.enforce(&release), Ok(()));
    assert_eq!(days_left(), [30, 30]);
}
