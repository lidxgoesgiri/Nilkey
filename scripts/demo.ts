/**
 * Shows on testnet that the contract refuses attacks, and checks a real release again.
 * It sends no transaction, so it needs no account and no keys.
 *
 *   npm run demo
 */
import { fetchIssuerKeys, inspectRelease } from '@nilkey/sdk';
import { xdr } from '@stellar/stellar-sdk';
import { runScenario } from '../backend/src/attacks/run.ts';
import { scenarios } from '../backend/src/attacks/scenarios.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { ask } from '../sdk/src/node.ts';
import release from '../testdata/releases/github.json' with { type: 'json' };
import { type KeySet, node, passphrase, read } from './testnet.ts';

const { verifier, lab_verifier } = deployment.contracts;

function report(passed: boolean, subject: string, result: string) {
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${subject.padEnd(28)}${result}`);
  if (!passed) process.exitCode = 1;
}

console.log(`Attacks on the contract that checks tokens, ${verifier.id}\n`);
const runs = await Promise.all(scenarios.map((scenario) => runScenario(node, scenario)));
for (const [index, { outcome, error, matches_expected }] of runs.entries()) {
  const answer = error ? `${outcome} ${error.code} ${error.name}` : outcome;
  report(matches_expected, scenarios[index]?.title ?? '', answer);
}

const scVal = (part: string) => xdr.ScVal.fromXdr(part, 'base64');
const bytes = (part: string) => Buffer.from(part, 'hex');
const published = await fetchIssuerKeys();
// GitHub replaces its keys now and then. This contract never does, so it keeps a copy of the old one.
const { keys } = (await read(lab_verifier.id, 'key_set')) as KeySet;
const copies = keys.map((key) => ({ kidHash: bytes(key.kid_hash), modulus: bytes(key.modulus) }));
const { claims, keyId, checks } = await inspectRelease({
  passphrase,
  envelope: release.envelope,
  event: { topic: release.event.topic.map(scVal), value: scVal(release.event.value) },
  closedAt: release.closed_at,
  issuerKeys: [...published, ...copies],
});

const run = `https://github.com/${claims.repository}/actions/runs/${claims.run_id}`;
console.log(`\nThe release of ${run}, checked without the contracts\n`);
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
const found = await ask(() => node.getTransaction(release.tx_hash), 'prepare');
if (found.status === 'NOT_FOUND') {
  console.log(
    `       transaction                 The node forgets after 7 days. See the explorer.`,
  );
} else {
  const isSame = found.envelopeXdr.toXdr('base64') === release.envelope;
  report(isSame, 'transaction', `Testnet has it in ledger ${found.ledger}`);
}
console.log(`\nhttps://stellar.expert/explorer/testnet/tx/${release.tx_hash}`);
