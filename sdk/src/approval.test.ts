import {
  buildAuthorizationEntryPreimage,
  hash,
  inspectAuthEntry,
  Keypair,
  Networks,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { approvedBy, approveRelease } from './approval.ts';
import { authorizeRelease } from './authorize.ts';
import { calls, invocationOf } from './call.ts';
import { authPreimage } from './digest.ts';
import { approval, identity, vector } from './fake-release.ts';
import { keypairSigner } from './owner.ts';

const { account, target, approved, expiration_ledger: until } = vector;
const upgrade = {
  passphrase: vector.network_passphrase,
  account,
  ruleId: vector.rule_id,
  call: calls.upgrade(target, hash(Buffer.from(vector.wasm, 'hex')), account),
};

test('signs with a run and with the person who approved the same release', async () => {
  const { ofAccount, approver, validUntilLedger } = approvedBy(approval(), upgrade);
  expect([approver, validUntilLedger]).toEqual([approved.approver, until]);

  const signer = { ...upgrade, verifier: vector.verifier, identity, approver };
  const [{ token }] = vector.authorizations;
  const getToken = async (audience: string) => {
    const { aud } = JSON.parse(Buffer.from(token[1], 'base64url').toString());
    expect(audience).toBe(aud);
    return token.join('.');
  };
  const { entry } = await authorizeRelease(
    ofAccount,
    { ...signer, getToken },
    until,
    upgrade.passphrase,
  );
  // The contract tests accept this one together with the approval.
  expect(entry.toXdr('hex')).toBe(approved.signed);
});

test('approves one release with the key of a person', async () => {
  const person = Keypair.random();
  const approver = person.publicKey();
  const signEntry = keypairSigner(upgrade.passphrase, person);
  const approve = () => approveRelease({ ...upgrade, approver, signEntry, validUntilLedger: 500 });
  const entry = await approve();

  const { ofAccount } = approvedBy(entry, upgrade);
  expect(ofAccount.rootInvocation.equals(invocationOf(upgrade.call))).toBe(true);
  const payloadOf = (authorization: xdr.SorobanAuthorizationEntry) =>
    hash(buildAuthorizationEntryPreimage(authorization, 500, upgrade.passphrase).toXdr());
  const { address, invocation, signatureExpirationLedger, nonce, signers } =
    inspectAuthEntry(entry);
  expect([address, signatureExpirationLedger]).toEqual([approver, 500]);
  const question = authPreimage(account, upgrade.ruleId, payloadOf(ofAccount));
  const asked = invocationOf({ contract: account, function: '__check_auth', args: [question] });
  expect(invocation.equals(asked)).toBe(true);
  const [{ public_key, signature }] = scValToNative(signers[0]?.rawSignature as xdr.ScVal);
  expect(Buffer.from(public_key)).toEqual(Buffer.from(person.rawPublicKey()));
  expect(person.verify(payloadOf(entry), signature)).toBe(true);

  // The network takes each nonce once, so a second approval needs one of its own.
  expect(inspectAuthEntry(await approve()).nonce).not.toBe(nonce);
});

test.each([
  ['wasm', { call: calls.upgrade(target, hash('another wasm'), account) }],
  ['function', { call: calls.upgradeHashOnly(target, hash(Buffer.from(vector.wasm, 'hex'))) }],
  ['contract', { call: { ...upgrade.call, contract: vector.verifier } }],
  ['account', { account: vector.verifier }],
  ['rule', { ruleId: 2 }],
  ['network', { passphrase: Networks.PUBLIC }],
])('takes no approval for another %s', (_, change) => {
  const read = () => approvedBy(approval(), { ...upgrade, ...change });
  expect(read).toThrow(expect.objectContaining({ code: 'approval_mismatch', stage: 'prepare' }));
});

test('takes no other authorization for an approval', () => {
  const { rootInvocation } = approval();
  const credentials = xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  const ofFeePayer = new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation });
  for (const entry of [approvedBy(approval(), upgrade).ofAccount, ofFeePayer]) {
    expect(() => approvedBy(entry, upgrade)).toThrow('The approval is for another');
  }
});
