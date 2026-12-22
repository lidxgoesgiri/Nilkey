'use client';

import { Icon } from '@/components/icon';
import { useSeen } from '@/components/seen';
import type { ReleaseDetail } from '@/lib/api';
import { vars } from '@/lib/vars';

const TEXTS: Record<string, string> = {
  signature: 'GitHub signed the token of the run',
  audience: 'The token is for this call and no other',
  identity: 'The run belongs to the workflow that may release',
  time: 'The token was valid when the ledger closed',
  call: 'The transaction made the call that the run signed',
};

/** What the server checked again. The answers come in one after the other when the list is on screen. */
export function Proofs({ checks }: { checks: ReleaseDetail['checks'] }) {
  const { ref, seen } = useSeen<HTMLUListElement>('li:nth-child(3)');
  return (
    <ul ref={ref} className={`proofs ${seen}`}>
      {checks.map(({ id, passed }, i) => (
        <li key={id} className={passed ? undefined : 'is-failed'} style={vars({ '--i': i })}>
          <Icon name={passed ? 'check' : 'triangle-alert'} />
          <span>{TEXTS[id] ?? id}</span>
          <span className="s">{passed ? 'Passed' : 'Failed'}</span>
        </li>
      ))}
    </ul>
  );
}
