import { type Keypair, Operation, type rpc, type xdr } from '@stellar/stellar-sdk';
import { approvedBy } from './approval.ts';
import { authorizeRelease, type ReleaseAttempt, type TokenSource } from './authorize.ts';
import { authorizationsFor, type ContractCall, unexpectedAuthorization } from './call.ts';
import { NilkeyError } from './errors.ts';
import { messageOf, payWith, repeat, SIGNATURE_LEDGERS, type TransactionReceipt } from './node.ts';
import { digestOf, onlySigner } from './rule.ts';

export interface ReleaseInput {
  rpc: rpc.Server;
  passphrase: string;
  /** The release account, and the rule that lets this workflow make the call. */
  account: string;
  ruleId: number;
  call: ContractCall;
  /** Pays for the transaction. It needs no rights over the account or the contract. */
  feePayer: Keypair;
  getToken: TokenSource;
  /** From `approveRelease`, when the rule wants a person to approve the release too. */
  approval?: xdr.SorobanAuthorizationEntry | undefined;
}

export interface ReleaseReceipt extends TransactionReceipt, ReleaseAttempt {}

/**
 * Makes one call of a contract, signed by the token of a workflow run.
 *
 * A release that fails throws a `NilkeyError`. This does not look at what the call changed.
 */
export async function release(input: ReleaseInput): Promise<ReleaseReceipt> {
  const { rpc: node, passphrase, account, ruleId, call, feePayer, approval } = input;
  const approved = approval && approvedBy(approval, input);
  const network = await payWith(node, passphrase, feePayer);

  const [verifier, identity] = await onlySigner(network, account, ruleId, 'External');
  const digestFor = await digestOf(network, account);
  const recorded = await network.simulate(Operation.invokeContractFunction(call), 'prepare');
  const { ofAccount, ofOthers } = authorizationsFor(recorded, account, call);
  const [unsigned] = ofAccount;
  if (ofOthers.length > 0) {
    throw unexpectedAuthorization(`A workflow can only make a call that ${account} approves`);
  }

  const { entry, ...attempt } = await authorizeRelease(
    approved?.ofAccount ?? unsigned,
    {
      account,
      ruleId,
      verifier,
      identity,
      approver: approved?.approver,
      digestFor,
      getToken: orTokenUnavailable(input.getToken),
    },
    approved?.validUntilLedger ?? recorded.latestLedger + SIGNATURE_LEDGERS,
    passphrase,
  );
  const auth = approval ? [entry, approval] : [entry];
  const signed = Operation.invokeContractFunction({ ...call, auth });
  return { ...(await network.send(signed, attempt)), ...attempt };
}

const orTokenUnavailable =
  (getToken: TokenSource): TokenSource =>
  (audience) =>
    repeat(
      () => getToken(audience),
      (cause) => {
        const message = `GitHub gave no token: ${messageOf(cause)}`;
        return new NilkeyError('token_unavailable', 'token', message, { cause });
      },
    );
