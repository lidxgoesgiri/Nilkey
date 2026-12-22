import attacks from '@/data/attacks.json';
import network from '@/data/network.json';
import recorded from '@/data/recorded.json';
import { factsOf, tokenIn } from './token';

/** The release that we recorded, with the token inside its transaction. Only for the server. */
const token = tokenIn(recorded.record.envelope);
export const RECORDED = { release: recorded, ...token, facts: factsOf(token.claims) };

/** The recording may be older than the contracts in use. Every page that shows it then says so. */
export const EARLIER = !Object.values(network.contracts).some(
  (contract) => contract.id === recorded.call.contract,
);
export const EARLIER_TEXT =
  'It ran on an earlier deployment of our contracts. The Lab uses the current one.';

export { attacks as ATTACKS, network as NETWORK };
export function attack(id: string) {
  const found = attacks.find((one) => one.id === id);
  if (!found) throw new Error(`data/attacks.json has no ${id}.`);
  return found;
}
