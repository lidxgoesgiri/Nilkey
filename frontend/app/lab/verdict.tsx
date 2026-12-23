import { Named, Notice } from '@/components/parts';
import { type differenceOf, oddOf, REPORT, type Side } from '@/lib/answer';
import type { Attack, AttackRun } from '@/lib/api';
import { checkOf } from '@/lib/checks';

/** Here each side of the difference is a line of its own. */
const asLine = ([words, value]: Side): Side => [words[0]?.toUpperCase() + words.slice(1), value];

type Props = {
  run: AttackRun;
  expected: Attack['expected'];
  difference?: ReturnType<typeof differenceOf>;
};

/** The answer of the contract in words. */
export function Verdict({ run, expected, difference }: Props) {
  const odd = oddOf(run, expected);
  if (odd || !run.error)
    return (
      <Notice kind="fail" title={odd?.[0] ?? ''}>
        {odd?.[1]} {REPORT}
      </Notice>
    );
  return (
    <>
      <h2 className="nk-heading">Refused at check {checkOf(run.error.code)} of 21.</h2>
      <p>
        {run.error.code} {run.error.name}
      </p>
      {difference && (
        <dl className="cmp">
          <dt>This token has</dt>
          <dd>
            <Named of={asLine(difference.has)} />
          </dd>
          <dt>The contract wants</dt>
          <dd>
            <Named of={asLine(difference.wants)} />
          </dd>
        </dl>
      )}
    </>
  );
}
