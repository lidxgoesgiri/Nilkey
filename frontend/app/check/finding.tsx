import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button, ButtonLink, Data, Soft, Tag, Wait } from '@/components/parts';
import { Ticket } from '@/components/ticket';
import { calm, useLate } from '@/lib/hooks';
import { vars } from '@/lib/vars';
import { prefill } from '../install/fields';
import { withNilkey } from './files';
import { type Look, newName, packageOf, unclear } from './look';
import { afterOf, answerOf, count, type Sign } from './words';

/** The 21 holes of a ticket have the shape of a key. This is that key, solid, in steps from hole to hole. */
export const Key = ({ className }: { className: string }) => (
  <svg className={className} viewBox=".3 .3 11.4 5.4" aria-hidden="true">
    <path
      fillRule="evenodd"
      d="M3 .72a2.28 2.28 0 1 1 0 4.56a2.28 2.28 0 0 1 0-4.56Zm0 1.36a.92.92 0 1 0 0 1.84a.92.92 0 0 0 0-1.84Z"
    />
    <path d="M5.2 2.62H11.36V5.36H10.62V3.38H9.36V4.36H8.62V3.38H5.2Z" />
  </svg>
);

/** What signs. The solid key lies exactly on the holes of the ticket, so it can turn into them. */
const Signer = ({ sign }: { sign: Sign }) => (
  <div className={`signer is-${sign}`}>
    {sign === 'ticket' && <Ticket state={21} className="is-mini" hidden />}
    <Key className="key" />
  </div>
);

const ROWS = 14;
/** The lines that matter and what is around them. -1 is what it leaves out in between. */
function excerpt(lines: string[], matter: number[]) {
  const some = new Set<number>();
  const add = (n: number) => {
    if (n >= 0 && n < lines.length && some.size < ROWS) some.add(n);
  };
  for (const away of [0, 1, 2])
    for (const n of matter.length ? matter : [0]) {
      add(n - away);
      add(n + away);
    }
  for (let size = 0; size < some.size; ) {
    size = some.size;
    add(Math.max(...some) + 1);
    add(Math.min(...some) - 1);
  }
  const rows = [...some].sort((a, b) => a - b);
  return rows.flatMap((n, i) => (n - 1 > (rows[i - 1] ?? n) ? [-1, n] : [n]));
}

/** By line, a pattern for the text that matters in it. It can be empty: the line itself matters. */
type Marks = Map<number, string>;

/** ${{ … }} with this name in it. */
const valueWith = (name: string) =>
  String.raw`\$\{\{(?:(?!\}\}).)*(?<!\w)${name.replace(/\W/g, '\\$&')}(?!\w).*?\}\}`;

/** The same for a variable that holds the secret, in GitHub or in a shell. */
const variable = (name: string) =>
  String.raw`${valueWith(`env.${name}`)}|\$\{(?:env:)?${name}\b[^}]*\}|\$(?:env:)?${name}\b`;

/** Where these lines have the secret, and where they use it. A file can have thousands of both. */
function marksOf({ lines, says }: Look, rows: number[]): Marks {
  const marks: Marks = new Map();
  for (const row of rows) {
    const has = (name: string) => lines[row]?.includes(name);
    const patterns = says.found.flatMap(({ secret, names, from, by }) => {
      if (from.includes(row)) return has(secret) ? valueWith(secret) : '';
      if (!by.some(({ use }) => use === row)) return [];
      return ['', ...names.filter(has).map(variable)];
    });
    if (patterns.length) marks.set(row, patterns.filter(Boolean).join('|'));
  }
  return marks;
}
/** In the new file: who signs, and what lets it ask GitHub. */
const NEW: Marks = new Map([
  [6, 'lidxgoesgiri/Nilkey/[^@]*'],
  [7, 'id-token: write'],
]);

const BREAKS = /(?<=[/@=])(?=.)/;
const indent = (line = '') => line.search(/\S|$/);

