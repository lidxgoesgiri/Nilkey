//! Checks the token of one workflow run against an audience and an identity.
//!
//! No claim is read before the signature is verified. The times are checked last, so that an old
//! token still shows which other rule it breaks.

use serde::Deserialize;
use soroban_sdk::{Bytes, Env};

use crate::{
    base64url,
    error::VerifierError::{self, *},
    identity::{Identity, RefRule, WorkflowRule},
    keys, rsa,
};

const MAX_LENGTH: usize = 8192;
const ISSUER: &str = "https://token.actions.githubusercontent.com";
/// How far the clocks of GitHub and the ledger may be apart, in seconds.
const CLOCK_TOLERANCE: u64 = 60;

/// The audience of a token is what it is for, followed by the hash of the details in hex.
pub const RELEASE: &str = "nilkey:release:v1:";
pub const KEY_SET: &str = "nilkey:keys:v1:";

/// The run that an accepted token belongs to.
pub struct Run {
    pub id: u64,
    pub commit: [u8; 20],
    pub issued_at: u64,
}

#[derive(Deserialize)]
struct Header<'a> {
    alg: &'a str,
    kid: &'a str,
}

/// The claims that are compared. The parser refuses a missing or repeated one.
#[derive(Deserialize)]
struct Claims<'a> {
    iss: &'a str,
    aud: &'a str,
    repository_id: &'a str,
    repository_owner_id: &'a str,
    environment: Option<&'a str>,
    job_workflow_ref: &'a str,
    job_workflow_sha: &'a str,
    #[serde(rename = "ref")]
    git_ref: &'a str,
    sha: &'a str,
    event_name: &'a str,
    run_id: &'a str,
    run_attempt: &'a str,
    runner_environment: &'a str,
    iat: u64,
    nbf: u64,
    exp: u64,
}

pub fn check(
    e: &Env,
    purpose: &str,
    hash: &[u8; 32],
    identity: &Identity,
    token: &Bytes,
) -> Result<Run, VerifierError> {
    let mut buffer = [0; MAX_LENGTH];
    let text = buffer
        .get_mut(..token.len() as usize)
        .ok_or(TokenTooLarge)?;
    token.copy_into_slice(text);

    let mut parts = text.split_mut(|byte| *byte == b'.');
    let (Some(header), Some(payload), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(MalformedToken);
    };
    let signed_length = header.len() + 1 + payload.len();
    let header = base64url::decode(header).ok_or(MalformedToken)?;
    let payload = base64url::decode(payload).ok_or(MalformedToken)?;
    let signature = base64url::decode(signature).ok_or(MalformedToken)?;
    let signature = signature.try_into().map_err(|_| MalformedToken)?;

    let header: Header = json(header)?;
    ensure(header.alg == "RS256", UnsupportedAlgorithm)?;
    let modulus = keys::find(e, &sha256(e, header.kid))?;
    let signed = e
        .crypto()
        .sha256(&token.slice(..signed_length as u32))
        .to_array();
    ensure(rsa::verify(&modulus, signature, &signed), SignatureInvalid)?;

    check_claims(e, purpose, hash, identity, &json(payload)?)
}

