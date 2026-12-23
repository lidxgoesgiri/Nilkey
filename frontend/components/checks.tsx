import { CHECKS, type State } from '@/lib/checks';
import { vars } from '@/lib/vars';
import { Icon, type IconName } from './icon';

type Kind = 'passed' | 'refused' | 'running' | 'none';
const WORDS: Record<Kind, [IconName, string]> = {
  passed: ['check', 'Passed'],
  refused: ['x', 'Refused'],
  running: ['dot', 'Running'],
  none: ['small', 'Not checked'],
};

type Props = {
  state?: State;
  /** The first check is being asked. */
  running?: boolean;
  className?: string;
  /** Adds the word that a check had before, for a scene in which it changes. */
  before?: boolean;
  /** Only these checks. */
  from?: number;
  to?: number;
};

export function CheckList({
  state = 0,
  running,
  className = '',
  before,
  from = 1,
  to = CHECKS.length,
}: Props) {
  const refused = typeof state === 'object' ? state.refused : 0;
  const passed = typeof state === 'object' ? state.refused - 1 : state;
  const kindOf = (n: number): Kind =>
    running && n === 1 ? 'running' : n === refused ? 'refused' : n <= passed ? 'passed' : 'none';
  return (
    <ol className={`nk-checks ${className}`} start={from}>
      {CHECKS.slice(from - 1, to).map(([, , name], at) => {
        const i = from - 1 + at;
        const kind = kindOf(i + 1);
        // Groups of lines: before check 13 and check 19
        const first = i === 12 || i === 18 ? ' is-first' : '';
        return (
          <li key={name} className={`is-${kind}${first}`} style={vars({ '--i': i })}>
            <span className="n">{i + 1}</span>
            <span className="t" data-n={i + 1}>
              {name}
            </span>
            {before && kind !== 'none' && (
              <span className="s w" aria-hidden="true">
                <Icon name="small" size={14} />
                Not checked
              </span>
            )}
            <span className="s">
              <Icon name={WORDS[kind][0]} size={14} />
              {WORDS[kind][1]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
