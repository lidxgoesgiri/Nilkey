import { hash } from '@stellar/stellar-sdk';

/** The one workflow a release rule accepts, in the words GitHub uses for it. */
export interface IdentitySource {
  repositoryId: bigint;
  repositoryOwnerId: bigint;
  environment: string;
  /** `owner/repo/.github/workflows/release.yml`, spelled exactly as on GitHub. */
  workflowPath: string;
  /** A full ref such as `refs/heads/main`. `null` accepts any tag. */
  ref: string | null;
  /** The commit a reusable workflow is pinned to. `null` expects the workflow to come from `ref`. */
  workflowCommit: string | null;
}

const VERSION = 1;
const LENGTH = 135;

/**
 * Encodes the identity stored in a release rule. The layout is documented in docs/protocol.md.
 * It throws on input the contract could never match, because a deployed rule fails silently.
 */
export function encodeIdentity(source: IdentitySource): Uint8Array {
  const { repositoryId, repositoryOwnerId, environment, workflowPath, ref, workflowCommit } =
    source;
  requireThat(isId(repositoryId), 'repositoryId must be a positive 64-bit number');
  requireThat(isId(repositoryOwnerId), 'repositoryOwnerId must be a positive 64-bit number');
  requireThat(isPlain(environment), `environment cannot be matched: ${environment}`);
  requireThat(
    isPlain(workflowPath) && /^[^/@]+\/[^/@]+\/\.github\/workflows\/[^/@]+$/.test(workflowPath),
    `workflowPath must look like owner/repo/.github/workflows/file.yml: ${workflowPath}`,
  );
  requireThat(
    ref === null || (isPlain(ref) && ref.startsWith('refs/')),
    `ref must be a full ref such as refs/heads/main: ${ref}`,
  );
  requireThat(
    workflowCommit === null || /^[0-9a-f]{40}$/.test(workflowCommit),
    `workflowCommit must be a full commit: ${workflowCommit}`,
  );

  const bytes = new Uint8Array(LENGTH);
  const view = new DataView(bytes.buffer);
  bytes.set([VERSION, ref === null ? 1 : 0, workflowCommit === null ? 0 : 1]);
  view.setBigUint64(3, repositoryId);
  view.setBigUint64(11, repositoryOwnerId);
  bytes.set(hash(environment), 19);
  bytes.set(hash(workflowPath), 51);
  if (ref !== null) bytes.set(hash(ref), 83);
  if (workflowCommit !== null) bytes.set(Buffer.from(workflowCommit, 'hex'), 115);
  return bytes;
}

const isId = (id: bigint) => id > 0n && id < 2n ** 64n;

/**
 * Printable ASCII without the characters that JSON encoders escape, some of them only to be safe in
 * HTML. The contract refuses claims with escapes in them.
 */
const isPlain = (text: string) => /^[ -~]+$/.test(text) && !/["\\`'&+<>]/.test(text);

function requireThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new RangeError(message);
}
