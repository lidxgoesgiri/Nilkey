import attacks from '@/data/attacks.json';
import network from '@/data/network.json';
import recorded from '@/data/recorded.json';
import { factsOf, tokenIn } from './token';

/** The release that we recorded, with the token inside its transaction. Only for the server. */
const token = tokenIn(recorded.record.envelope);
export const RECORDED = { release: recorded, ...token, facts: factsOf(token.claims) };

export { attacks as ATTACKS, network as NETWORK };
export function attack(id: string) {
  const found = attacks.find((one) => one.id === id);
  if (!found) throw new Error(`data/attacks.json has no ${id}.`);
  return found;
}
