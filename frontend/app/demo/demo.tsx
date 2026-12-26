'use client';

import type { MouseEvent, ReactNode } from 'react';
import { Icon } from '@/components/icon';
import {
  ButtonLink,
  ExternalLink,
  FactTable,
  OnGitHub,
  TextLink,
  Value,
  Wait,
} from '@/components/parts';
import { Releases } from '@/components/releases';
import { PassedTicket } from '@/components/seen';
import { type Row, rowsOf, Ticket } from '@/components/ticket';
import { keepPlace, LATE, Trouble, TryAgain } from '@/components/trouble';
import type { DemoContract, Network, Release, ReleaseDetail, ReleaseList } from '@/lib/api';
import { useRead } from '@/lib/hooks';
import { useLiveRun } from '@/lib/live';
import { inExplorer, REPO_PUBLIC, REPO_URL } from '@/lib/site';
import { factsOf, tokenIn } from '@/lib/token';
import { Beam, stepOf, Track, wordsOf } from './live';

/** visitor-release.yml starts a release for whoever submits this issue. */
const ISSUE = `${REPO_URL}/issues/new?template=release.md`;

type Props = {
  /** The address of the demo contract, and of its release account. */
  app: string;
  account: string;
  rule: Network['demo_rule']['workflow'];
  recorded: Release;
  /** What the recorded run approved. */
  recordedHash: string;
  children: ReactNode;
};

