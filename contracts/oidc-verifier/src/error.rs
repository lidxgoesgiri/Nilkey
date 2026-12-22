use soroban_sdk::contracterror;

/// Why the verifier refused. `verify` reports the first rule that a token breaks.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VerifierError {
    /// The hash to sign is not 32 bytes long.
    InvalidHash = 4001,
    /// The identity does not follow the 135-byte format.
    InvalidIdentity = 4002,
    /// The token is longer than 8192 bytes.
    TokenTooLarge = 4003,
    /// The token cannot be read, or a claim is missing, repeated or escaped.
    MalformedToken = 4004,
    /// The token is not signed with RS256.
    UnsupportedAlgorithm = 4005,
    /// No installed key has the token's key id.
    UnknownKey = 4006,
    /// The signature does not match the token.
    SignatureInvalid = 4007,
    /// The token comes from another issuer than GitHub Actions.
    IssuerMismatch = 4008,
    /// The token was requested for another call.
    AudienceMismatch = 4009,
    /// The run belongs to another repository.
    RepositoryMismatch = 4010,
    /// The repository belongs to another owner.
    OwnerMismatch = 4011,
    /// The job ran without the environment, or in another one.
    EnvironmentMismatch = 4012,
    /// The job is defined in another workflow file, or in another version of the source.
    WorkflowMismatch = 4013,
    /// The workflow file is at another commit than the pinned one.
    WorkflowCommitMismatch = 4014,
    /// The run started from another branch or tag.
    RefMismatch = 4015,
    /// The run was started by an event that outsiders can trigger.
    EventNotAllowed = 4016,
    /// The run is a repeat of an earlier run.
    RerunNotAllowed = 4017,
    /// The job ran on a self-hosted runner.
    RunnerNotAllowed = 4018,
    /// The token was issued in the future.
    TokenNotYetValid = 4019,
    /// The token is no longer valid.
    TokenExpired = 4020,
    /// The key set is empty, too large, not sorted, or holds a key that is not RSA-2048.
    InvalidKeySet = 4030,
    /// The proposed set is active already, and no other set waits.
    KeySetUnchanged = 4031,
    /// A proposal with a token that is at least as new was accepted before.
    StaleProposal = 4032,
    /// There is no set to activate.
    NoPendingKeySet = 4033,
    /// The proposed set has to wait longer.
    ActivationTooEarly = 4034,
    /// The verifier was deployed without a rotation workflow, so its keys never change.
    RotationDisabled = 4035,
    /// Proposed keys have to wait between ten minutes and thirty days.
    InvalidActivationDelay = 4036,
}
