/**
 * The 21 checks in the order of the contract: line and column of the hole in the ticket, name,
 * error code. The codes are those of docs/protocol.md.
 */
export const CHECKS = [
  [4, 5, 'Call hash', 4001],
  [5, 4, 'Release rule', 4002],
  [5, 3, 'Token size', 4003],
  [5, 2, 'Token format', 4004],
  [4, 1, 'Algorithm', 4005],
  [3, 1, 'Known key', 4006],
  [2, 1, "GitHub's signature", 4007],
  [1, 2, 'Claims', 4004],
  [1, 3, 'Issuer', 4008],
  [1, 4, 'This exact call', 4009],
  [2, 5, 'Repository', 4010],
  [3, 5, 'Repository owner', 4011],
  [3, 6, 'Environment', 4012],
  [3, 7, 'Workflow file', 4013],
  [3, 8, 'Workflow commit', 4014],
  [3, 9, 'Branch or tag', 4015],
  [3, 10, 'Event', 4016],
  [3, 11, 'First attempt', 4017],
  [4, 9, "GitHub's runner", 4018],
  [4, 11, 'Not too early', 4019],
  [5, 11, 'Not expired', 4020],
] as const;

/** 0: not checked. 21: all passed. Or the number of the check that stopped the call. */
export type State = 0 | 21 | { refused: number };

export const nameOf = (check: number) => CHECKS[check - 1]?.[2] ?? '';

/** The number of the check that stopped, or 0 when the code does not name exactly one. */
export const checkOf = (code: number) => {
  const first = CHECKS.findIndex(([, , , c]) => c === code);
  return first === CHECKS.findLastIndex(([, , , c]) => c === code) ? first + 1 : 0;
};
