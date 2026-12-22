import {
  Address,
  authorizeEntry,
  type Keypair,
  nativeToScVal,
  Operation,
  type rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { delegateToOwner } from './authorize.ts';
import { authorizationsFor, type ContractCall } from './call.ts';
import { payWith, SIGNATURE_LEDGERS, type TransactionReceipt } from './node.ts';
import { onlySigner } from './rule.ts';

/** This rule covers every call that the account can approve. */
const OWNER_RULE = 0;

/** Signs an authorization with a wallet or with keys. */
export type EntrySigner = (
  entry: xdr.SorobanAuthorizationEntry,
  validUntilLedger: number,
) => Promise<xdr.SorobanAuthorizationEntry>;

export interface OwnerCallInput {
  rpc: rpc.Server;
  passphrase: string;
  account: string;
  /** For example `remove_context_rule` of the account, which stops a workflow. */
  call: ContractCall;
  /** Signs for the owner, for a new owner, and for anyone else who has to approve the call. */
  signEntry: EntrySigner;
  feePayer: Keypair;
}

/** Makes one call of a contract, approved by the owner of a release account. */
export async function ownerCall(input: OwnerCallInput): Promise<TransactionReceipt> {
  const { rpc: node, passphrase, account, call, signEntry, feePayer } = input;
  const network = await payWith(node, passphrase, feePayer);

  const [owner] = await onlySigner(network, account, OWNER_RULE, 'Delegated');
  const recorded = await network.simulate(Operation.invokeContractFunction(call), 'prepare');
  // A handover needs a second approval, which already goes through the new owner.
  const isHandover = call.contract === account && call.function === 'set_owner';
  const [newOwner] = isHandover ? call.args : [];
  const { ofAccount, ofOthers } = authorizationsFor(recorded, account, call, newOwner ? 2 : 1);
  const [first, second] = ofAccount;

  const until = recorded.latestLedger + SIGNATURE_LEDGERS;
  const auth: xdr.SorobanAuthorizationEntry[] = [];
  const approve = async (unsigned: xdr.SorobanAuthorizationEntry, owner: string) => {
    const rights = { account, ruleId: OWNER_RULE, owner };
    const [delegated, ofOwner] = await delegateToOwner(unsigned, rights, until, passphrase);
    auth.push(delegated, await signEntry(ofOwner, until));
  };
  await approve(first, owner);
  if (second && newOwner) await approve(second, Address.fromScVal(newOwner).toString());
  for (const entry of ofOthers) {
    // The fee payer approves with the signature of the transaction.
    const isCovered = entry.credentials.type === 'sorobanCredentialsSourceAccount';
    auth.push(isCovered ? entry : await signEntry(entry, until));
  }
  return network.send(Operation.invokeContractFunction({ ...call, auth }));
}

/** Signs for a classic account, with one key or with several. */
export function keypairSigner(passphrase: string, ...keys: Keypair[]): EntrySigner {
  // The network refuses signatures that are not in the order of their keys.
  const ordered = keys.toSorted((a, b) => Buffer.compare(a.rawPublicKey(), b.rawPublicKey()));
  const sign = async (_preimage: xdr.HashIdPreimage, payload: Uint8Array) => ({
    signatureScVal: xdr.ScVal.scvVec(
      ordered.map((key) =>
        nativeToScVal(
          { public_key: key.rawPublicKey(), signature: key.sign(payload) },
          { type: { public_key: ['symbol'], signature: ['symbol'] } },
        ),
      ),
    ),
  });
  return (entry, validUntilLedger) => authorizeEntry(entry, sign, validUntilLedger, passphrase);
}
