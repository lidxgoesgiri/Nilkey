import { Keypair, type rpc } from '@stellar/stellar-sdk';
import { NilkeyError } from './errors.ts';
import { accountOf, sleep } from './node.ts';

const FRIENDBOT = 'https://friendbot.stellar.org/';
const MAX_TRIES = 5;

/** Makes an account on testnet that can pay for transactions. */
export async function testnetFeePayer(node: rpc.Server): Promise<Keypair> {
  const feePayer = Keypair.random();
  const url = `${FRIENDBOT}?addr=${feePayer.publicKey()}`;
  for (let tries = 1; ; tries++) {
    // The ledger tells whether this worked. Friendbot also refuses an account that exists already.
    await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    if (await accountOf(node, feePayer)) return feePayer;
    if (tries === MAX_TRIES) {
      const message = 'Friendbot did not fund a fee payer. Testnet may be busy, so try again later';
      throw new NilkeyError('fee_payer_unfunded', 'prepare', message);
    }
    await sleep(2 ** (tries - 1) * 1_000);
  }
}
