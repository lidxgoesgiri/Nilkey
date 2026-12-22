//! The description of the workflow runs that a signer trusts, packed into 135 bytes.

use soroban_sdk::{Bytes, BytesN};

use crate::error::VerifierError::{self, InvalidIdentity};

const LENGTH: usize = 135;
const VERSION: u8 = 1;

/// Names are kept as SHA-256 hashes.
pub struct Identity {
    pub repository_id: u64,
    pub repository_owner_id: u64,
    pub environment: [u8; 32],
    /// The workflow file without its ref, such as `owner/repo/.github/workflows/release.yml`.
    pub workflow_path: [u8; 32],
    pub git_ref: RefRule,
    pub workflow: WorkflowRule,
}

pub enum RefRule {
    Exact([u8; 32]),
    AnyTag,
}

/// Which version of the workflow file may run.
pub enum WorkflowRule {
    SameRefAsSource,
    Commit([u8; 20]),
}

impl Identity {
    /// Refuses every second way to write the same identity, so that equal bytes mean equal signers.
    pub fn decode(bytes: &Bytes) -> Result<Self, VerifierError> {
        let bytes: BytesN<LENGTH> = bytes.try_into().map_err(|_| InvalidIdentity)?;
        let bytes = bytes.to_array();

        let git_ref = match (bytes[1], field(&bytes, 83)) {
            (0, git_ref) => RefRule::Exact(git_ref),
            (1, git_ref) if git_ref == [0; 32] => RefRule::AnyTag,
            _ => return Err(InvalidIdentity),
        };
        let workflow = match (bytes[2], field(&bytes, 115)) {
            (0, commit) if commit == [0; 20] => WorkflowRule::SameRefAsSource,
            (1, commit) => WorkflowRule::Commit(commit),
            _ => return Err(InvalidIdentity),
        };
        let identity = Self {
            repository_id: u64::from_be_bytes(field(&bytes, 3)),
            repository_owner_id: u64::from_be_bytes(field(&bytes, 11)),
            environment: field(&bytes, 19),
            workflow_path: field(&bytes, 51),
            git_ref,
            workflow,
        };
        if bytes[0] != VERSION || identity.repository_id == 0 || identity.repository_owner_id == 0 {
            return Err(InvalidIdentity);
        }
        Ok(identity)
    }
}

fn field<const N: usize>(bytes: &[u8; LENGTH], start: usize) -> [u8; N] {
    core::array::from_fn(|index| bytes[start + index])
}