type CardProps = {
  name: string;
  lines: string[];
  rows?: number[];
  marks?: Marks;
  /** The marks are no fault. */
  good?: boolean;
  tag?: string;
  className: string;
  style?: CSSProperties;
};

/** A file on the paper of the ticket. */
function Card({ name, lines, rows = [...lines.keys()], marks, good, tag, ...props }: CardProps) {
  const { className, style } = props;
  const left = Math.min(...rows.filter((n) => lines[n]?.trim()).map((n) => indent(lines[n])));
  return (
    <div className={`card ${className}`} style={style} aria-hidden={!marks || undefined}>
      <div className="top">
        <span className="name" translate="no">
          {name}
        </span>
        {tag && <Tag>{tag}</Tag>}
      </div>
      <div className="lines">
        <ol aria-label={`Lines of ${name}`} translate="no">
          {rows.map((n, i) => {
            const pattern = marks?.get(n);
            const kind = n < 0 ? 'is-gap' : pattern !== undefined && (good ? 'is-good' : 'is-key');
            const parts = (lines[n] ?? '').trim().split(pattern ? RegExp(`(${pattern})`) : /$^/);
            const place = { '--n': i, '--at': i / rows.length, '--in': indent(lines[n]) - left };
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the rows of one file never change
              <li key={i} className={kind || undefined} style={vars(place)}>
                <span className="no">{n < 0 ? '⋯' : n + 1}</span>
                <code>
                  {parts.map((part, k) => {
                    const Part = k % 2 ? 'mark' : 'span';
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one line
                      <Part key={k}>
                        <Soft at={BREAKS}>{part}</Soft>
                      </Part>
                    );
                  })}
                </code>
              </li>
            );
          })}
        </ol>
        <i className="beam" />
      </div>
    </div>
  );
}

export type FindingProps = {
  /** Without it this is our example. */
  repository?: string;
  files: Look[];
  /** The one on the paper. */
  shown: Look;
  /** They were just read. The files that are not shown are dealt away first. */
  isNew?: boolean;
};

