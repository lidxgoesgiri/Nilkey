import { NilkeyError } from './errors.ts';
import { messageOf } from './node.ts';

/** Why a contract refused, in words for the person who has to act on it. */
export interface ErrorExplanation {
  /** The name in the source of the contract. */
  name: string;
  title: string;
  fix: string;
}

/** Codes are unique across the contracts. Those of OpenZeppelin's smart account start with 30. */
const EXPLANATIONS: Record<number, [name: string, title: string, fix: string]> = {
  3000: [
    'ContextRuleNotFound',
    'The account has no rule with this number. Its owner may have revoked it.',
    'Check the number, or ask the owner of the account to add a rule.',
  ],
  3002: [
    'UnvalidatedContext',
    'The rule is for another contract, or it has expired.',
    'Check the contract address and the rule number.',
  ],
  3014: [
    'ContextRuleIdsLengthMismatch',
    'The signature does not name one rule for each call.',
    'Sign one call with one rule.',
  ],
  3016: [
    'UnauthorizedSigner',
    'The signer does not belong to this rule.',
    'Sign with the verifier and the identity that the rule names. An approval has to come from the person that it names.',
  ],

  4001: [
    'InvalidHash',
    'The hash to sign is not 32 bytes long.',
    'Let the SDK compute the hash from the authorization.',
  ],
  4002: [
    'InvalidIdentity',
    'The identity does not follow the 135-byte format.',
    'Build the identity with encodeIdentity.',
  ],
  4003: [
    'TokenTooLarge',
    'The token is longer than 8192 bytes.',
    'Remove custom claims from the GitHub tokens of the organization.',
  ],
  4004: [
    'MalformedToken',
    'The token cannot be read, or a claim is missing, repeated or escaped.',
    'Send the token exactly as GitHub issued it.',
  ],
  4005: [
    'UnsupportedAlgorithm',
    'The token is not signed with RS256.',
    'Use a token that GitHub Actions issued.',
  ],
  4006: [
    'UnknownKey',
    'The verifier does not know the key that signed the token.',
    'If GitHub has new keys, start a new run once the verifier has them too.',
  ],
  4007: [
    'SignatureInvalid',
    'The signature does not match the token.',
    'Send the token exactly as GitHub issued it.',
  ],
  4008: [
    'IssuerMismatch',
    'The token does not come from GitHub Actions.',
    'Use a token that GitHub Actions issued.',
  ],
  4009: [
    'AudienceMismatch',
    'The token was requested for another call.',
    'Request a new token for this call. A token approves exactly one.',
  ],
  4010: [
    'RepositoryMismatch',
    'The token comes from another repository.',
    'Release from the repository that the rule names.',
  ],
  4011: [
    'OwnerMismatch',
    'The repository belongs to another owner than the rule names.',
    'After a transfer, ask the owner of the account to add a new rule.',
  ],
  4012: [
    'EnvironmentMismatch',
    'The job did not run in the environment that the rule names.',
    'Set the environment of the release job to that name.',
  ],
  4013: [
    'WorkflowMismatch',
    'Another workflow file asked for the token, or another version of it.',
    'Release with the workflow file that the rule names, from the same branch.',
  ],
  4014: [
    'WorkflowCommitMismatch',
    'The reusable workflow is not at the commit that the rule names.',
    'Call the workflow by its full commit hash.',
  ],
  4015: [
    'RefMismatch',
    'The run started from another branch or tag.',
    'Start the run from the branch or tag that the rule names.',
  ],
  4016: [
    'EventNotAllowed',
    'People outside the repository can trigger this kind of run.',
    'Start the run with push, workflow_dispatch, release or schedule.',
  ],
  4017: [
    'RerunNotAllowed',
    'This contract accepts only first attempts.',
    'Start a new run instead of re-running.',
  ],
  4018: [
    'RunnerNotAllowed',
    'The job ran on a self-hosted runner.',
    'Run the release job on a runner that GitHub hosts.',
  ],
  4019: [
    'TokenNotYetValid',
    'The token was issued in the future of the ledger.',
    'Wait a minute, then start a new run.',
  ],
  4020: [
    'TokenExpired',
    'The token is no longer valid. Tokens live for about five minutes.',
    'Start a new run.',
  ],

  4030: [
    'InvalidKeySet',
    'The key set is empty, too large or not sorted, or a key is not RSA-2048.',
    'Propose the keys exactly as the rotation workflow returned them.',
  ],
  4031: ['KeySetUnchanged', 'These keys are active already.', 'There is nothing to do.'],
  4032: [
    'StaleProposal',
    'A proposal with a newer token was accepted before.',
    'If the keys still differ, run the rotation workflow again.',
  ],
  4033: ['NoPendingKeySet', 'No key set waits for its activation.', 'Propose a key set first.'],
  4034: [
    'ActivationTooEarly',
    'The proposed key set has to wait longer.',
    'Try again at the time that key_set reports.',
  ],
  4035: [
    'RotationDisabled',
    'The keys of this verifier never change.',
    'Use a verifier that was deployed with a rotation workflow.',
  ],
  4036: [
    'InvalidActivationDelay',
    'New keys have to wait between ten minutes and thirty days.',
    'Deploy the verifier with an activation_delay between 600 and 2592000 seconds.',
  ],

  4101: [
    'NotInstalled',
    'The policy is not installed for this rule.',
    'Ask the owner of the account to add the policy to the rule.',
  ],
  4102: [
    'AlreadyInstalled',
    'The policy is already installed for this rule.',
    'Add a new rule to allow other calls.',
  ],
  4103: [
    'InvalidParams',
    'The list of allowed calls is empty, too long or repeats a function.',
    'Allow one to four functions, each with at most eight pinned arguments.',
  ],
  4104: [
    'UnsupportedRule',
    'The policy needs a rule with a signer, for calls to one other contract.',
    'Add a rule of the type CallContract with a workflow as its signer.',
  ],
  4105: [
    'SignersMissing',
    'A signer of the rule did not sign.',
    'If the rule names a person besides the workflow, start a new run with their approval.',
  ],
  4106: [
    'CallNotAllowed',
    'The rule does not allow this call.',
    'Ask the owner of the account for a rule that allows it.',
  ],
  4107: [
    'ArgumentMismatch',
    'An argument is not the one that the rule names.',
    'Use that argument. The operator of an upgrade is the release account.',
  ],

  4201: [
    'InvalidRules',
    'A release account starts with one to four rules.',
    'Leave out the other rules, and add them once the account exists.',
  ],
  4202: [
    'InvalidTarget',
    'A workflow cannot get power over the account itself, its owner, its verifier or its policy.',
    'Choose the contract to release as the target.',
  ],
  4203: [
    'OwnerRuleLocked',
    'Rule 0 belongs to the owner and cannot be changed like the others.',
    'Hand the account over with set_owner.',
  ],
  4204: [
    'SingleCallOnly',
    'A workflow can approve only one call at a time.',
    'Release each call with a token of its own.',
  ],
  4205: [
    'PolicyRequired',
    'Without a policy, the rule would allow every function.',
    'Name a policy when you add a rule. To replace one, add the new policy first.',
  ],

  4301: [
    'NotAdmin',
    'Only the admin can upgrade this contract.',
    'Make the release account the admin of the contract.',
  ],
};

/** Explains an error code of the contracts. Codes of other contracts give `undefined`. */
export function explainError(code: number): ErrorExplanation | undefined {
  const explanation = EXPLANATIONS[code];
  if (!explanation) return undefined;
  const [name, title, fix] = explanation;
  return { name, title, fix };
}

/** Says what went wrong, and what to do about it when a known contract refused. */
export function describeError(error: unknown): string {
  const code = error instanceof NilkeyError ? error.contractError : undefined;
  if (code === undefined) return messageOf(error);
  const known = explainError(code);
  if (!known) return `Refused by the contract with its error ${code}. ${messageOf(error)}`;
  return `Refused by the contract: ${known.name} (${code}). ${known.title} ${known.fix}`;
}
