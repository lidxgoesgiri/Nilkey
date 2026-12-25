import { readFileSync } from 'node:fs';
import { xdr } from '@stellar/stellar-sdk';
import { address, rule, simulated } from './fake-node.ts';

// A recorded release for tests. The contract tests accept its authorization.

export const { release: vector } = JSON.parse(
  readFileSync(new URL('../../testdata/vectors.json', import.meta.url), 'utf8'),
);
const { unsigned, token } = vector.authorizations[1];
export const jwt: string = token.join('.');
export const identity = Buffer.from(vector.identity, 'hex');
export const authorization = () => xdr.SorobanAuthorizationEntry.fromXdr(unsigned, 'hex');
/** Of a person, for the same release. */
export const approval = () =>
  xdr.SorobanAuthorizationEntry.fromXdr(vector.approved.approval, 'hex');

const { scvSymbol, scvVec, scvBytes, scvVoid } = xdr.ScVal;
export const workflow = scvVec([
  scvSymbol('External'),
  address(vector.verifier),
  scvBytes(identity),
]);
/** A person whose approval the rule wants besides the token of the workflow. */
export const approver = scvVec([scvSymbol('Delegated'), address(vector.approved.approver)]);

/** The answers of a node that lets the release pass. */
export const accepting = {
  rule: (): unknown => simulated(rule(workflow)),
  record: (): unknown => simulated(scvVoid(), [authorization()]),
};