/** The answer: who signs and why on the left, the file on the right. One button shows the file without a key. */
export function Finding({ repository, files, shown, isNew }: FindingProps) {
  const [view, turn] = useState<'first' | 'after' | 'back'>('first');
  const box = useRef<HTMLElement>(null);
  const { says, lines, name } = shown;
  const [first] = says.found;
  const isExample = !repository;
  const isAfter = view === 'after';
  const answer = answerOf(files, shown, isExample);
  const { title, text } = isAfter ? afterOf(isExample) : answer;
  const sign = isAfter ? 'ticket' : answer.sign;

  const others = isNew && view === 'first' ? files.filter((file) => file !== shown) : [];
  const dealt = others.slice(0, 5);
  /** When the last of them is nearly gone. */
  const wait = dealt.length && dealt.length * 170 + 260;

  // Without a key: the command that signs with one that nobody sees, the line that gives secrets away,
  // or the line that calls our workflow
  const signs = unclear(shown);
  const other: Marks = new Map();
  if (signs) other.set(signs.line, signs.command?.replaceAll(' ', '\\s+') ?? '');
  else if (says.nilkey >= 0) other.set(says.nilkey, 'lidxgoesgiri/Nilkey/[^@\\s]*');
  const [by] = first?.by ?? [];
  const matter = first ? [first.from[0] ?? 0, ...(by ? [by.use, by.line] : [])] : [...other.keys()];
  const rows = excerpt(lines, matter);

  // A long line takes more than one row, so the light needs to know where each line is
  useLayoutEffect(() => {
    if (isExample) return; // this one moves before the script runs
    for (const list of box.current?.querySelectorAll<HTMLElement>('.is-old ol') ?? [])
      for (const row of list.querySelectorAll('li'))
        row.style.setProperty('--at', String(row.offsetTop / list.offsetHeight));
  }, [isExample]);

  const show = (next: 'after' | 'back') => {
    flushSync(() => turn(next));
    const stage = box.current;
    stage?.querySelector('h2')?.focus({ preventScroll: true });
    // On a phone the file is below the words. This keeps both in view.
    if (stage && innerWidth < 1000 && stage.getBoundingClientRect().bottom > innerHeight)
      stage.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' });
  };
  const plan = (className?: string) => (
    <ButtonLink
      href="/install"
      className={className}
      onClick={() => {
        if (!repository) return;
        prefill({
          repository,
          branch: shown.url.match(/\/blob\/(.+?)\/\.github\//)?.[1],
          workflow_file: newName(files),
          cargo_package: packageOf(shown),
        });
      }}
    >
      Plan your install
    </ButtonLink>
  );

  return (
    <section
      ref={box}
      className={`finding nk-f-blue is-${view}`}
      aria-label={isExample ? 'Example' : 'Result'}
      style={vars({ '--wait': `${wait}ms` })}
    >
      {/* New elements for each view: React cannot change a text that the browser has translated */}
      <div key={view} className={`say ${wait || view !== 'first' ? 'is-coming' : ''}`}>
        <Signer sign={sign} />
        <div className="text">
          <h2 className="nk-heading" tabIndex={-1}>
            {title}
          </h2>
          {text.map((one, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: they never change places
            <p key={i}>{one}</p>
          ))}
        </div>
        <div className="acts">
          {isAfter ? (
            <>
              {plan()}
              <button type="button" className="nk-link" onClick={() => show('back')}>
                Show the old file
              </button>
            </>
          ) : first ? (
            <Button onClick={() => show('after')}>Show the file without a key</Button>
          ) : sign === 'ticket' ? (
            <ButtonLink href="/releases">See the releases</ButtonLink>
          ) : (
            plan('nk-btn2')
          )}
        </div>
        {wait > 0 && (
          <div className="while" aria-hidden="true">
            <Signer sign="none" />
            <p className="nk-heading">Reading {count(files.length, 'workflow file')}</p>
          </div>
        )}
      </div>
      <div className="paper">
        <Card
          className="is-old"
          name={name}
          lines={lines}
          rows={rows}
          marks={first ? marksOf(shown, rows) : other}
          good={!first}
          tag={isExample ? 'Example' : undefined}
        />
        {first && (
          <Card
            className="is-new"
            name={newName(files)}
            lines={withNilkey(packageOf(shown) ?? '...')
              .trim()
              .split('\n')}
            marks={NEW}
            good
            tag="New file"
          />
        )}
        {dealt.map((file, i) => (
          <Card
            key={file.name}
            className="is-other"
            name={file.name}
            lines={file.lines.slice(0, ROWS)}
            style={vars({ '--i': i })}
          />
        ))}
      </div>
    </section>
  );
}

/** The length of the lines while nobody knows them. */
const LENGTHS = [18, 9, 22, 6, 14, 30, 34, 27, 40, 21, 44, 38, 26, 31];

export function Reading({ repository }: { repository: string }) {
  const late = useLate(true);
  return (
    <section className="finding nk-f-blue is-reading" aria-label="Result" aria-busy="true">
      <div className="say">
        <Signer sign="none" />
        <div className="text">
          <h2 className="nk-heading">
            Reading the workflows of <Data>{repository}</Data>
          </h2>
          <p>GitHub gives them to your browser. They do not go through our server.</p>
          {late && (
            <p className="nk-late" role="status">
              Still waiting. GitHub or your connection may be slow.
            </p>
          )}
        </div>
      </div>
      <div className="paper" aria-hidden="true">
        <div className="card">
          <div className="top">
            <span className="name">.github/workflows</span>
          </div>
          <div className="lines">
            <ol>
              {LENGTHS.map((length, i) => (
                <li key={length}>
                  <span className="no">{i + 1}</span>
                  <code>
                    <Wait w={`${length}ch`} h="10px" />
                  </code>
                </li>
              ))}
            </ol>
            <i className="beam" />
          </div>
        </div>
      </div>
    </section>
  );
}
