/** What a token of GitHub says. The four named claims are on the ticket. */
export type Claims = {
  repository: string;
  job_workflow_ref: string;
  environment: string;
  aud: string;
  [claim: string]: string | number;
};

/** The text of one part of a token (base64url). */
const decode = (part: string) => atob(part.replaceAll('-', '+').replaceAll('_', '/'));

/** The signed token that a transaction carries: header.claims.signature, in one piece. */
export function tokenIn(envelope: string) {
  const token = atob(envelope).match(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/);
  if (!token?.[1]) throw new Error('This transaction carries no token.');
  return { raw: token[0], claims: JSON.parse(decode(token[1])) as Claims };
}

/** The four facts of a ticket. `aud` ends with the hash of the one call that the run approves. */
export const factsOf = (claims: Claims) => ({
  repository: claims.repository,
  workflow: claims.job_workflow_ref.replace(/^[^@]*\/|@.*$/g, ''),
  environment: claims.environment,
  hash: claims.aud.slice(-64),
});
export type Facts = ReturnType<typeof factsOf>;
