'use client';

import { useRef, useState } from 'react';
import { Icon } from './icon';

const FAILED = 'Could not copy. Select the text and copy it yourself.';

/** Copies, and says so for two seconds. */
export function useCopy(value: string) {
  const [said, say] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = async () => {
    let now = 'Copied';
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      now = FAILED;
    }
    clearTimeout(timer.current);
    say(now);
    timer.current = setTimeout(() => say(''), 2000);
  };
  return { copy, said, copied: said === 'Copied' };
}

export const CopyIcons = () => (
  <>
    <Icon name="copy" size={18} className="from" />
    <Icon name="check" size={18} className="to" />
  </>
);

type Props = { value: string; what: string; off?: boolean };

export function Copy({ value, what, off }: Props) {
  const { copy, said, copied } = useCopy(value);
  return (
    <>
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
