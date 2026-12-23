'use client';

import type { ReactNode } from 'react';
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
import { LATE, Trouble, TryAgain } from '@/components/trouble';
import type { DemoContract, Health, Network, Release, ReleaseDetail, ReleaseList } from '@/lib/api';
import { useRead } from '@/lib/hooks';
import { inExplorer, REPO_PUBLIC, REPO_URL } from '@/lib/site';
import { factsOf, tokenIn } from '@/lib/token';

type Props = {
  /** The address of the demo contract, and of its release account. */
  app: string;
  account: string;
  rule: Network['demo_rule']['workflow'];
  recorded: Release;
  /** What the recorded run approved. */
  recordedHash: string;
  earlier: string;
  children: ReactNode;
};

/** The demo contract as it is now. Each part comes on its own, and can fail on its own. */
export function Demo(props: Props) {
  const { app, account, rule, recorded, recordedHash, earlier, children } = props;
  const demo = useRead<DemoContract>('/demo-contract');
  const health = useRead<Health>('/health');
  const releases = useRead<ReleaseList>(`/releases?account=${account}&limit=3`);
  const live = health.data?.live_releases_enabled;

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

  const missing = demo.problem ? 'Not available' : undefined;
  const wait = (n: number) => missing ?? <Wait w={`${n}ch`} />;
  const arrived = (value: ReactNode) => <span className="nk-in">{value}</span>;
  const facts = {
    repository: found?.source.repository ?? rule.repository,
    workflow: found?.source.workflow.split('/').pop() ?? rule.file,
    environment: found?.source.environment ?? rule.environment,
    hash: hash ?? '',
  };
  const approves = first
    ? arrived('Nothing yet')
    : hash || (known || unlisted ? 'Not available' : wait(15));
  const rows = rowsOf(facts).map(
    ([name, value]): Row => [name, name !== 'Approves' || hash ? value : approves],
  );

  return (
    <>
      <section className="nk-say nk-f-blue" aria-label="Version">
        <div className="say">
          <div>
            {demo.problem ? (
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
          <div>
            <ButtonLink href="/lab">Run an attack</ButtonLink>
            {!live && !health.problem && (
              <div className={`off ${live === false ? 'nk-in' : 'is-asked'}`}>
                <p className="nk-muted">
                  Live releases are off on this server. They need a public repository, a GitHub
                  token and a database.
                </p>
                <div className="links">
                  <TextLink href="/releases/recorded">See the recorded release</TextLink>
                  {REPO_PUBLIC && (
                    <ExternalLink href={`${REPO_URL}/blob/main/.github/workflows/${rule.file}`}>
                      See the workflow on GitHub
                    </ExternalLink>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {noRecord ? (
          <p className="none nk-in">This server has no record of that release.</p>
        ) : known ? (
          <PassedTicket rows={rows} />
        ) : (
          <Ticket className="is-auto" rows={rows} />
        )}
      </section>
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
          earlier={earlier}
          rows={3}
          action={<ButtonLink href="/releases/recorded">See the recorded release</ButtonLink>}
        />
      </section>
    </>
  );
}
