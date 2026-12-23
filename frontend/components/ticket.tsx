import type { CSSProperties, ReactNode, Ref } from 'react';
import { CHECKS, nameOf, type State } from '@/lib/checks';
import { short } from '@/lib/format';
import type { Facts } from '@/lib/token';
import { vars } from '@/lib/vars';

export type Row = readonly [name: string, value: ReactNode];

export const rowsOf = (facts: Facts): Row[] => [
  ['Repository', facts.repository],
  ['Workflow', facts.workflow],
  ['Environment', facts.environment],
  ['Approves', short(facts.hash)],
];

export const saidOf = (state: State) =>
  typeof state === 'object'
    ? `Stopped at check ${state.refused} of 21, ${nameOf(state.refused)}`
    : state === 21
      ? 'Passed all 21 checks'
      : 'Not checked yet';

type Props = {
  rows?: Row[];
  state?: State;
  /** is-auto: portrait on a phone. is-tall: always portrait. is-xl: large. is-mini: no text. */
  className?: string;
  /** An outline that can be drawn. */
  edge?: boolean;
  /** Classes for single facts, by name. is-wrong: the contract refused it. is-new: it comes in again. */
  marks?: Record<string, string | undefined>;
  /** For the tickets that only decorate. */
  hidden?: boolean;
  style?: CSSProperties;
  /** More on the paper, next to the facts and the key. */
  children?: ReactNode;
  ref?: Ref<HTMLDivElement>;
};

/** A token as a ticket: four facts, and a hole for each of the 21 checks. The holes form a key. */
export function Ticket({
  rows,
  state = 0,
  className = '',
  edge,
  marks,
  hidden,
  style,
  children,
  ref,
}: Props) {
  const refused = typeof state === 'object' ? state.refused : 0;
  const passed = typeof state === 'object' ? state.refused - 1 : state;
  return (
    <div
      ref={ref}
      className={`nk-ticket ${className}`}
      style={{ ...vars({ '--n': refused || 22 }), ...style }}
    >
      {edge && (
        <>
          <svg className="nk-edge nk-edge-l" viewBox="0 0 690 276" aria-hidden="true">
            <path pathLength="1" d="M655.5 0 690 34.5V276H0V0Z" />
          </svg>
          <svg
            className="nk-edge nk-edge-m"
            viewBox="0 0 335 400"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path pathLength="1" d="M318 0 335 17V400H0V0Z" />
          </svg>
        </>
      )}
      <div className="nk-sheet">
        <div className="nk-paper" />
        {rows && (
          <dl>
            {rows.map(([name, value], i) => (
              <div key={name} className={marks?.[name]} style={vars({ '--i': i })}>
                <dt>{name}</dt>
                <dd translate="no">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div
          className="nk-holes"
          {...(hidden ? { 'aria-hidden': true } : { role: 'img', 'aria-label': saidOf(state) })}
        >
          {CHECKS.map(([line, column, name], i) => (
            <i
              key={name}
              className={`nk-hole${i < passed ? ' is-passed' : i + 1 === refused ? ' is-refused' : ''}`}
              style={vars({ '--l': line, '--c': column, '--i': i })}
            />
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}

const HOLES = CHECKS.map(([line, column]) => [16 + (column - 1) * 6.8, 6.4 + (line - 1) * 6.8]);
/** A line of no length with round ends is a dot. */
const dots = (holes: number[][]) =>
  holes.map(([x, y]) => `M${x?.toFixed(1)} ${y?.toFixed(1)}h0`).join('');

/** A ticket without text as one picture, for many of them: with 21 elements each, 13 tickets doubled the time to the first picture of the page. */
export function SmallTicket({ state }: { state: State }) {
  const refused = typeof state === 'object' ? state.refused : 0;
  const passed = typeof state === 'object' ? state.refused - 1 : state;
  const [x, y] = HOLES[refused - 1] ?? [];
  return (
    <svg className="nk-small-ticket" viewBox="0 0 100 40" aria-hidden="true">
      <path className="paper" d="M0 0H95L100 5V40H0Z" />
      <path className="open" d={dots(HOLES.slice(0, passed))} />
      <path className="closed" d={dots(HOLES.slice(refused || passed))} />
      {refused > 0 && <circle className="ring" cx={x?.toFixed(1)} cy={y?.toFixed(1)} r="1.6" />}
    </svg>
  );
}
