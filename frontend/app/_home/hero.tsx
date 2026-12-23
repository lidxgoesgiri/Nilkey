'use client';

import { Fragment, useRef, useState } from 'react';
import { InlineScript } from '@/components/inline-script';
import { ButtonLink, ExternalLink, LabelButton, Named, Tag, TextLink } from '@/components/parts';
import { type Row, rowsOf, SmallTicket, saidOf, Ticket } from '@/components/ticket';
import { LATE, Next, TryAgain, textOf } from '@/components/trouble';
import {
  asExpected,
  differenceOf,
  oddOf,
  REPORT,
  REUSED,
  type Rule,
  type Side,
  stateOf,
} from '@/lib/answer';
import type { Attack, AttackRun } from '@/lib/api';
import { clock } from '@/lib/format';
import { calm, useLate } from '@/lib/hooks';
import { REFUSED } from '@/lib/site';
import { factsOf } from '@/lib/token';
import { vars } from '@/lib/vars';
import { type Card, RELEASE, SKIP, useAttacks } from './attacks';

type Sent = Pick<Attack, 'id' | 'title' | 'description' | 'expected'> & { rows: Row[] };
type Props = {
  /** In the order of the checks that stop them. */
  attacks: Sent[];
  rule: Rule;
  /** What we recorded: one real release. */
  release: { rows: Row[]; ledger: number; day: string; url: string };
  /** The address of the contract in the explorer. */
  verifier: string;
};

/** "This token has environment A." and "The contract wants environment B." */
function sidesOf(run: AttackRun, rule: Rule): Side[] {
  const { has, wants, fact } = differenceOf(run, rule) ?? {};
  if (!has || !wants) return [];
  if (fact === 'Repository')
    return [
      ['This token is from', has[1]],
      ['The contract wants', wants[1]],
    ];
  return [
    [`This token has ${has[0]}`, has[1]],
    [`The contract wants ${wants[0]}`, wants[1]],
  ];
}

/** A part of its own, so the five seconds start again with every request. */
const Asking = () => <p>{useLate(true) ? LATE : 'Asking the contract…'}</p>;

const At = ({ run }: { run: AttackRun }) => (
  <span className="at">{`Ledger ${run.ledger}, ${clock(run.ran_at)}`}</span>
);

type FaceProps = { card: Card; attack?: Sent; rule: Rule; release: Props['release'] };

/** The ticket in the big place, with the number of its holes and the word of the contract. */
function Face({ card, attack, rule, release }: FaceProps) {
  const { look, gap, run, problem } = card;
  const asking = look === 'is-asking';
  const state = attack ? stateOf(run) : asking ? 0 : 21;
  const odd = run && attack && oddOf(run, attack.expected);
  const fact = run && !odd ? differenceOf(run, rule)?.fact : undefined;
  return (
    <Ticket
      edge
      rows={run ? rowsOf(factsOf(run.input.token.claims)) : (attack ?? release).rows}
      state={state}
      marks={fact ? { [fact]: 'is-wrong' } : undefined}
      className={`${look} ${typeof state === 'object' ? 'is-stopped' : ''}`}
      style={vars({ '--gap': `${gap}ms` })}
    >
      <div className={`num ${state ? '' : 'is-none'}`} aria-hidden="true">
        <b />
        <span>of 21</span>
      </div>
      {/* A new element for each look: React cannot change a text that the browser has translated */}
      <div key={look} className="word">
        {problem ? (
          <p>
            <strong>{textOf(problem.kind)[0]}</strong> <Next problem={problem} />
          </p>
        ) : odd ? (
          <p>
            <strong>{odd[0]}</strong> {odd[1]}
          </p>
        ) : asking ? (
          attack && <Asking />
        ) : (
          <>
            <b>{run ? 'Refused' : 'Upgraded'}</b>{' '}
            <span>
              {run ? `${run.error?.code} ${run.error?.name}` : `Ledger ${release.ledger}`}
            </span>
          </>
        )}
      </div>
    </Ticket>
  );
}

