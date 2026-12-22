import type { ReactNode } from 'react';
import { Page } from './page';
import { Ticket } from './ticket';

const EMPTY = ['Repository', 'Workflow', 'Environment', 'Approves'].map(
  (name) => [name, '\u00a0'] as const,
);

type Props = { title: string; text: string; children: ReactNode };

/** A page without content, and the way out of it. The empty ticket only decorates. */
export const Lost = ({ title, text, children }: Props) => (
  <Page field="blue" className="nk-app lost nk-f-blue">
    <div className="nk-wrap">
      <div className="say">
        <h1 className="nk-title">{title}</h1>
        <p className="nk-lead">{text}</p>
        {children}
      </div>
      <div className="is-drawing" aria-hidden="true">
        <Ticket edge hidden className="is-tall" rows={EMPTY} />
      </div>
    </div>
  </Page>
);