/** The demo contract as it is now. Each part comes on its own, and can fail on its own. */
export function Demo(props: Props) {
  const { app, account, rule, recorded, recordedHash, children } = props;
  const demo = useRead<DemoContract>('/demo-contract');
  const releases = useRead<ReleaseList>(`/releases?account=${account}&limit=3`);
  const live = useLiveRun(rule.file, {
    read: async () => {
      const [list, contract] = await Promise.all([releases.refresh(), demo.refresh()]);
      return contract && list?.items;
    },
    again: () => {
      releases.again();
      demo.again();
    },
  });

  const run = demo.data?.release.run_id;
  const first = run === 'local'; // built on a computer, before any release
  const isRecorded = run === recorded.source.run_id;
  const found = isRecorded
    ? recorded
    : releases.data?.items.find((release) => release.source.run_id === run);
  // The list does not say what a run approved. The token inside the transaction does.
  const detail = useRead<ReleaseDetail>(found && !isRecorded ? `/releases/${found.id}` : null);
  const hash = isRecorded
    ? recordedHash
    : detail.data && factsOf(tokenIn(detail.data.record.envelope).claims).hash;
  const known = found && (hash || detail.problem);
  // The answer came without this run. Only a whole list says that there is no record of it.
  const unlisted = run && !first && !found && (releases.data || releases.problem);
  const noRecord =
    unlisted &&
    (releases.data ? !releases.data.sync.stale : releases.problem?.kind === 'database-unavailable');
  const admin = demo.data?.admin ?? account;

  const { stage, release } = live;
  const step = stepOf(live);
  const going = step !== undefined && !release && stage !== 'failed';
  const words = wordsOf(live, first ? undefined : run);
  const onGitHub = `${REPO_URL}/actions/runs/${live.run}`;
  const onStart = ({ currentTarget }: MouseEvent<HTMLAnchorElement>) => {
    keepPlace(currentTarget);
    live.wait();
  };

  const missing = demo.problem ? 'Not available' : undefined;
  const wait = (n: number) => missing ?? <Wait w={`${n}ch`} />;
  const arrived = (value: ReactNode) => <span className="nk-in">{value}</span>;
  const facts = {
    repository: found?.source.repository ?? rule.repository,
    workflow: found?.source.workflow.split('/').pop() ?? rule.file,
    environment: found?.source.environment ?? rule.environment,
    hash: hash ?? '',
  };
  const approves = going
    ? stage === 'queued' || stage === 'build'
      ? 'Not signed yet'
      : wait(15) // GitHub signs in the job `release`, and does not say when
    : first
      ? arrived('Nothing yet')
      : hash || (known || unlisted ? 'Not available' : wait(15));
  const rows = rowsOf(facts).map(
    ([name, value]): Row => [name, name !== 'Approves' || (hash && !going) ? value : approves],
  );

  return (
    <>
      <section className={`nk-say nk-f-blue ${release ? 'is-done' : ''}`} aria-label="Version">
        <div className={stage ? 'say is-live' : 'say'}>
          <div key={stage} className="words">
            {words ? (
              <>
                <h2 className="nk-heading">{words[0]}</h2>
                <p className="nk-muted">{words[1]}</p>
              </>
            ) : demo.problem ? (
              <Trouble
                className="nk-in"
                problem={demo.problem}
                action={<TryAgain again={demo.again} />}
              />
            ) : (
              <h2 className="nk-heading">
                {run ? (
                  arrived(
                    first ? 'First version. No release yet.' : `Running the build of run ${run}.`,
                  )
                ) : (
                  <>
                    <Wait w="min(360px, 70vw)" h="1.1em" />
                    <span className="nk-sr">Reading from testnet…</span>
                  </>
                )}
              </h2>
            )}
            {demo.late && (
              <p className="nk-late" role="status">
                {LATE}
              </p>
            )}
          </div>
          {(stage === 'release' || stage === 'sent') && <Beam run={live.run} contract={app} />}
          {release && <ButtonLink href={`/releases/${release.id}`}>See this release</ButtonLink>}
          {REPO_PUBLIC && (!stage || stage === 'failed') && (
            <ButtonLink href={ISSUE} onClick={onStart}>
              Start a release
              <Icon name="external-link" size={18} />
            </ButtonLink>
          )}
          {REPO_PUBLIC && !stage && (
            <p className="nk-muted">
              GitHub opens with an issue that is filled in. Submit it, and this contract gets a new
              build in about two minutes. You need a GitHub account, and no key. The issue is
              public.
            </p>
          )}
          {REPO_PUBLIC ? (
            <div className="links">
              {stage === 'waiting' && (
                <ExternalLink href={ISSUE}>Open the issue again</ExternalLink>
              )}
              {going && <ExternalLink href={onGitHub}>Watch it on GitHub</ExternalLink>}
              {stage === 'failed' && <ExternalLink href={onGitHub}>Open the run</ExternalLink>}
              {release && (
                <>
                  <ExternalLink href={release.links.transaction}>Transaction</ExternalLink>
                  <ExternalLink href={ISSUE} onClick={onStart}>
                    Start a release
                  </ExternalLink>
                </>
              )}
              {!going && <TextLink href="/lab">Run an attack</TextLink>}
            </div>
          ) : (
            <ButtonLink href="/lab">Run an attack</ButtonLink>
          )}
        </div>
        {step !== undefined && (
          <div className="run">
            <div>
              <Track at={step} failed={stage === 'failed'} />
            </div>
          </div>
        )}
        {noRecord && !going ? (
          <p className="none nk-in">This server has no record of that release.</p>
        ) : known && !going && stage !== 'failed' ? (
          <PassedTicket rows={rows} />
        ) : (
          <Ticket className="is-auto" rows={rows} state={known && !going ? 21 : 0} />
        )}
      </section>
      <p className="nk-sr" role="status">
        {words?.[0]}
      </p>
      <div className="nk-part nk-75">
        {children}
        <section>
          <h2 className="nk-heading">Details</h2>
          <FactTable
            side
            rows={[
              [
                'Contract',
                <Value key="c" what="contract address" url={inExplorer(app)}>
                  {app}
                </Value>,
              ],
              [
                'Admin',
                <Value key="a" what="admin address" url={inExplorer(admin)}>
                  {admin}
                </Value>,
              ],
              [
                'Wasm hash',
                demo.data
                  ? arrived(
                      demo.data.wasm_hash ? (
                        <Value what="wasm hash">{demo.data.wasm_hash}</Value>
                      ) : (
                        'Not available'
                      ),
                    )
                  : wait(17),
              ],
              [
                'Commit',
                demo.data
                  ? arrived(
                      first ? (
                        'Not available'
                      ) : (
                        <OnGitHub
                          repository={rule.repository}
                          href={`${REPO_URL}/commit/${demo.data.release.commit}`}
                        >
                          {demo.data.release.commit.slice(0, 7)}
                        </OnGitHub>
                      ),
                    )
                  : wait(12),
              ],
              ['Read at ledger', demo.data ? arrived(demo.data.ledger) : wait(7)],
            ]}
          />
        </section>
      </div>
      <section className="nk-part last">
        <div className="top">
          <h2 className="nk-heading">Latest releases</h2>
          <TextLink href="/releases">See all releases</TextLink>
        </div>
        <Releases
          {...releases}
          late={releases.late && !demo.late}
          recorded={recorded}
          rows={3}
          action={<ButtonLink href="/releases/recorded">See the recorded release</ButtonLink>}
        />
      </section>
    </>
  );
}
