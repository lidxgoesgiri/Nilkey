import { fetchIssuerKeys, inspectRelease, type ReleaseRecord } from '@nilkey/sdk';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { type KeySet, passphrase, read } from './testnet.ts';

/** Prints how a check ended. After a failed one, the program ends with 1. */
export function report(passed: boolean, subject: string, result: string) {
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${subject.padEnd(28)}${result}`);
  if (!passed) process.exitCode = 1;
}

/** Checks a release on testnet again, without the contracts that let it pass. */
export async function checkRelease(record: Omit<ReleaseRecord, 'passphrase' | 'issuerKeys'>) {
  const published = await fetchIssuerKeys();
  // GitHub replaces its keys now and then. This contract never does, so it keeps a copy of the old one.
  const { keys } = (await read(deployment.contracts.lab_verifier.id, 'key_set')) as KeySet;
  const bytes = (part: string) => Buffer.from(part, 'hex');
  const copies = keys.map((key) => ({ kidHash: bytes(key.kid_hash), modulus: bytes(key.modulus) }));
  const issuerKeys = [...published, ...copies];
  const release = await inspectRelease({ ...record, passphrase, issuerKeys });

  const { claims, keyId, checks } = release;
  console.log(`https://github.com/${claims.repository}/actions/runs/${claims.run_id}\n`);
  const isCurrent = published.some((key) => key.keyId === keyId);
  const meaning: Record<keyof typeof checks, string> = {
    signature: `GitHub signed the token of the run${isCurrent ? '' : ', with a key that it has replaced'}`,
    audience: 'The token is for this call and no other',
    identity: 'The run is of the workflow that may release',
    time: 'The token was valid when the ledger closed',
    call: 'The transaction made the call that the run signed',
  };
  for (const [check, passed] of Object.entries(checks)) {
    report(passed, check, meaning[check as keyof typeof checks]);
  }
  return release;
}
