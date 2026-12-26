import type { Metadata } from 'next';
import { Page } from '@/components/page';
import { Data } from '@/components/parts';
import { Check } from './check';

const TITLE = 'Does your repository store a key?';
const LEAD =
  'Type a public GitHub repository. This page reads its workflow files in your browser and shows each key that signs on Stellar.';

export const metadata: Metadata = { title: TITLE, description: LEAD };

export default function CheckPage() {
  return (
    <Page here="Check" className="nk-app check">
      <div className="nk-wrap">
        <Check>
          <h1 className="nk-title">{TITLE}</h1>
          <p className="nk-lead">{LEAD}</p>
        </Check>
        <div className="nk-part nk-75 limits">
          <section>
            <h2 className="nk-heading">What this page cannot see</h2>
            <ul>
              <li>
                <span>
                  Scripts, actions and reusable workflows. A workflow can give a key to them, and
                  this page reads only the files in <Data>.github/workflows</Data> on the default
                  branch.
                </span>
              </li>
              <li>
                The key itself. GitHub shows it to nobody, so this page only knows the name of the
                secret.
              </li>
              <li>Private repositories.</li>
            </ul>
          </section>
          <section>
            <h2 className="nk-heading">Before you switch</h2>
            <ul>
              <li>Nilkey upgrades a contract that exists. It does not deploy new ones.</li>
              <li>It runs on testnet only, and nobody has audited it.</li>
              <li>No repository outside this project has followed a plan yet.</li>
            </ul>
          </section>
        </div>
      </div>
    </Page>
  );
}
