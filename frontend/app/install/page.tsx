import type { Metadata } from 'next';
import { Page } from '@/components/page';
import { Data, TextLink } from '@/components/parts';
import { Wake } from '@/components/wake';
import { Install } from './install';

const LEAD =
  'Seven fields give you four steps: the exact commands and a workflow file. Nothing runs until you run it.';

export const metadata: Metadata = { title: 'Plan your install', description: LEAD };

export default function InstallPage() {
  return (
    <Page here="Install" className="nk-app install">
      <Wake />
      <div className="nk-wrap">
        <div className="head">
          <h1 className="nk-title" id="title">
            Plan your install
          </h1>
        </div>
        <p className="nk-lead">{LEAD}</p>
        <Install>
          <section className="before">
            <h2 className="nk-heading">Before you start</h2>
            <ul>
              <li>
                <span>
                  A contract on testnet with <Data>upgrade(new_wasm_hash, operator)</Data> or{' '}
                  <Data>upgrade(new_wasm_hash)</Data>, and the key of its admin.
                </span>
              </li>
              <li>An environment in your GitHub repository, with required reviewers.</li>
              <li>Stellar CLI 30.1.0, and Node.js 22.18 or newer.</li>
            </ul>
            <p className="nk-muted">
              No repository outside this project has followed a plan yet. Your contract stays as it
              is until step 3.
            </p>
            <TextLink href="/check">Does your repository store a key?</TextLink>
          </section>
        </Install>
      </div>
    </Page>
  );
}
