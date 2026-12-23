'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Problem, Release, ReleaseList } from '@/lib/api';
import { date, time } from '@/lib/format';
import { vars } from '@/lib/vars';
import { Icon } from './icon';
import { Data, Notice, Tag, Wait } from './parts';
import { Ticket } from './ticket';
import { LATE, Trouble, TryAgain } from './trouble';

const COLUMNS = ['Run', 'Commit', 'Checks', 'Ledger', 'Time'];

type RowProps = {
  release: Release;
  /** Not from the list of the server, but the release that we recorded. */
  recorded?: boolean;
  /** Its place in the list that takes over from the placeholders. */
  arrived?: number;
};

/** The whole row is one link. */
function Row({ release, recorded, arrived }: RowProps) {
  const passed = release.checks.filter((check) => check.passed).length;
  const ok = passed === release.checks.length;
  const cells = [
    <>
      <Data>{release.source.run_id}</Data>
      {recorded && <Tag>Recorded</Tag>}
    </>,
    <Data key="commit">{release.source.commit.slice(0, 7)}</Data>,
    <>
      <span className={ok ? 'ok' : 'bad'}>
        <Icon name={ok ? 'check' : 'x'} size={16} />
      </span>
      {passed} of {release.checks.length}
    </>,
    release.ledger,
    time(release.closed_at),
  ];
  return (
    <Link
      className={arrived === undefined ? 'nk-rel' : 'nk-rel nk-in'}
      href={`/releases/${recorded ? 'recorded' : release.id}`}
      style={arrived === undefined ? undefined : vars({ '--in': Math.min(arrived, 4) })}
    >
      <Ticket state={21} className="is-mini is-inverse" hidden />
      {COLUMNS.map((name, i) => (
        <span key={name} className="c">
          <span className="l">{name}</span>
          <span>{cells[i]}</span>
        </span>
      ))}
    </Link>
  );
}

const Table = ({ children }: { children: ReactNode }) => (
  <div className="nk-rels">
    <div className="nk-rel is-head" aria-hidden="true">
      <span />
      {COLUMNS.map((name) => (
        <span key={name}>{name}</span>
      ))}
    </div>
    {children}
  </div>
);

const Placeholders = ({ rows, late }: { rows: number; late?: boolean }) => (
  <div className="nk-soon">
    <p className="nk-late" role="status">
      {late ? LATE : 'Reading from testnet…'}
    </p>
    <div className="nk-rels" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are all the same
        <div key={i} className="nk-rel">
          <Wait w="96px" h="38px" />
          {[11, 7, 6, 7, 14].map((w, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are all the same
            <span key={k} className="c">
              <span>
                <Wait w={`${w}ch`} />
              </span>
            </span>
          ))}
        </div>
      ))}
    </div>
  </div>
);

/** The size of the first page. What `Load more` adds is there at once. */
export const FIRST = 20;

type Props = {
  data?: ReleaseList;
  problem?: Problem;
  late?: boolean;
  again: () => void;
  recorded: Release;
  /** Says that the recording ran on contracts that are not in use anymore. */
  earlier: string;
  /** The number of placeholders. */
  rows: number;
  /** What to do when there is no release yet. */
  action: ReactNode;
};

/** The releases of the demo contract. A server without a database shows the one that we recorded. */
export const Releases = (props: Props) => (
  <div className="nk-list">
    <State {...props} />
  </div>
);

function State(props: Props) {
  const { data, problem, late, again, recorded, earlier, rows, action } = props;
  if (problem?.kind === 'database-unavailable')
    return (
      <>
        <Notice title="This server has no database, so it cannot list releases." className="nk-in">
          This one is a recording from {date(recorded.closed_at)}. {earlier}
        </Notice>
        <Table>
          <Row release={recorded} recorded arrived={1} />
        </Table>
      </>
    );
  if (problem)
    return <Trouble problem={problem} className="nk-in" action={<TryAgain again={again} />} />;
  if (!data) return <Placeholders rows={rows} late={late} />;
  const { last_ledger, stale } = data.sync;
  const old = stale && (
    <Notice kind="warn" title="Out of date" className="nk-in" action={<TryAgain again={again} />}>
      {last_ledger
        ? `The newest releases may be missing. This list ends at ledger ${last_ledger}.`
        : 'This server has not read testnet yet.'}
    </Notice>
  );
  if (!data.items.length)
    return (
      <>
        {old}
        <div className="nk-none nk-in">
          {/* A list that is out of date cannot say that there is none. */}
          {!old && (
            <>
              {/* A node keeps seven days, and a new server knows no more */}
              <h3 className="nk-heading">No release in the last seven days.</h3>
              <p className="nk-muted">The next one appears here when a run succeeds.</p>
            </>
          )}
          {action}
        </div>
      </>
    );
  return (
    <>
      {old}
      <Table>
        {data.items.map((release, i) => (
          <Row key={release.id} release={release} arrived={i < FIRST ? i : undefined} />
        ))}
      </Table>
    </>
  );
}
