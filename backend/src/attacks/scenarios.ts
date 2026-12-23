import { createSign, generateKeyPairSync } from 'node:crypto';
import otherBranch from '../../../evidence/testnet/other-branch.json' with { type: 'json' };
import otherRepository from '../../../evidence/testnet/other-repository.json' with { type: 'json' };
import otherWorkflow from '../../../evidence/testnet/other-workflow.json' with { type: 'json' };
import accepted from '../../../evidence/testnet/release-3.json' with { type: 'json' };
import rerun from '../../../evidence/testnet/rerun.json' with { type: 'json' };
import otherEnvironment from '../../../testdata/tokens/github.json' with { type: 'json' };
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
  runUrl: string;
  attempt: () => Attempt;
}

const demoIdentity = Buffer.from(deployment.rules.demo_account.identity, 'hex');

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());

/** A token as GitHub issued it, shown for the rule of the demo account. */
const issued = (digest: string, [header = '', payload = '', signature = '']: string[]) => {
  const { repository, run_id } = decode(payload);
  const attempt = {
    hash: Buffer.from(digest, 'hex'),
    identity: demoIdentity,
    token: `${header}.${payload}.${signature}`,
  };
  return {
    source: 'github' as const,
    runUrl: `https://github.com/${repository}/actions/runs/${run_id}`,
    attempt: () => attempt,
  };
};

/** What the action writes down about a run. */
interface Recording {
  digest: string;
  token: { header: string; payload: string; signature: string };
}

const recorded = ({ digest, token }: Recording) =>
  issued(digest, [token.header, token.payload, token.signature]);

const released = recorded(accepted);
const { header, payload: claims, signature } = accepted.token;

const derived = (makeToken: () => string) => ({
  source: 'derived' as const,
  runUrl: released.runUrl,
  attempt: () => ({ ...released.attempt(), token: makeToken() }),
});

const edit = (part: string, changes: object) =>
  Buffer.from(JSON.stringify({ ...decode(part), ...changes })).toString('base64url');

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
    id: 'other-repository',
    title: 'Another repository',
    description: 'A token GitHub issued to a repository that tries to upgrade our contract.',
    code: 4010,
    ...recorded(otherRepository),
  },
  {
    id: 'other-environment',
    title: 'Another environment',
    description: 'A token GitHub issued to this repository, for a job outside the environment.',
    code: 4012,
    ...issued(otherEnvironment.hash, otherEnvironment.token),
  },
  {
    id: 'other-workflow',
    title: 'Another workflow',
    description: 'A token GitHub issued in the right environment, but to another workflow file.',
    code: 4013,
    ...recorded(otherWorkflow),
  },
  {
    id: 'other-branch',
    title: 'Another branch',
    description: 'A token GitHub issued to the right workflow, started from another branch.',
    code: 4015,
    ...recorded(otherBranch),
  },
  {
    id: 'rerun',
    title: 'Second attempt',
    description: 'A token GitHub issued when somebody ran a finished release again.',
    code: 4017,
    ...recorded(rerun),
  },
  {
    id: 'retarget',
    title: 'Approval for another call',
    description: 'The token of a real release, used to approve a different call.',
    code: 4009,
    ...released,
    attempt: () => ({ ...released.attempt(), hash: Buffer.alloc(32, 1) }),
  },
  {
    id: 'replay',
    title: 'Replay',
    description: 'The token of a real release, used for the same call once more.',
    code: 4020,
    ...released,
  },
];
