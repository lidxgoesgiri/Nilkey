import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { explainError } from './explain.ts';

/** Every error of the contracts, as their source declares it. */
const declared = [
  'oidc-verifier/src/error.rs',
  'release-policy/src/lib.rs',
  'release-account/src/lib.rs',
  'demo-app/src/lib.rs',
].flatMap((file) => {
  const source = readFileSync(new URL(`../../contracts/${file}`, import.meta.url), 'utf8');
  return [...source.matchAll(/^ {4}(\w+) = (\d{4}),$/gm)].map(
    ([, name, code]) => [Number(code), name] as const,
  );
});

test('knows every error of the contracts by its own name', () => {
  expect(declared.length).toBeGreaterThan(30);
  const explained = declared.map(([code]) => [code, explainError(code)?.name]);
  expect(explained).toEqual(declared.map(([code, name]) => [code, name]));
});

test('knows the errors of OpenZeppelin that a release can meet', () => {
  const names = [3000, 3002, 3014, 3016].map((code) => explainError(code)?.name);
  expect(names).toEqual([
    'ContextRuleNotFound',
    'UnvalidatedContext',
    'ContextRuleIdsLengthMismatch',
    'UnauthorizedSigner',
  ]);
});

test('says what went wrong and what to do about it', () => {
  expect(explainError(4017)).toEqual({
    name: 'RerunNotAllowed',
    title: 'This contract accepts only first attempts.',
    fix: 'Start a new run instead of re-running.',
  });
});

test('does not guess about codes of other contracts', () => {
  expect(explainError(1)).toBeUndefined();
});
