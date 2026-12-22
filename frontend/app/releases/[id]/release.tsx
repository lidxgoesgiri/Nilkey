import { Code } from '@/components/copy';
import { Icon } from '@/components/icon';
import { ButtonLink, Data, FactTable, Notice, OnGitHub, Tag, Value } from '@/components/parts';
import { PassedTicket } from '@/components/seen';
import { rowsOf } from '@/components/ticket';
import type { ReleaseDetail } from '@/lib/api';
import { date, time } from '@/lib/format';
import { inExplorer, REPO_PUBLIC } from '@/lib/site';
import { factsOf, tokenIn } from '@/lib/token';
import { Proofs } from './proofs';
import './release.css';

type Props = {
  release: ReleaseDetail;
  /** This is the release that we recorded. */
  recorded?: boolean;
  /** Says that it ran on contracts that are not in use anymore. */
  earlier?: string;
};

export function ReleaseView({ release, recorded, earlier }: Props) {
  const { call, source, links, record, ledger, closed_at, tx_hash } = release;
  const wasm = call.args.find((arg) => arg.type === 'bytes');
  const text = JSON.stringify(record, null, 2);
  const failed = release.checks.filter((check) => !check.passed).length;
  return (
    <>
      <div className="head">
        <h1 className="nk-title">Release from run {source.run_id}</h1>
        {recorded && <Tag>Recorded</Tag>}
      </div>
      <p className="nk-lead">
        Upgraded in ledger {ledger} on {time(closed_at)}.
      </p>
      <section className="nk-say nk-f-blue" aria-label="Transaction">
        <div className="say">
          <FactTable
            rows={[
              [
                'Transaction',
                <Value key="tx" what="transaction hash">
                  {tx_hash}
                </Value>,
              ],
            ]}
          />
          <ButtonLink href={links.transaction}>
            Open in explorer
            <Icon name="external-link" size={18} />
          </ButtonLink>
          {recorded && (
            <p className="nk-muted">
              A recording from {date(closed_at)}. {earlier} The transaction is on testnet, so you
              can check it yourself.
            </p>
          )}
        </div>
        <PassedTicket rows={rowsOf(factsOf(tokenIn(record.envelope).claims))} />
      </section>
      {failed > 0 && (
        <div className="nk-part">
          <Notice
            kind="fail"
            title={failed === 1 ? 'One check failed.' : `${failed} checks failed.`}
          >
            Do not trust this release before you know why.
          </Notice>
        </div>
      )}
      <div className="nk-part nk-75 proof">
        <section>
          <h2 className="nk-heading">What it called</h2>
          <FactTable
            side
            rows={[
              ['Function', <Data key="f">{call.function}</Data>],
              [
                'Contract',
                <Value key="c" what="contract address" url={inExplorer(call.contract)}>
                  {call.contract}
                </Value>,
              ],
              [
                'New wasm',
                wasm ? (
                  <Value key="w" what="wasm hash">
                    {wasm.value}
                  </Value>
                ) : (
                  'Not available'
                ),
              ],
            ]}
          />
        </section>
        <section>
          <h2 className="nk-heading">Who asked for it</h2>
          <FactTable
            side
            rows={[
              ['Repository', <Data key="r">{source.repository}</Data>],
              ['Workflow', <Data key="w">{source.workflow.split('/').pop()}</Data>],
              ['Environment', <Data key="e">{source.environment}</Data>],
              [
                source.ref.startsWith('refs/tags/') ? 'Tag' : 'Branch',
                <Data key="b">{source.ref.replace(/^refs\/(heads|tags)\//, '')}</Data>,
              ],
              [
                'Commit',
                <OnGitHub key="c" repository={source.repository} href={links.commit}>
                  {source.commit.slice(0, 7)}
                </OnGitHub>,
              ],
              ['Started by', <Data key="a">{source.actor}</Data>],
              [
                'Run',
                <OnGitHub key="run" repository={source.repository} href={links.run}>
                  {source.run_id}
                </OnGitHub>,
              ],
            ]}
          />
        </section>
        <section>
          <h2 className="nk-heading">Checked again without the contracts</h2>
          <p>Nilkey repeated these checks with the transaction and GitHub&apos;s public keys.</p>
          <Proofs checks={release.checks} />
          <a
            className="nk-btn nk-btn2"
            href={`data:application/json,${encodeURIComponent(text)}`}
            download={`nilkey-release-${source.run_id}.json`}
          >
            <span>
              <Icon name="download" />
              Download the record
            </span>
          </a>
        </section>
        {recorded && REPO_PUBLIC && (
          <section>
            <h2 className="nk-heading">Check this release on your computer</h2>
            <Code>npm run demo</Code>
          </section>
        )}
      </div>
    </>
  );
}