/** The first screen. The 12 attacks of the Lab run in it by themselves, once in a visit. */
export function Hero({ attacks, rule, release, verifier }: Props) {
  const hero = useRef<HTMLElement>(null);
  const { cards, runs, tally, opening, play, runAll, stop } = useAttacks(attacks, hero);
  const { key, id, look, run, problem } = cards.at(-1) as Card;
  const find = (one: string) => attacks.find((attack) => attack.id === one);
  const attack = find(id);
  const odd = run && attack && oddOf(run, attack.expected);
  const done = attacks.every((one) => asExpected(runs[one.id]));
  const [asked, setAsked] = useState(false);

  /** A press can come from below the big place, or above it. */
  const press = (then: () => void) => {
    setAsked(true);
    then();
    hero.current
      ?.querySelector('.show')
      ?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'nearest' });
  };

  const text = !attack
    ? done
      ? `All ${attacks.length} attacks were refused. This real release passed all 21 checks. Pick an attack to see why.`
      : 'This approval passed all 21 checks, so the contract changed.'
    : run && !odd
      ? sidesOf(run, rule).map((side, i) => (
          <Fragment key={side[0]}>
            {i > 0 && ' '}
            <Named of={side} />.
          </Fragment>
        ))
      : (odd && REPORT) || attack.description;
  const sending = tally?.reused
    ? REUSED
    : `Sending ${attacks.length} attacks to the contract on testnet.`;

  return (
    // The script takes a class away before React comes
    <section
      ref={hero}
      className={`hero nk-f-blue ${opening ? 'is-opening' : ''}`}
      data-bar="blue"
      suppressHydrationWarning
    >
      <InlineScript>{SKIP}</InlineScript>
      <div className="nk-wrap is-wide">
        <h1 className="nk-display">
          <span>Upgrade your contract</span> <span>without a stored key.</span>
        </h1>
        <div className="say">
          <p className="nk-lead">
            GitHub signs one approval for one exact call. A{' '}
            <a href={verifier} target="_blank" rel="noreferrer">
              contract on Stellar
            </a>{' '}
            runs 21 checks on it before anything changes.
          </p>
          <div className="acts">
            <ButtonLink href="/install">Plan your install</ButtonLink>
            <LabelButton
              className="nk-btn nk-btn2 all"
              labels={[`Run ${attacks.length} attacks`, 'Stop', 'Run them again']}
              now={tally ? 1 : done ? 2 : 0}
              onClick={() => (tally ? stop() : press(runAll))}
            />
          </div>
        </div>
        <div className="show">
          {cards.map((card) => (
            <Face key={card.key} card={card} attack={find(card.id)} rule={rule} release={release} />
          ))}
        </div>
        <div className="line">
          <Tag>{attack || tally ? 'Simulated, no transaction' : `Recorded, ${release.day}`}</Tag>
          {tally ? (
            <>
              <p key="all">{`${sending} ${tally.refused} refused so far.`}</p>
              {tally.last && <At run={tally.last} />}
            </>
          ) : (
            <>
              <p key={`${key}${look}`}>{text}</p>
              {!attack && <ExternalLink href={release.url}>Open in explorer</ExternalLink>}
              {run && (
                <span className="by">
                  <At run={run} />
                  {id === 'other-workflow' ? (
                    <ExternalLink href={REFUSED}>See it refused on the chain</ExternalLink>
                  ) : (
                    <TextLink href={`/lab?attack=${id}`}>See all 21 checks</TextLink>
                  )}
                </span>
              )}
              {/* The other two go on by themselves */}
              {problem && !problem.until && problem.kind !== 'offline' && (
                <TryAgain again={() => play(id)} />
              )}
            </>
          )}
        </div>
        <ul className="deck" aria-label={`${attacks.length} attacks and one real release`}>
          {[...attacks, { id: RELEASE, title: 'Recorded release' }].map((one, k) => {
            const state = one.id === RELEASE ? 21 : stateOf(runs[one.id]);
            return (
              <li
                key={one.id}
                data-id={one.id}
                className={cards.some((card) => card.id === one.id) ? 'is-away' : undefined}
                style={vars({ '--k': k })}
              >
                <button
                  type="button"
                  aria-current={one.id === id || undefined}
                  onClick={() => {
                    stop();
                    press(() => play(one.id));
                  }}
                >
                  <span className="slot">
                    <SmallTicket state={state} />
                  </span>
                  <span>
                    <b>{one.title}</b>
                    <span className="nk-sr">{`. ${saidOf(state)}.`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="nk-small note">Testnet only. Not audited.</p>
        {/* Quiet while all of them run, and when the release is back because nobody answered.
            The end of a whole run is worth a word. */}
        <p className="nk-sr" role="status">
          {key > 0 && !tally && look !== 'is-asking' && (asked || attack || done) && (
            <span key={key}>
              {problem
                ? textOf(problem.kind).join(' ')
                : odd
                  ? odd.join(' ')
                  : run
                    ? `Refused. ${run.error?.code} ${run.error?.name}. `
                    : `Upgraded. Ledger ${release.ledger}. `}
              {!problem && !odd && text}
            </span>
          )}
        </p>
      </div>
    </section>
  );
}
