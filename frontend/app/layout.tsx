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
});

export const metadata: Metadata = {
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

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // The landing page notes on <html> that its opening has already played, before React starts.
    <html lang="en" className={`${archivo.variable} ${mono.variable}`} suppressHydrationWarning>
      <body>
        {children}
        <TicketGoesAlong />
      </body>
    </html>
  );
}
