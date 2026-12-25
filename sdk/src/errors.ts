import type { ReleaseAttempt } from './authorize.ts';

export type NilkeyErrorCode =
  | 'rule_unsupported'
  | 'account_unsupported'
  | 'approval_mismatch'
  | 'unexpected_authorization'
  | 'token_unavailable'
  | 'refused'
  | 'rpc_unavailable'
  /** Whoever saw the transaction can still send its approval, which stays valid for minutes. */
  | 'submit_failed'
  | 'confirm_timeout'
  | 'fee_payer_unfunded';

/** How far a release got. Nothing was sent to the network before `submit`. */
export type ReleaseStage = 'prepare' | 'token' | 'authorize' | 'submit';

export interface NilkeyErrorDetails {
  txHash?: string | undefined;
  /** The code of the contract that refused, such as 4017 for a re-run. */
  contractError?: number | undefined;
  /** Set once a token existed. */
  attempt?: ReleaseAttempt | undefined;
  cause?: unknown;
}

export class NilkeyError extends Error {
  override name = 'NilkeyError';
  readonly code: NilkeyErrorCode;
  readonly stage: ReleaseStage;
  readonly txHash: string | undefined;
  readonly contractError: number | undefined;
  readonly attempt: ReleaseAttempt | undefined;

  constructor(
    code: NilkeyErrorCode,
    stage: ReleaseStage,
    message: string,
    { cause, txHash, contractError, attempt }: NilkeyErrorDetails = {},
  ) {
    super(message, { cause });
    this.code = code;
    this.stage = stage;
    this.txHash = txHash;
    this.contractError = contractError;
    this.attempt = attempt;
  }
}
