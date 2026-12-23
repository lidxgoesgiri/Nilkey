'use client';

/** Runs while the browser reads the page, before it paints. React must not run it a second time. */
export const InlineScript = ({ children }: { children: string }) => (
  <script
    type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
    suppressHydrationWarning
    // biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant text
    dangerouslySetInnerHTML={{ __html: children }}
  />
);
