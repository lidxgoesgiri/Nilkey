/**
 * Shows on testnet that the contract refuses attacks, and checks the newest release again.
 * It sends no transaction, so it needs no account and no keys.
 *
 *   npm run demo
 */
import { xdr } from '@stellar/stellar-sdk';
import { runScenario } from '../backend/src/attacks/run.ts';
import { scenarios } from '../backend/src/attacks/scenarios.ts';
import deployment from '../contracts/deployments/testnet.json' with { type: 'json' };
import { ask } from '../sdk/src/node.ts';
import recorded from '../testdata/releases/github.json' with { type: 'json' };
import { checkRelease, report } from './check.ts';
import { newestRelease, node, read } from './testnet.ts';

const { verifier, demo_account, demo_app } = deployment.contracts;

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

const which = newest
  ? 'The newest release on testnet'
  : 'A recorded release, because the node has none from the last 7 days';
console.log(`\n${which}, checked without the contracts`);
const { claims } = await checkRelease(release);
if (newest) {
  const answer = (await read(demo_app.id, 'release')) as { run_id: string; commit: string };
  const isSame = answer.run_id === claims.run_id && answer.commit === claims.sha;
  report(isSame, 'contract', 'The contract names the same run and commit');
}
console.log(`\nhttps://stellar.expert/explorer/testnet/tx/${release.txHash}`);
