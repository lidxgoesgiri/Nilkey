'use client';

import { useEffect } from 'react';
import { Button, NeedsScript, Notice, TextLink, Wait } from '@/components/parts';
import { Ticket } from '@/components/ticket';
import { LATE, Trouble } from '@/components/trouble';
import type { ReleaseDetail } from '@/lib/api';
import { useRead } from '@/lib/hooks';
import { ReleaseView } from './release';

const Head = ({ children }: { children: React.ReactNode }) => (
  <div className="head">
    <h1 className="nk-title">{children}</h1>
  </div>
);

/** A release that the server has read from testnet. */
export function LiveRelease({ id }: { id: string }) {
  const { data, problem, late, again } = useRead<ReleaseDetail>(`/releases/${id}`);
  const run = data?.source.run_id;
  useEffect(() => {
    if (run) document.title = `Release from run ${run} · Nilkey`;
  }, [run]);

  if (data) return <ReleaseView release={data} />;
  if (!problem)
    return (
      <>
        <Head>
          <span className="nk-sr">Release</span>
          <Wait w="min(560px, 80vw)" />
        </Head>
        <p className="nk-lead" role="status">
          {late ? LATE : 'Reading from testnet…'}
        </p>
        <NeedsScript />
        <section className="nk-say nk-f-blue" aria-hidden="true">
          <div className="say">
            <Wait w="17ch" h="48px" />
          </div>
          <Ticket
            hidden
            className="is-auto"
            rows={['Repository', 'Workflow', 'Environment', 'Approves'].map((name) => [
              name,
              <Wait key={name} w="15ch" />,
            ])}
          />
        </section>
      </>
    );
  if (problem.kind === 'not-found' || problem.kind === 'invalid-request')
    return (
      <>
        <Head>There is no release with this ID.</Head>
        <TextLink href="/releases">Open the list of releases</TextLink>
      </>
    );
  return (
    <>
      <Head>Release</Head>
      {problem.kind === 'database-unavailable' ? (
        <Notice
          title="Releases are not available on this server."
          action={<TextLink href="/releases/recorded">See the recorded release</TextLink>}
        >
          You can still look at the recorded release.
        </Notice>
      ) : (
        <Trouble
          problem={problem}
          action={
            <Button className="nk-btn-s" onClick={again}>
              Try again
            </Button>
          }
        />
      )}
    </>
  );
}
