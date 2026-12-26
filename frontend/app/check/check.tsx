'use client';

import { type ReactNode, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AskRepo } from '@/components/ask-repo';
import { Icon } from '@/components/icon';
import { Button, ExternalLink, Notice } from '@/components/parts';
import { SmallTicket } from '@/components/ticket';
import { TryAgain } from '@/components/trouble';
import { calm } from '@/lib/hooks';
import { nameOf } from '../install/fields';
import { EXAMPLE } from './files';
import { Finding, type FindingProps, Key, Reading } from './finding';
import { inOrder, isSure, type Look, look } from './look';
import { aboutFile, answerOf, noticeOf } from './words';
import { type Refusal, readWorkflows } from './workflows';

type Phase =
  | ({ is: 'shown' } & FindingProps)
  | { is: 'reading'; repository: string }
  | { is: 'refused'; refusal: Refusal };

const ours = look(EXAMPLE);
const smoothly = () => (calm() ? 'auto' : 'smooth');

/** Asks GitHub for the workflows of a repository, and shows who signs in them. It starts with our example. */
export function Check({ children }: { children: ReactNode }) {
  const [phase, go] = useState<Phase>({ is: 'shown', files: [ours], shown: ours });
  const [why, setWhy] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const newest = useRef<AbortController>(undefined);

  /** False when this cannot be the name of a repository. */
  const check = (typed: string) => {
    const field = input.current;
    const repository = nameOf(typed);
    setWhy(
      repository ? undefined : typed.trim() ? 'Use the form owner/name.' : 'Enter a repository.',
    );
    if (field) field.value = repository ?? typed; // a whole address does not fit in the field
    if (!repository || !field) {
      field?.focus();
      return false;
    }
    if (matchMedia('(pointer: coarse)').matches) field.blur(); // or the keyboard covers the answer
    // With the state of Next.js, which it needs for the way back
    history.replaceState(history.state, '', `/check?repo=${repository}`);
    go({ is: 'reading', repository });

    const question = new AbortController();
    newest.current?.abort();
    newest.current = question;
    readWorkflows(repository, question).then(({ files, refusal }) => {
      if (newest.current !== question) return;
      if (refusal) return go({ is: 'refused', refusal });
      const all = inOrder(files);
      const [shown] = all;
      if (shown) go({ is: 'shown', repository, files: all, shown, isNew: true });
    });
    return true;
  };

  // From the landing page, or from a link that somebody shared
  const start = useEffectEvent(() => {
    const asked = new URLSearchParams(location.search).get('repo');
    if (asked) check(asked);
  });
  useLayoutEffect(() => {
    start();
    return () => {
      newest.current?.abort();
      newest.current = undefined;
    };
  }, []);

  const pick = (shown: Look) => {
    if (phase.is !== 'shown') return;
    flushSync(() => go({ ...phase, shown, isNew: false }));
    answer.current?.querySelector('h2')?.focus({ preventScroll: true });
    answer.current?.scrollIntoView({ block: 'nearest', behavior: smoothly() });
  };

  return (
    <>
      <div className="intro">
        <div>{children}</div>
        <AskRepo
          label="Repository"
          why={why}
          input={input}
          onChange={() => setWhy(undefined)}
          onSubmit={(event) => {
            event.preventDefault();
            if (flushSync(() => check(input.current?.value ?? '')))
              answer.current?.scrollIntoView({ block: 'nearest', behavior: smoothly() });
          }}
        >
          <noscript>
            <p className="nk-small">Reading a repository needs JavaScript.</p>
          </noscript>
        </AskRepo>
      </div>
      <div ref={answer} className="answer">
        {phase.is === 'shown' ? (
          <Finding key={phase.shown.name} {...phase} />
        ) : phase.is === 'reading' ? (
          <Reading key={phase.repository} repository={phase.repository} />
        ) : (
          <Refused refusal={phase.refusal} again={() => check(input.current?.value ?? '')} />
        )}
      </div>
      <p className="nk-sr" role="status">
        <Told phase={phase} />
      </p>
      {phase.is === 'shown' && phase.repository && <Files {...phase} pick={pick} />}
    </>
  );
}

function Refused({ refusal, again }: { refusal: Refusal; again: () => void }) {
  const { kind, title, text } = noticeOf(refusal);
  return (
    <Notice
      kind={kind}
      title={title}
      action={refusal.why === 'silent' && <TryAgain again={again} />}
    >
      {text}
    </Notice>
  );
}

/**
 * For a screen reader, while the focus stays in the form. The notice of a failure speaks for itself.
 * A new element for each text: React cannot change one that the browser has translated.
 */
function Told({ phase }: { phase: Phase }) {
  if (phase.is === 'reading')
    return <span key={phase.repository}>Reading the workflows of {phase.repository}</span>;
  if (phase.is === 'refused') {
    const { kind, title, text } = noticeOf(phase.refusal);
    return kind === 'fail' ? null : (
      <span key="refused">
        {title} {text}
      </span>
    );
  }
  if (!phase.isNew) return null;
  const { title, text } = answerOf(phase.files, phase.shown, false);
  return (
    <span key="shown">
      {title} {text[0]}
    </span>
  );
}

function Files({ files, shown, pick }: FindingProps & { pick: (file: Look) => void }) {
  const isChoice = files.filter(({ says }) => says.found.length).length > 1;
  return (
    <section className="nk-part files">
      <h2 className="nk-heading">
        {files.length === 1 ? 'The only workflow file' : `${files.length} workflow files`}
      </h2>
      <ul>
        {files.map((file) => (
          <li key={file.name}>
            {file.says.found.length ? (
              <Key className={isSure(file) ? 'mini' : 'mini is-maybe'} />
            ) : file.says.nilkey >= 0 ? (
              <SmallTicket state={21} />
            ) : (
              <Icon name="small" />
            )}
            <div className="about">
              <ExternalLink href={file.url}>
                <span translate="no">{file.name}</span>
              </ExternalLink>
              <p>{aboutFile(file)}</p>
            </div>
            {isChoice &&
              file.says.found.length > 0 &&
              (file === shown ? (
                <span className="nk-small nk-muted">Shown above</span>
              ) : (
                <Button className="nk-btn2 nk-btn-s" onClick={() => pick(file)}>
                  Show
                  <span className="nk-sr" translate="no">
                    {' '}
                    {file.name}
                  </span>
                </Button>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
