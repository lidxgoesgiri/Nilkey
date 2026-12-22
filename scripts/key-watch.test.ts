import { expect, test } from 'vitest';
import { type KeySet, keyStep } from './testnet.ts';

const key = (name: string) => ({ kid_hash: name, modulus: name });
const [a, b, c] = [key('a'), key('b'), key('c')];
const active: KeySet = {
  ...{ generation: 1, keys: [a, b], pending_keys: null, activates_at: null },
  ...{ rotation: '01', activation_delay: '600' },
};
const waiting: KeySet = { ...active, pending_keys: [b, c], activates_at: '1000' };

test.each([
  ['does nothing with the keys of GitHub', active, [a, b], 1000, 'up-to-date'],
  ['proposes a new key', active, [a, b, c], 1000, 'propose'],
  ['waits after a proposal', waiting, [b, c], 999, 'wait'],
  ['activates the keys that waited', waiting, [b, c], 1000, 'activate'],
  // A set that GitHub no longer publishes could refuse GitHub's next token.
  ['replaces waiting keys that changed again', waiting, [a, b, c], 1000, 'propose'],
  ['withdraws waiting keys when the active ones are back', waiting, [a, b], 1000, 'propose'],
])('%s', (_, set, published, now, step) => {
  expect(keyStep(set, published, now)).toBe(step);
});
