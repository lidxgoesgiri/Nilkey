import Link from 'next/link';
import { type ComponentProps, Fragment, type MouseEventHandler, type ReactNode } from 'react';
import type { Side } from '@/lib/answer';
import { canOpen } from '@/lib/site';
import { vars } from '@/lib/vars';
import { Copy } from './copy';
import { Icon } from './icon';

const NEW_TAB = { target: '_blank', rel: 'noreferrer' };

/** className: nk-btn2 has an outline instead of a colour, nk-btn-s is small. */
export const Button = ({ className = '', children, ...props }: ComponentProps<'button'>) => (
  <button type="button" className={`nk-btn ${className}`} {...props}>
    <span>{children}</span>
  </button>
);

type Labels = { labels: string[]; now: number };

/** One label at a time. All of them are in the button, so it keeps its width. */
export const LabelButton = ({ labels, now, ...props }: Labels & ComponentProps<'button'>) => (
  <button type="button" className="nk-btn" {...props}>
    {labels.map((label, i) => (
      <span key={label} aria-hidden={i === now ? undefined : true}>
        {label}
      </span>
    ))}
  </button>
);

type LinkProps = { href: string; className?: string; children: ReactNode };

type PressProps = LinkProps & { onClick?: MouseEventHandler<HTMLAnchorElement> };

/** A link that looks like a button. An address outside the site opens in a new tab. */
export const ButtonLink = ({ href, className = '', children, onClick }: PressProps) =>
  href.startsWith('/') ? (
    <Link className={`nk-btn ${className}`} href={href} onClick={onClick}>
      <span>{children}</span>
    </Link>
  ) : (
    <a className={`nk-btn ${className}`} href={href} onClick={onClick} {...NEW_TAB}>
      <span>{children}</span>
    </a>
  );

export const TextLink = ({ href, className = '', children }: LinkProps) => (
  <Link className={`nk-link ${className}`} href={href}>
    {children}
    <Icon name="arrow-right" size={18} />
  </Link>
);

/** For a browser without JavaScript: why the page keeps waiting. */
export const NeedsScript = () => (
  <noscript>
    <p className="nk-small">
      Reading from testnet needs JavaScript. The recorded release does not.{' '}
      <TextLink href="/releases/recorded">See the recorded release</TextLink>
    </p>
  </noscript>
);

export const ExternalLink = ({ href, className = '', children, onClick }: PressProps) => (
  <a className={`nk-link ${className}`} href={href} onClick={onClick} {...NEW_TAB}>
    {children}
    <Icon name="external-link" size={18} />
  </a>
);

/** Something on GitHub. It is a link when a visitor can open it. */
export const OnGitHub = ({
  repository,
  href,
  children,
}: {
  repository: string;
  href: string;
  children: string;
}) =>
  canOpen(repository) ? (
    <ExternalLink href={href}>
      <Data>{children}</Data>
    </ExternalLink>
  ) : (
    <>
      <Data>{children}</Data>, in a private repository
    </>
  );

export const Tag = ({ children }: { children: ReactNode }) => (
  <span className="nk-tag">{children}</span>
);

/** Names, hashes and commands stay as they are when a browser translates the page. */
export const Data = ({ children }: { children: ReactNode }) => (
  <span className="nk-data" translate="no">
    {children}
  </span>
);

/** "environment" and the name of one, or only words. */
export const Named = ({ of: [words, value] }: { of: Side }) =>
  value === undefined ? (
    words
  ) : (
    <>
      {words} <Data>{value}</Data>
    </>
  );

const SIGNS = /(?<=[/:.@])(?=.)/;

/** A long value may break after a sign, not inside a word. `at` finds other places. */
export const Soft = ({ children, at = SIGNS }: { children: string; at?: RegExp }) =>
  children.split(at).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text
    <Fragment key={i}>
      {part}
      <wbr />
    </Fragment>
  ));

/** A hash or an address: short on screen, whole when copied. */
export const Value = ({
  children,
  what,
  url,
  off,
}: {
  children: string;
  what: string;
  url?: string;
  off?: boolean;
}) => (
  <span className="nk-value">
    <Copy value={children} what={what} off={off} shown />
    {url && (
      <a
        className="nk-icon-btn"
        href={url}
        {...NEW_TAB}
        aria-label={`Open the ${what} in explorer`}
      >
        <Icon name="external-link" size={18} />
      </a>
    )}
  </span>
);

/** side: the names are on the left of their values. */
export const FactTable = ({ rows, side }: { rows: [string, ReactNode][]; side?: boolean }) => (
  <dl className={side ? 'nk-facts is-side' : 'nk-facts'}>
    {rows.map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

/** What is wrong with a field, below it. The input names it in aria-describedby. */
export const Why = ({ id, children }: { id: string; children: string }) => (
  <p className="why" id={id}>
    <Icon name="circle-alert" size={18} />
    <span>
      <span className="nk-sr">Error: </span>
      {children}
    </span>
  </p>
);

type NoticeProps = {
  kind?: 'info' | 'warn' | 'fail';
  title: string;
  children: ReactNode;
  action?: ReactNode;
  requestId?: string;
  className?: string;
};

export const Notice = ({
  kind = 'info',
  title,
  children,
  action,
  requestId,
  className = '',
}: NoticeProps) => (
  <div className={`nk-notice is-${kind} ${className}`} role={kind === 'fail' ? 'alert' : undefined}>
    <Icon name={kind === 'info' ? 'circle-alert' : 'triangle-alert'} />
    <div>
      <strong>{title}</strong>
      <p>{children}</p>
      {action}
      {requestId && (
        <span className="id">
          Request ID <Data>{requestId}</Data>
        </span>
      )}
    </div>
  </div>
);

type ChipProps = { children: ReactNode; after?: string; empty?: boolean };

/**
 * A value inside a sentence, or the `empty` place of one. What comes `after` it stays on the same line.
 * Both are the same elements: a browser that translates the page replaces the texts around them,
 * and React then cannot put another element in between.
 */
export const Chip = ({ children, after, empty }: ChipProps) => (
  <span className={after ? 'nk-keep' : undefined}>
    <span className={empty ? 'nk-slot' : 'nk-chip'} translate={empty ? undefined : 'no'}>
      {children}
    </span>
    {after}
  </span>
);

/** Grey, and as big as the value that comes. It stays away for 300 ms, so a quick answer shows none. */
export const Wait = ({ w, h = '1em' }: { w: string; h?: string }) => (
  <span className="nk-wait" style={vars({ '--w': w, '--h': h })} />
);

const DIGITS = ['010110010010111', '111001111100111', '111001111001111', '101101111001001'];

/** 1 to 4, punched like a ticket. */
export function Digit({ n }: { n: number }) {
  const dots = [...(DIGITS[n - 1] ?? '')];
  return (
    <div className="nk-digit" aria-hidden="true">
      {dots.map((dot, i) => {
        const order = dots.slice(0, i).filter((d) => d === '1').length;
        return (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the place is the identity of a dot
            key={i}
            className={dot === '1' ? 'nk-hole is-passed' : 'nk-hole'}
            style={vars({ '--c': (i % 3) + 1, '--l': Math.floor(i / 3) + 1, '--o': order })}
          />
        );
      })}
    </div>
  );
}
