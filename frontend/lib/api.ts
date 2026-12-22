import type attacks from '@/data/attacks.json';
import type network from '@/data/network.json';
import type recorded from '@/data/recorded.json';
import { API_URL } from './site';
import type { Claims } from './token';

/** The files in data/ are answers of the API, and a test keeps them so. They give the types too. */
export type Network = typeof network;
export type Attack = (typeof attacks)[number];
export type ReleaseDetail = typeof recorded;
export type Release = Omit<ReleaseDetail, 'record'>;
export type ReleaseList = {
  items: Release[];
  next_cursor: string | null;
  sync: { last_ledger: number | null; stale: boolean };
};
export type Health = { live_releases_enabled: boolean };
export type DemoContract = {
  contract_id: string;
  admin: string;
  wasm_hash: string | null;
  release: { run_id: string; commit: string };
  pings: number;
  ledger: number;
};
export type AttackRun = {
  attack_id: string;
  outcome: 'rejected' | 'accepted';
  error: { code: number; name: string; message: string } | null;
  matches_expected: boolean;
  verifier: string;
  ledger: number;
  ran_at: string;
  input: {
    hash: string;
    identity: string;
    token: { header: Record<string, string>; claims: Claims; signature: string };
  };
};
export type SetupPlan = {
  account: string;
  rule_id: number;
  upgrade_style: string;
  identity: string;
  /** A step without a command is done by hand. */
  steps: { title: string; details: string; command: string | null }[];
  workflow: { path: string; yaml: string };
  warnings: { code: string; message: string }[];
};

export type Problem = {
  kind: string;
  id?: string;
  detail?: string;
  errors?: { field: string; problem: string }[];
  /** The time at which the server listens again. */
  until?: number;
};
export type Answer<T> = { data: T; problem?: undefined } | { data?: undefined; problem: Problem };

/** Never throws: no connection, no answer and an answer that is not JSON are problems too. */
export async function ask<T>(path: string, init?: RequestInit): Promise<Answer<T>> {
  try {
    const response = await fetch(API_URL + path, { signal: AbortSignal.timeout(20_000), ...init });
    const body = await response.json();
    if (response.ok) return { data: body };
    const wait = Number(response.headers.get('retry-after')) || 5;
    return {
      problem: {
        kind: body.type.split('/').pop(),
        id: body.request_id,
        detail: body.detail,
        errors: body.errors,
        until: response.status === 429 ? Date.now() + wait * 1000 : undefined,
      },
    };
  } catch (error) {
    if (!navigator.onLine) return { problem: { kind: 'offline' } };
    const late = error instanceof DOMException && error.name === 'TimeoutError';
    return { problem: { kind: late ? 'upstream-timeout' : 'upstream-failed' } };
  }
}