fn check_claims(
    e: &Env,
    purpose: &str,
    hash: &[u8; 32],
    identity: &Identity,
    claims: &Claims,
) -> Result<Run, VerifierError> {
    // The parser leaves escaped characters as they are, so escaped text cannot be compared.
    let texts = [
        claims.iss,
        claims.aud,
        claims.repository_id,
        claims.repository_owner_id,
        claims.environment.unwrap_or_default(),
        claims.job_workflow_ref,
        claims.job_workflow_sha,
        claims.git_ref,
        claims.sha,
        claims.event_name,
        claims.run_id,
        claims.run_attempt,
        claims.runner_environment,
    ];
    ensure(
        !texts.iter().any(|text| text.contains('\\')),
        MalformedToken,
    )?;
    let repository_id = decimal(claims.repository_id).ok_or(MalformedToken)?;
    let repository_owner_id = decimal(claims.repository_owner_id).ok_or(MalformedToken)?;
    let id = decimal(claims.run_id).ok_or(MalformedToken)?;
    let commit = hex(claims.sha).ok_or(MalformedToken)?;

    ensure(claims.iss == ISSUER, IssuerMismatch)?;
    let requested_for = claims.aud.strip_prefix(purpose).and_then(hex);
    ensure(requested_for.as_ref() == Some(hash), AudienceMismatch)?;
    ensure(repository_id == identity.repository_id, RepositoryMismatch)?;
    ensure(
        repository_owner_id == identity.repository_owner_id,
        OwnerMismatch,
    )?;

    let environment = claims.environment.map(|name| sha256(e, name));
    ensure(
        environment == Some(identity.environment),
        EnvironmentMismatch,
    )?;

    // `job_workflow_ref` is the path of the workflow file, an `@` and the ref of that file. Only a
    // reusable workflow can have another ref than the source.
    let workflow_path = match identity.workflow {
        WorkflowRule::SameRefAsSource => claims
            .job_workflow_ref
            .strip_suffix(claims.git_ref)
            .and_then(|path| path.strip_suffix('@')),
        WorkflowRule::Commit(_) => claims
            .job_workflow_ref
            .rsplit_once('@')
            .map(|(path, _)| path),
    };
    let workflow_path = workflow_path.map(|path| sha256(e, path));
    ensure(
        workflow_path == Some(identity.workflow_path),
        WorkflowMismatch,
    )?;
    if let WorkflowRule::Commit(pinned) = identity.workflow {
        ensure(
            hex(claims.job_workflow_sha) == Some(pinned),
            WorkflowCommitMismatch,
        )?;
    }
    let ref_matches = match &identity.git_ref {
        RefRule::Exact(expected) => sha256(e, claims.git_ref) == *expected,
        RefRule::AnyTag => claims.git_ref.starts_with("refs/tags/"),
    };
    ensure(ref_matches, RefMismatch)?;

    // Events such as `pull_request_target` and `workflow_run` run on the default branch although
    // outsiders can start them.
    let event = matches!(
        claims.event_name,
        "push" | "workflow_dispatch" | "release" | "schedule"
    );
    ensure(event, EventNotAllowed)?;
    ensure(claims.run_attempt == "1", RerunNotAllowed)?;
    ensure(
        claims.runner_environment == "github-hosted",
        RunnerNotAllowed,
    )?;

    let now = e.ledger().timestamp();
    ensure(
        claims.nbf.max(claims.iat) <= now + CLOCK_TOLERANCE,
        TokenNotYetValid,
    )?;
    ensure(now < claims.exp, TokenExpired)?;
    Ok(Run {
        id,
        commit,
        issued_at: claims.iat,
    })
}

fn ensure(condition: bool, error: VerifierError) -> Result<(), VerifierError> {
    if condition {
        Ok(())
    } else {
        Err(error)
    }
}

fn json<'a, T: Deserialize<'a>>(text: &'a [u8]) -> Result<T, VerifierError> {
    serde_json_core::from_slice(text)
        .map(|(value, _)| value)
        .map_err(|_| MalformedToken)
}

fn sha256(e: &Env, text: &str) -> [u8; 32] {
    e.crypto()
        .sha256(&Bytes::from_slice(e, text.as_bytes()))
        .to_array()
}

/// Reads a number the way GitHub writes ids. `parse` alone also takes a sign and leading zeros.
fn decimal(text: &str) -> Option<u64> {
    text.starts_with(|digit| ('1'..='9').contains(&digit))
        .then(|| text.parse().ok())?
}

/// Reads lowercase hex of exactly `N` bytes.
fn hex<const N: usize>(text: &str) -> Option<[u8; N]> {
    let digit = |character: u8| match character {
        b'0'..=b'9' => Some(character - b'0'),
        b'a'..=b'f' => Some(character - b'a' + 10),
        _ => None,
    };
    let mut bytes = [0; N];
    if text.len() != 2 * N {
        return None;
    }
    for (byte, pair) in bytes.iter_mut().zip(text.as_bytes().chunks_exact(2)) {
        *byte = digit(pair[0])? << 4 | digit(pair[1])?;
    }
    Some(bytes)
}
