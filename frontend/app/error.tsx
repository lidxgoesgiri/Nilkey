'use client';

import { useSyncExternalStore } from 'react';
import { Lost } from '@/components/lost';
import { Button } from '@/components/parts';

const listen = (changed: () => void) => {
  addEventListener('online', changed);
  addEventListener('offline', changed);
  return () => {
    removeEventListener('online', changed);
    removeEventListener('offline', changed);
  };
};

/** A page that failed. Without a connection a reload would lose this page too, so the button waits. */
export default function Failed() {
  const online = useSyncExternalStore(
    listen,
    () => navigator.onLine,
    () => true,
  );
  return (
    <Lost
      title={online ? 'This page failed to load.' : 'You are offline.'}
      text={
        online
          ? 'Reload it. If it fails again, look at the demo contract.'
          : 'This page continues when the connection is back.'
      }
    >
      <Button aria-disabled={!online} onClick={() => online && location.reload()}>
        Reload the page
      </Button>
    </Lost>
  );
}
