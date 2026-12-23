import type { Metadata } from 'next';
import { Page } from '@/components/page';
import { Chip, NeedsScript } from '@/components/parts';
import { EARLIER, NETWORK, RECORDED } from '@/lib/data';
import { short } from '@/lib/format';
import { Demo } from './demo';
import './demo.css';

export const metadata: Metadata = {
  title: 'Demo contract',
  description:
    "A contract on Stellar testnet whose only admin is a release account. It accepts GitHub's signature instead of a stored key.",
};

const { contracts, demo_rule } = NETWORK;
const { workflow: rule, functions } = demo_rule;
const { record: _, ...recorded } = RECORDED.release;

export default function DemoPage() {
  return (
    <Page here="Demo contract" className="nk-app demo">
      <div className="nk-wrap">
        <div className="head">
          <h1 className="nk-title">Demo contract</h1>
        </div>
        <p className="nk-lead">
          A contract on Stellar testnet whose only admin is a release account. It accepts
          GitHub&apos;s signature instead of a stored key.
        </p>
        <NeedsScript />
        <Demo
          app={contracts.demo_app.id}
          account={contracts.demo_account.id}
          rule={rule}
          recorded={recorded}
          recordedHash={RECORDED.facts.hash}
          earlier={EARLIER}
        >
          <section>
            <h2 className="nk-heading">Who may release it</h2>
            <div className="rule">
              <p className="nk-sentence is-app">
                Accept a release only from <Chip after=",">{rule.repository}</Chip> on{' '}
                <Chip after=".">{rule.ref.replace('refs/heads/', '')}</Chip>
              </p>
              <p className="nk-sentence is-app">
                The job must come from <Chip>{rule.file}</Chip> and run in{' '}
                <Chip after=".">{rule.environment}</Chip>
              </p>
              <p className="nk-sentence is-app">
                It may call only <Chip>{functions[0]}</Chip> on{' '}
                <Chip after=".">{short(contracts.demo_app.id)}</Chip>
              </p>
            </div>
          </section>
        </Demo>
      </div>
    </Page>
  );
}
