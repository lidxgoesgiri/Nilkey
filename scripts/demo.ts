/**
 * Shows on testnet that the contract refuses attacks, and checks the newest release again.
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
import recorded from '../testdata/releases/github.json' with { type: 'json' };
import { type KeySet, newestRelease, node, passphrase, read } from './testnet.ts';

const { verifier, lab_verifier, demo_account, demo_app } = deployment.contracts;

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

/** The newest release of the demo contract, as the node has it. */
async function fromNode() {
  const event = await newestRelease(demo_account.id);
  if (!event) return undefined;
  const sent = await ask(() => node.getTransaction(event.txHash), 'prepare');
  if (sent.status !== 'SUCCESS') return undefined;
  const closedAt = Date.parse(event.ledgerClosedAt) / 1000;
  return { txHash: event.txHash, envelope: sent.envelopeXdr, event, closedAt };
}

const scVal = (part: string) => xdr.ScVal.fromXdr(part, 'base64');
const recording = () => ({
  txHash: recorded.tx_hash,
  envelope: recorded.envelope,
  event: { topic: recorded.event.topic.map(scVal), value: scVal(recorded.event.value) },
  closedAt: recorded.closed_at,
});

const newest = await fromNode();
const release = newest ?? recording();
const bytes = (part: string) => Buffer.from(part, 'hex');
const published = await fetchIssuerKeys();
// GitHub replaces its keys now and then. This contract never does, so it keeps a copy of the old one.
const { keys } = (await read(lab_verifier.id, 'key_set')) as KeySet;
const copies = keys.map((key) => ({ kidHash: bytes(key.kid_hash), modulus: bytes(key.modulus) }));
const issuerKeys = [...published, ...copies];
const { claims, keyId, checks } = await inspectRelease({ ...release, passphrase, issuerKeys });

const which = newest
  ? 'The newest release on testnet'
  : 'A recorded release, because the node has none from the last 7 days';
console.log(`\n${which}, checked without the contracts`);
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
if (newest) {
  const answer = (await read(demo_app.id, 'release')) as { run_id: string; commit: string };
  const isSame = answer.run_id === claims.run_id && answer.commit === claims.sha;
  report(isSame, 'contract', 'The contract names the same run and commit');
}
console.log(`\nhttps://stellar.expert/explorer/testnet/tx/${release.txHash}`);
