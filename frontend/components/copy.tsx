'use client';

import { useRef, useState } from 'react';
import { short } from '@/lib/format';
import { Icon } from './icon';

const FAILED = 'Could not copy. Select the text and copy it yourself.';

/** Copies, and says so for two seconds. A failure stays: now somebody has to copy by hand. */
export function useCopy(value: string) {
  const [said, say] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      say('Copied');
      timer.current = setTimeout(() => say(''), 2000);
    } catch {
      say(FAILED);
    }
  };
  return { copy, said, copied: said === 'Copied', failed: said === FAILED };
}

export const CopyIcons = () => (
  <>
    <Icon name="copy" size={18} className="from" />
    <Icon name="check" size={18} className="to" />
  </>
);

type Props = {
  value: string;
  what: string;
  off?: boolean;
  /** Shows the value too: short to look at, whole for a screen reader and when copying failed. */
  shown?: boolean;
};

export function Copy({ value, what, off, shown }: Props) {
  const { copy, said, copied, failed } = useCopy(value);
  return (
    <>
      {shown && (
        <span className="nk-data" title={value} translate="no">
          {!failed && <span aria-hidden="true">{short(value)}</span>}
          <span className={failed ? undefined : 'nk-sr'}>{value}</span>
        </span>
      )}
      <button
        type="button"
        className={`nk-icon-btn${copied ? ' is-copied' : ''}`}
        aria-disabled={off}
        onClick={() => off || copy()}
        aria-label={`Copy the ${what}`}
      >
        <CopyIcons />
      </button>
      <span className="said" role="status">
        {said}
      </span>
    </>
  );
}

/** A block of code that can be focused and scrolled, with a button to copy it. */
export const Code = ({ children, what = 'command' }: { children: string; what?: string }) => (
  <div className="nk-code">
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls with the arrow keys */}
    <pre tabIndex={0} translate="no">
      {children}
    </pre>
    <Copy value={children} what={what} />
  </div>
);
