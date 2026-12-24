import Link from 'next/link';
import type { ReactNode } from 'react';
import { CHECKS } from '@/lib/checks';
import { API_URL, PAGES, REPO_PUBLIC, REPO_URL } from '@/lib/site';
import { vars } from '@/lib/vars';
import { Bar, Logo } from './bar';

const PROJECT = [
  ['Source code', REPO_URL],
  ['Docs', `${REPO_URL}/tree/main/docs`],
  ['API', `${API_URL}/openapi.json`],
  ['Security', `${REPO_URL}/blob/main/docs/security.md`],
].filter(([name]) => REPO_PUBLIC || name === 'API');

const Foot = () => (
  <footer className="nk-foot nk-f-ink">
    <div className="nk-wrap">
      <div>
        <h2 className="nk-title">21 checks replace the stored key.</h2>
        <p className="nk-muted">Testnet only. Not audited.</p>
      </div>
      <div className="nk-key" aria-hidden="true">
        {CHECKS.map(([line, column, name], i) => (
          <i
            key={name}
            className="nk-hole is-passed"
            style={vars({ '--l': line, '--c': column, '--i': i })}
          />
        ))}
      </div>
      <nav aria-label="Footer">
        <ul>
          {PAGES.map(([name, href]) => (
            <li key={href}>
              <Link href={href}>{name}</Link>
            </li>
          ))}
        </ul>
        <ul>
          {PROJECT.map(([name, href]) => (
            <li key={name}>
              <a href={href}>{name}</a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="end">
        <Logo />
        <p className="nk-small nk-muted">
          MIT license. Page design based on templates by 8B (MIT).
        </p>
      </div>
    </div>
  </footer>
);

type Props = {
  /** Where this page is in the menu. */
  here?: string;
  /** The colour of the bar. */
  field?: 'white' | 'blue';
  className?: string;
  children: ReactNode;
};

/** The three parts are direct children of <body>, which keeps the footer of a short page down. */
export const Page = ({ here, field = 'white', className, children }: Props) => (
  <>
    <a className="nk-btn nk-skip" href="#main">
      <span>Skip to content</span>
    </a>
    <Bar here={here} field={field} />
    <main id="main" className={className}>
      {children}
    </main>
    <Foot />
  </>
);
