import type { Metadata } from 'next';
import { Code } from '@/components/copy';
import { Page } from '@/components/page';
import { Tag, TextLink } from '@/components/parts';
import { Wake } from '@/components/wake';
import { ATTACKS, NETWORK, RECORDED } from '@/lib/data';
import { REPO_PUBLIC } from '@/lib/site';
import { Lab } from './lab';
import './lab.css';

export const metadata: Metadata = {
  title: 'Run an attack',
  description:
    'Pick one of nine attacks. The contract on Stellar testnet answers, and you see at which of its 21 checks it stops.',
};

export default function LabPage() {
  return (
    <Page here="Lab" className="lab">
      <Wake />
      <div className="nk-wrap">
        <div className="head">
          <h1 className="nk-title">Run an attack</h1>
          <Tag>Simulated, no transaction</Tag>
        </div>
        <p className="nk-lead">
          Pick an attack. We send its token to the contract on testnet and show the answer. The node
          only simulates the call, so nothing is written to the chain.
        </p>
        <noscript>
          <p className="nk-small">Running an attack needs JavaScript.</p>
        </noscript>
        <Lab
          attacks={ATTACKS}
          rule={NETWORK.demo_rule.workflow}
          recordedRun={RECORDED.release.source.run_id}
        >
          <section className="self">
            {REPO_PUBLIC && (
              <div>
                <h2 className="nk-heading">Run all nine from your computer</h2>
                <Code>npm run demo</Code>
              </div>
            )}
            <p>
              <TextLink href="/releases/recorded">See a release that passed</TextLink>
            </p>
          </section>
        </Lab>
      </div>
    </Page>
  );
}
