import type { NextConfig } from 'next';

export default {
  poweredByHeader: false,
  // This folder has its own lockfile. The one in the folder above belongs to the contracts and the API.
  turbopack: { root: import.meta.dirname },
} satisfies NextConfig;
