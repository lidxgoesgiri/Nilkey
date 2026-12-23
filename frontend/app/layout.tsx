import type { Metadata, Viewport } from 'next';
import { Archivo, Martian_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { TicketGoesAlong } from '@/components/transition';
import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/parts.css';
import '@/styles/ticket.css';
import '@/styles/app.css';
import '@/styles/motion.css';

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo' });
// Only small values use it, so it does not compete with the first picture.
const mono = Martian_Mono({
  subsets: ['latin'],
  axes: ['wdth'],
  variable: '--font-martian-mono',
  preload: false,
  // The one of Next.js is much wider. A monospace font of the system has about the same width.
  adjustFontFallback: false,
});

const { VERCEL_PROJECT_PRODUCTION_URL: domain } = process.env;

export const metadata: Metadata = {
  // The picture of a shared link needs its whole address.
  metadataBase: new URL(domain ? `https://${domain}` : 'http://localhost:3001'),
  title: {
    default: 'Nilkey: upgrade Stellar contracts without a stored key',
    template: '%s · Nilkey',
  },
  description:
    'GitHub signs one approval for one exact call. A contract on Stellar runs 21 checks on it before anything changes.',
  openGraph: { type: 'website', siteName: 'Nilkey' },
  twitter: { card: 'summary_large_image' },
};
export const viewport: Viewport = { themeColor: '#1433d6' };

// For the page of a wrong address: Next.js loads a whole document when someone leaves it.
// Chrome drops the transition when this rule arrives with a style sheet, so it is in the page itself.
const CHANGE =
  '@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // The landing page notes on <html> that its opening has already played, before React starts.
    // The name: without it React lets only the ticket and the bar move when the page changes.
    <html
      lang="en"
      className={`${archivo.variable} ${mono.variable}`}
      style={{ viewTransitionName: 'root' }}
      suppressHydrationWarning
    >
      <head>
        <style>{CHANGE}</style>
      </head>
      <body>
        {children}
        <TicketGoesAlong />
      </body>
    </html>
  );
}
