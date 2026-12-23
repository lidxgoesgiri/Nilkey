import type { Metadata } from 'next';
import { Page } from '@/components/page';
import { NeedsScript } from '@/components/parts';
import { EARLIER, NETWORK, RECORDED } from '@/lib/data';
import { ReleasePages } from './list';

export const metadata: Metadata = {
  title: 'Releases',
  description: 'Every upgrade of the demo contract that GitHub approved, read from testnet.',
};

const { record: _, ...recorded } = RECORDED.release;

export default function ReleasesPage() {
  return (
    <Page here="Releases" className="nk-app">
      <div className="nk-wrap">
        <div className="head">
          <h1 className="nk-title">Releases</h1>
        </div>
        <p className="nk-lead">
          Every upgrade of the demo contract that GitHub approved, read from testnet.
        </p>
        <NeedsScript />
        <ReleasePages
          account={NETWORK.contracts.demo_account.id}
          recorded={recorded}
          earlier={EARLIER}
        />
      </div>
    </Page>
  );
}
