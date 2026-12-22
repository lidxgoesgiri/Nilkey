import { useState } from 'react';
import { Icon } from '@/components/icon';
import { Soft } from '@/components/parts';
import type { Attack, AttackRun } from '@/lib/api';

const Table = ({ rows }: { rows: Record<string, string | number> }) => (
  <table className="nk-claims" translate="no">
    <tbody>
      {Object.entries(rows).map(([name, value]) => (
        <tr key={name}>
          <th scope="row">{name}</th>
          <td className="nk-data">{value === '' ? '""' : <Soft>{`${value}`}</Soft>}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** The signature is there after a run: the attacker makes a new one each time. */
type Props = { token: Attack['input']['token'] | AttackRun['input']['token'] };

export function TokenView({ token }: Props) {
  const [open, set] = useState(false);
  return (
    <section className="token">
      <details className="nk-fold" open={open} onToggle={(event) => set(event.currentTarget.open)}>
        <summary>
          {open ? 'Hide the token' : 'Show the token'}
          <Icon name="chevron-down" />
        </summary>
        <div className="in tokens">
          <Table rows={token.claims} />
          <div>
            <Table rows={token.header} />
            {'signature' in token && (
              <p className="nk-data" translate="no">
                {token.signature || 'No signature'}
              </p>
            )}
          </div>
        </div>
      </details>
    </section>
  );
}
