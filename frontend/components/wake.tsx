'use client';

import { useEffect } from 'react';
import { API_URL } from '@/lib/site';

/** Wakes the server while the visitor reads, so the first real question does not wait for it. */
export function Wake() {
  useEffect(() => {
    fetch(`${API_URL}/health`).catch(() => {});
  }, []);
  return null;
}
