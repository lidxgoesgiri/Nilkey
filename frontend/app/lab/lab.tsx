'use client';

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { CheckList } from '@/components/checks';
import { Icon } from '@/components/icon';
import { FactTable, Value } from '@/components/parts';
import { type Row, rowsOf, Ticket } from '@/components/ticket';
import { LATE, Trouble } from '@/components/trouble';
import { type Attack, type AttackRun, ask, type Problem } from '@/lib/api';
import { checkOf, type State } from '@/lib/checks';
import { time } from '@/lib/format';
import { calm, useMedia, useRetry } from '@/lib/hooks';
import { inExplorer } from '@/lib/site';
import { factsOf } from '@/lib/token';
import { vars } from '@/lib/vars';
import { TokenView } from './token-view';
import { differenceOf, type Rule, Verdict } from './verdict';

type Phase =
  /** `left`: what the ticket showed when another attack was picked. */
  | { is: 'idle'; left?: { rows: Row[]; refused: boolean } }
  | { is: 'busy'; late?: boolean }
  | { is: 'done'; run: AttackRun; reused: boolean }
  | { is: 'failed'; problem: Problem };

const WIDE = '(min-width: 1100px)';
const LABELS: Record<Phase['is'], string> = {
  idle: 'Run attack',
  busy: 'Asking the contract…',
  done: 'Run again',
  failed: 'Try again',
};

/** Every label is in the button, so it keeps its width. */
const Go = ({ phase, onClick }: { phase: Phase; onClick: () => void }) => (
  <button
    type="button"
    className="nk-btn"
    aria-disabled={phase.is === 'busy' || (phase.is === 'failed' && !!phase.problem.until)}
    aria-busy={phase.is === 'busy'}
    onClick={onClick}
  >
    {Object.entries(LABELS).map(([is, label]) => (
      <span key={is} aria-hidden={is === phase.is ? undefined : true}>
        {label}
      </span>
    ))}
  </button>
);

const never = () => () => {};
const linked = () => new URLSearchParams(location.search).get('attack');

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** On a phone the stage is below the button. Resolves when it is on screen, so nobody misses the answer. */
async function show(stage: HTMLElement) {
  if (matchMedia(WIDE).matches) return;
  const before = scrollY;
  const end = new Promise((done) => addEventListener('scrollend', done, { once: true }));
  stage.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' });
  await wait(100);
  // It was there already, or it jumped: no need to wait. Older Safari does not say when a scroll ends.
  if (!calm() && scrollY !== before) await Promise.race([end, wait(1200)]);
}

type Props = {
  attacks: Attack[];
  rule: Rule;
  /** The run of our recorded release. One attack uses its token again. */
  recordedRun: string;
  children: ReactNode;
};

