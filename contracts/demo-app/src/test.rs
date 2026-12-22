extern crate std;

use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    Address, Env, Error, String,
};

use crate::{AppError, DemoApp, DemoAppClient, Release};

/// The smallest contract that the network accepts. It has no functions.
const EMPTY_CONTRACT: &[u8] =
    b"\0asm\x01\0\0\0\0\x1e\x11contractenvmetav0\0\0\0\0\0\0\0\x1c\0\0\0\0";

fn deploy<'a>() -> (DemoAppClient<'a>, Address) {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let admin = Address::generate(&env);
    let address = env.register(DemoApp, (&admin,));
    (DemoAppClient::new(&env, &address), admin)
}

#[test]
fn tells_that_it_was_built_outside_a_workflow() {
    let (app, _) = deploy();
    let local = String::from_str(&app.env, "local");
    let release = Release {
        run_id: local.clone(),
        commit: local,
    };
    assert_eq!(app.release(), release);
}

#[test]
fn counts_pings() {
    let (app, _) = deploy();
    assert_eq!(app.pings(), 0);
    assert_eq!([app.ping(), app.ping()], [1, 2]);
    assert_eq!(app.pings(), 2);
}

#[test]
fn obeys_only_its_admin() {
    let (app, admin) = deploy();
    let other = Address::generate(&app.env);
    let wasm = app.env.deployer().upload_contract_wasm(EMPTY_CONTRACT);

    assert!(app.try_set_admin(&other).is_err());
    assert!(app.try_upgrade(&wasm, &admin).is_err());
    assert_eq!(app.admin(), admin);

    app.env.mock_all_auths();
    let refused = app.try_upgrade(&wasm, &other);
    assert_eq!(refused, Err(Ok(Error::from(AppError::NotAdmin))));
    app.set_admin(&other);
    assert_eq!(app.admin(), other);

    app.upgrade(&wasm, &other);
    assert!(app.try_admin().is_err(), "the old code still answers");
}
