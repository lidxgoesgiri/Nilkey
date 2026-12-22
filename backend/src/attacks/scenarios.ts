import { createSign, generateKeyPairSync } from 'node:crypto';
import accepted from '../../../testdata/tokens/accepted.json' with { type: 'json' };
import otherEnvironment from '../../../testdata/tokens/github.json' with { type: 'json' };
import otherWorkflow from '../../../testdata/tokens/other-workflow.json' with { type: 'json' };
import { deployment } from '../platform/chain.ts';

/** What somebody shows to the verifier: a token, and the hash and the workflow it should be for. */
export interface Attempt {
  hash: Uint8Array;
  identity: Uint8Array;
  token: string;
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  /** The contract error that has to stop it. */
  code: number;
  /** `github` when the token is exactly as GitHub issued it, `derived` when we changed it. */
  source: 'github' | 'derived';
  /** The workflow run that the token, or the one it was made from, comes from. */
  runId: string;
  attempt: () => Attempt;
}

const demoIdentity = Buffer.from(deployment.rules.demo_account.identity, 'hex');

interface Recording {
  run_id: string;
  hash: string;
  token: string[];
}

/** A token that GitHub issued to a run which the rule of the demo account does not accept. */
const elsewhere = ({ run_id, hash, token }: Recording) => ({
  source: 'github' as const,
  runId: run_id,
  attempt: () => ({
    hash: Buffer.from(hash, 'hex'),
    identity: demoIdentity,
    token: token.join('.'),
  }),
});

const [header = '', claims = '', signature = ''] = accepted.token;
const released = {
  hash: Buffer.from(accepted.hash, 'hex'),
  identity: Buffer.from(accepted.identity, 'hex'),
  token: accepted.token.join('.'),
};

const derived = (makeToken: () => string) => ({
  source: 'derived' as const,
  runId: accepted.run_id,
  attempt: () => ({ ...released, token: makeToken() }),
});

const edit = (part: string, changes: object) => {
  const content = JSON.parse(Buffer.from(part, 'base64url').toString());
  return Buffer.from(JSON.stringify({ ...content, ...changes })).toString('base64url');
};

/** The key of the attacker. It exists only while this process runs. */
let attacker: ReturnType<typeof makeKey> | undefined;
const makeKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

function signAsAttacker(head: string) {
  attacker ??= makeKey();
  const sign = createSign('RSA-SHA256').update(`${head}.${claims}`);
  return `${head}.${claims}.${sign.sign(attacker, 'base64url')}`;
}

export const scenarios: Scenario[] = [
  {
    id: 'forged-signature',
    title: 'Forged signature',
    description: 'The token of a real release, with one bit of the signature changed.',
    code: 4007,
    ...derived(() => {
      const forged = Buffer.from(signature, 'base64url');
      forged[255] = (forged[255] ?? 0) ^ 1;
      return `${header}.${claims}.${forged.toString('base64url')}`;
    }),
  },
  {
    id: 'edited-claims',
    title: 'Edited token',
    description: 'The token of a real release, edited to name another repository.',
    code: 4007,
    ...derived(() => `${header}.${edit(claims, { repository_id: '1' })}.${signature}`),
  },
  {
    id: 'borrowed-key-id',
    title: 'Borrowed key name',
    description: "A token signed with the attacker's own key, which claims to be GitHub's key.",
    code: 4007,
    ...derived(() => signAsAttacker(header)),
  },
  {
    id: 'unknown-key',
    title: 'Unknown key',
    description: "A token signed with the attacker's own key, under its own name.",
    code: 4006,
    ...derived(() => signAsAttacker(edit(header, { kid: 'attacker' }))),
  },
  {
    id: 'alg-none',
    title: 'No signature required',
    description: 'The token of a real release, edited to say that nobody has to sign it.',
    code: 4005,
    ...derived(() => `${edit(header, { alg: 'none' })}.${claims}.${signature}`),
  },
  {
    id: 'other-environment',
    title: 'Another environment',
    description: 'A token GitHub issued to this repository, for a job outside the environment.',
    code: 4012,
    ...elsewhere(otherEnvironment),
  },
  {
    id: 'other-workflow',
    title: 'Another workflow',
    description: 'A token GitHub issued in the right environment, but to another workflow file.',
    code: 4013,
    ...elsewhere(otherWorkflow),
  },
  {
    id: 'retarget',
    title: 'Approval for another call',
    description: 'The token of a real release, used to approve a different call.',
    code: 4009,
    source: 'github',
    runId: accepted.run_id,
    attempt: () => ({ ...released, hash: Buffer.alloc(32, 1) }),
  },
  {
    id: 'replay',
    title: 'Replay',
    description: 'The token of a real release, used for the same call once more.',
    code: 4020,
    source: 'github',
    runId: accepted.run_id,
    attempt: () => released,
  },
];