export function Lab({ attacks, rule, recordedRun, children }: Props) {
  const [picked, pick] = useState<string>();
  const link = useSyncExternalStore(never, linked, () => null);
  const find = (id: string | null | undefined) => attacks.find((one) => one.id === id);
  const attack = find(picked) ?? find(link) ?? (find('other-environment') as Attack);
  const [phase, go] = useState<Phase>({ is: 'idle' });
  const wide = useMedia(WIDE, true);
  const stage = useRef<HTMLElement>(null);
  const seen = useRef<Record<string, string>>({});

  const asking = phase.is === 'busy' && !phase.late;
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => go({ is: 'busy', late: true }), 5000);
    return () => clearTimeout(timer);
  }, [asking]);

  // After the countdown the button works again. Without a connection there is nothing to press.
  useRetry(
    phase.is === 'failed' ? phase.problem : undefined,
    useCallback(
      () =>
        go((now) =>
          now.is === 'failed' && now.problem.until
            ? { is: 'failed', problem: { ...now.problem, until: undefined } }
            : { is: 'idle' },
        ),
      [],
    ),
  );

  const send = async () => {
    if (phase.is === 'busy' || (phase.is === 'failed' && phase.problem.until)) return;
    const { id } = attack;
    pick(id);
    go({ is: 'busy' });
    const shown = stage.current && show(stage.current);
    const { data: run, problem } = await ask<AttackRun>(`/attacks/${id}/runs`, { method: 'POST' });
    await shown;
    if (!run) return go({ is: 'failed', problem });
    go({ is: 'done', run, reused: seen.current[id] === run.ran_at });
    seen.current[id] = run.ran_at;
  };

  const busy = phase.is === 'busy';
  const run = phase.is === 'done' ? phase.run : undefined;
  const { token } = run?.input ?? attack.input;
  const rows = rowsOf(factsOf(token.claims));
  const refused = run?.outcome === 'rejected' && run.error ? checkOf(run.error.code) : 0;
  const state: State = refused ? { refused } : run?.outcome === 'accepted' ? 21 : 0;
  const expected = run?.outcome === 'rejected' && run.matches_expected;
  const difference = expected ? differenceOf(run, rule) : undefined;
  const judging = run ? 'is-judging' : '';

  const choose = (id: string) => {
    pick(id);
    go({ is: 'idle', left: { rows, refused: run?.outcome === 'rejected' } });
  };
  const left = phase.is === 'idle' ? phase.left : undefined;
  const marks = Object.fromEntries(
    rows.map(([name, value], i) => [
      name,
      left && left.rows[i]?.[1] !== value
        ? 'is-new'
        : name === difference?.fact
          ? 'is-wrong'
          : undefined,
    ]),
  );

  const list = (title: string, from: number, to: number) => (
    <div>
      {title && <h3 className="nk-small">{title}</h3>}
      <CheckList state={state} running={busy} from={from} to={to} />
    </div>
  );
  const checks = (
    <div className="cols">
      {list('Token', 1, 6)}
      {list('', 7, 12)}
      {list('Run', 13, 18)}
      {list('Runner and time', 19, 21)}
    </div>
  );

  return (
    <>
      <div className="desk">
        <fieldset className="nk-pick" disabled={busy}>
          <legend className="nk-small">Attack</legend>
          {attacks.map(({ id, title, description }) => (
            <label key={id}>
              <input
                type="radio"
                name="attack"
                value={id}
                checked={id === attack.id}
                onChange={() => choose(id)}
              />
              <b>{title}</b>
              <span>{description}</span>
            </label>
          ))}
        </fieldset>
        <div className="nk-pick-s">
          <label className="nk-small" htmlFor="attack">
            Attack
          </label>
          <div className="box">
            <select
              id="attack"
              value={attack.id}
              disabled={busy}
              onChange={(event) => choose(event.target.value)}
            >
              {attacks.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" />
          </div>
          <p className="nk-small nk-muted">{attack.description}</p>
          <Go phase={phase} onClick={send} />
        </div>
        <section ref={stage} className="stage nk-f-blue" aria-label="Answer of the contract">
          <Ticket
            key={attack.id}
            rows={rows}
            state={state}
            marks={marks}
            className={`is-auto ${judging} ${asking ? 'is-asking' : ''} ${
              run?.outcome === 'rejected' ? 'is-back' : ''
            } ${left?.refused ? 'is-home' : ''}`}
          />
          <div className="under">
            {/* What went wrong is an alert already */}
            <div
              className={`verdict ${judging} ${phase.is === 'idle' || busy ? 'is-idle' : ''}`}
              role={phase.is === 'failed' || (run && !expected) ? undefined : 'status'}
              style={vars({ '--n': refused || 2 })}
            >
              {phase.is === 'idle' && (
                <p>Not checked yet. Run the attack to see where the contract stops.</p>
              )}
              {phase.is === 'busy' && phase.late && <p className="late">{LATE}</p>}
              {phase.is === 'failed' && <Trouble problem={phase.problem} />}
              {run && <Verdict run={run} expected={attack.expected} difference={difference} />}
            </div>
            <Go phase={phase} onClick={send} />
          </div>
        </section>
      </div>
      <div className="more">
        <section className={`checks ${judging}`} style={vars({ '--n': refused || 2 })}>
          {wide ? (
            <>
              <h2 className="nk-heading">21 checks</h2>
              {checks}
            </>
          ) : (
            <details className="nk-fold">
              <summary>
                <h2>21 checks</h2>
                <Icon name="chevron-down" />
              </summary>
              <div className="in">{checks}</div>
            </details>
          )}
        </section>
        {phase.is === 'done' && (
          <Answer run={phase.run} reused={phase.reused} attack={attack} recordedRun={recordedRun} />
        )}
        <TokenView token={token} />
        {children}
      </div>
    </>
  );
}

type AnswerProps = { run: AttackRun; reused: boolean; attack: Attack; recordedRun: string };

function Answer({ run, reused, attack, recordedRun }: AnswerProps) {
  const origin = [
    attack.token_source === 'github'
      ? 'GitHub issued this token as it is.'
      : 'We changed a real token for this attack.',
    attack.id === 'other-workflow' &&
      run.input.token.claims.run_id === recordedRun &&
      'It is the token of our recorded release. The rule named this workflow then.',
  ];
  return (
    <section className="answer" aria-label="Facts of this answer">
      <FactTable
        side
        rows={[
          ...(run.error ? [['Reason', run.error.message] as [string, string]] : []),
          ['Token', origin.filter(Boolean).join(' ')],
        ]}
      />
      <FactTable
        side
        rows={[
          ['Ledger', run.ledger],
          [
            'Checked at',
            <>
              {time(run.ran_at)}
              {reused && (
                <>
                  <br />
                  <span className="nk-small nk-muted">
                    The server reuses an answer for 30 seconds.
                  </span>
                </>
              )}
            </>,
          ],
          [
            'Contract',
            <Value key="contract" what="contract address" url={inExplorer(run.verifier)}>
              {run.verifier}
            </Value>,
          ],
        ]}
      />
    </section>
  );
}
