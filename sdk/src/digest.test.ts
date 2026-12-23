import { StrKey } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { authDigest, perchDigest, releaseAudience } from './digest.ts';

const account = StrKey.encodeContract(new Uint8Array(32).fill(0xaa));
const signaturePayload = new Uint8Array(32).fill(0xbb);

test('hashes the account, the rule and the payload the way the account contract does', async () => {
  // The XDR of ScVal::Map { account, context_rule_ids, signature_payload }, written out by hand.
  const ascii = (text: string) => Buffer.from(text).toString('hex');
  const preimage = [
    '00000011 00000001 00000003',
    `0000000f 00000007 ${ascii('account')} 00`,
    `00000012 00000001 ${'aa'.repeat(32)}`,
    `0000000f 00000010 ${ascii('context_rule_ids')}`,
    '00000010 00000001 00000001 00000003 00000005',
    `0000000f 00000011 ${ascii('signature_payload')} 000000`,
    `0000000d 00000020 ${'bb'.repeat(32)}`,
  ].join('');
  const bytes = Buffer.from(preimage.replaceAll(' ', ''), 'hex');
  const expected = Buffer.from(await crypto.subtle.digest('SHA-256', bytes));

  expect(Buffer.from(authDigest(account, 5, signaturePayload))).toEqual(expected);
});

test('hashes them the way a Perch account does', async () => {
  const sha256 = async (preimage: string) => {
    const bytes = Buffer.from(preimage.replaceAll(' ', ''), 'hex');
    return Buffer.from(await crypto.subtle.digest('SHA-256', bytes));
  };
  const domain = Buffer.from('perch/account/auth-addr-v1').toString('hex');
  const bound = await sha256(`${domain} ${'aa'.repeat(32)} ${'bb'.repeat(32)}`);
  const ruleIds = '00000010 00000001 00000001 00000003 00000005';
  const expected = await sha256(`${bound.toString('hex')} ${ruleIds}`);

  expect(Buffer.from(perchDigest(account, 5, signaturePayload))).toEqual(expected);
});

test('names the digest in the audience that GitHub signs', () => {
  const audience = releaseAudience(new Uint8Array(32).fill(0x0a));
  expect(audience).toBe(`nilkey:release:v1:${'0a'.repeat(32)}`);
  expect(audience).toHaveLength(82);
});
