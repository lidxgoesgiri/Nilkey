'use client';

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Icon } from '@/components/icon';
import { Chip, LabelButton } from '@/components/parts';
import { Trouble, textOf } from '@/components/trouble';
import { ask, type Problem, type SetupPlan } from '@/lib/api';
import { short } from '@/lib/format';
import { calm, useLate, useRetry } from '@/lib/hooks';
import {
  FIELDS,
  type Field,
  type FieldId,
  isWanted,
  requestOf,
  type Values,
  wrong,
} from './fields';
import { Plan, PlanSoon } from './plan';

type Whys = Partial<Record<FieldId, string>>;
type Phase =
  | { is: 'none' }
  | { is: 'busy' }
  /** `request` is what this plan answers. Another form makes it old. */
  | { is: 'done'; plan: SetupPlan; request: string };

const START: Values = {
  repository: '',
  kind: 'branch',
  branch: 'main',
  workflow_file: 'release.yml',
  environment: 'production',
  cargo_package: '',
  target: '',
  owner: '',
  deployer: '',
};

// The form stays after a reload. Where storage is not allowed, it only does not.
const KEY = 'nilkey-plan';
const kept = () => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const keep = (values: Values) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(values));
  } catch {
    // nothing kept
  }
};

/** What the API refuses, at the field where somebody can change it. */
function whysOf({ kind, detail, errors = [] }: Problem): Whys {
  const [cause, next] = textOf(kind);
  if (kind === 'repository-unavailable') return { repository: `${cause} ${next}` };
  if (kind === 'target-unsupported') {
    const why = detail && `${detail.replace(/\b[GC][A-Z2-7]{55}\b/, short)}.`;
    return { target: [cause, why, next].filter(Boolean).join(' ') };
  }
  return Object.fromEntries(
    errors.flatMap(({ field, problem }) => {
      const id = field.startsWith('body.ref') ? 'branch' : field.replace('body.', '');
      const found = FIELDS.find((one) => one.id === id);
      if (!found) return [];
      return [[id, problem.startsWith('must') ? found.bad : `${found.label} ${problem}.`]];
    }),
  );
}

/** For what moves the page. While the pointer is down it waits, or the click would miss its button. */
function useAfterClick() {
  const down = useRef(false);
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    const listen = new AbortController();
    const on = (type: string, then: () => void) =>
      addEventListener(type, then, { capture: true, signal: listen.signal });
    const up = () => {
      down.current = false;
      setTimeout(() => {
        for (const move of waiting.current.splice(0)) move();
      });
    };
    on('pointerdown', () => {
      down.current = true;
    });
    on('pointerup', up);
    on('pointercancel', up);
    return () => listen.abort();
  }, []);
  return (move: () => void) => (down.current ? waiting.current.push(move) : move());
}

export function Install({ children }: { children: ReactNode }) {
  const [values, type] = useState(START);
  const [whys, setWhys] = useState<Whys>({});
  /** After a press the focus reads the first reason. Nothing should read all the others as well. */
  const [quiet, setQuiet] = useState(false);
  const [fresh, setFresh] = useState<FieldId>();
  const [phase, go] = useState<Phase>({ is: 'none' });
  const [problem, setProblem] = useState<Problem>();
  const form = useRef<HTMLFormElement>(null);
  const part = useRef<HTMLElement>(null);
  const side = useRef<HTMLElement>(null);
  const afterClick = useAfterClick();
  const busy = phase.is === 'busy';
  const late = useLate(busy);
  // After the countdown, or with a connection, the button works again.
  useRetry(
    problem,
    useCallback(() => setProblem(undefined), []),
  );

  // What the form had before a reload, and what somebody typed before the script ran
  useLayoutEffect(() => {
    const saved = kept();
    const early = [...(form.current?.querySelectorAll('input') ?? [])].filter((input) =>
      input.type === 'radio'
        ? input.checked && !input.defaultChecked
        : input.value !== input.defaultValue,
    );
    if (saved || early.length)
      type({
        ...START,
        ...(saved && JSON.parse(saved)),
        ...Object.fromEntries(early.map(({ name, value }) => [name, value])),
      });
  }, []);

  // The styles need the height of this column to keep it in view while the form scrolls.
  useEffect(() => {
    const box = side.current;
    if (!box) return;
    const watch = new ResizeObserver(() =>
      box.style.setProperty('--side', `${box.offsetHeight}px`),
    );
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  const change = (id: FieldId | 'kind', value: string) => {
    const next = { ...values, [id]: value };
    type(next);
    keep(next);
    setQuiet(false);
    if (id !== 'kind' && value.trim() && !values[id].trim()) setFresh(id);
    const at = FIELDS.find((one) => one.id === (id === 'kind' ? 'branch' : id));
    if (at && whys[at.id] && !wrong(at, next)) setWhys({ ...whys, [at.id]: undefined });
  };
  const leave = (field: Field) => {
    const why = values[field.id].trim() && wrong(field, values);
    if (why) afterClick(() => setWhys((was) => ({ ...was, [field.id]: why })));
  };
  /** Shows the reasons and goes to the first one. */
  const mark = (found: Whys) => {
    flushSync(() => {
      setQuiet(true);
      setWhys(found);
    });
    form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus();
  };

  const submit = async () => {
    if (busy || problem?.until) return;
    setProblem(undefined);
    const found = Object.fromEntries(FIELDS.map((field) => [field.id, wrong(field, values)]));
    mark(found);
    if (Object.values(found).some(Boolean)) return;

    // The fields are closed while the page waits, and a closed field loses the focus.
    form.current?.querySelector('button')?.focus({ preventScroll: true });
    go({ is: 'busy' });
    const request = JSON.stringify(requestOf(values));
    const { data: plan, problem: refusal } = await ask<SetupPlan>('/setup-plans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: request,
    });
    if (plan) {
      flushSync(() => go({ is: 'done', plan, request }));
      part.current?.querySelector('h2')?.focus({ preventScroll: true });
      part.current?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' });
      return;
    }
    const refused = whysOf(refusal);
    flushSync(() => {
      go(phase); // a plan that was there stays
      if (Object.keys(refused).length === 0) setProblem(refusal);
    });
    mark(refused);
    // The press may have come from the plan, far below
    form.current
      ?.querySelector('[role=alert]')
      ?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  };

  const input = (field: Field, name?: string) => {
    const { id, help } = field;
    const why = whys[id];
    return (
      <>
        <input
          id={id}
          name={id}
          aria-label={name}
          value={values[id]}
          required
          disabled={busy}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={why ? true : undefined}
          aria-describedby={
            [help && `${id}-h`, why && `${id}-w`].filter(Boolean).join(' ') || undefined
          }
          onChange={(event) => change(id, event.target.value)}
          onBlur={() => leave(field)}
        />
        <div className="live" aria-live={quiet ? 'off' : 'polite'}>
          {why && (
            <p className="why" id={`${id}-w`}>
              <Icon name="circle-alert" size={18} />
              <span>
                <span className="nk-sr">Error: </span>
                {why}
              </span>
            </p>
          )}
        </div>
      </>
    );
  };
  const kind = (value: string, label: string) => (
    <label>
      <input
        type="radio"
        name="kind"
        value={value}
        checked={values.kind === value}
        disabled={busy}
        onChange={() => change('kind', value)}
      />
      {label}
    </label>
  );

  return (
    <>
      <div className="nk-75">
        {/* method: before the script runs, a press does nothing. Another method would load the page again. */}
        <form
          ref={form}
          method="dialog"
          noValidate
          aria-labelledby="title"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {FIELDS.map((field) => {
            const { id, label, help } = field;
            const look = `nk-field${whys[id] ? ' is-bad' : ''}`;
            if (id === 'branch')
              return (
                <fieldset key={id} className={look}>
                  <legend>{label}</legend>
                  <div className="opts">
                    {kind('branch', 'One branch')}
                    {kind('any_tag', 'Any tag')}
                  </div>
                  {values.kind === 'branch' ? (
                    input(field, 'Name of the branch')
                  ) : (
                    <p className="help">Whoever can push a tag can release, also an old version.</p>
                  )}
                </fieldset>
              );
            return (
              isWanted(id, values) && (
                <div key={id} className={`${look}${id === 'deployer' ? ' is-more' : ''}`}>
                  <label htmlFor={id}>{label}</label>
                  <p className="help" id={`${id}-h`}>
                    {help}
                  </p>
                  {input(field)}
                </div>
              )
            );
          })}
          <noscript>
            <p className="nk-small">Making a plan needs JavaScript.</p>
          </noscript>
          {problem && <Trouble problem={problem} form />}
          <LabelButton
            type="submit"
            labels={['Get the plan', 'Making the plan…']}
            now={busy ? 1 : 0}
            aria-disabled={busy || !!problem?.until}
            aria-busy={busy}
          />
        </form>
        <aside ref={side} className="side">
          <Rule values={values} fresh={fresh} />
          {children}
        </aside>
      </div>
      <section
        ref={part}
        id="plan"
        className={`nk-part${phase.is === 'done' ? ' is-come' : ''}`}
        aria-label="Your install plan"
      >
        {phase.is === 'done' ? (
          <Plan
            plan={phase.plan}
            old={phase.request !== JSON.stringify(requestOf(values))}
            again={submit}
          />
        ) : busy ? (
          <PlanSoon late={late} />
        ) : (
          <p className="empty">Your plan appears here.</p>
        )}
      </section>
    </>
  );
}

/** A long value is cut in the rule, never in its field. */
const cut = (value: string) => {
  if (/^[GC][A-Z2-7]{55}$/.test(value)) return short(value);
  return value.length > 30 ? `${value.slice(0, 21)}…${value.slice(-8)}` : value;
};

/** The form as the rule that the contract gets. `fresh` is the value that just filled its slot. */
function Rule({ values, fresh }: { values: Values; fresh: FieldId | undefined }) {
  const at = (id: FieldId, after?: string) => {
    const anyTag = id === 'branch' && values.kind === 'any_tag';
    const text = anyTag ? 'any tag' : cut(values[id].trim());
    return (
      <span className={id === fresh ? 'is-new' : undefined}>
        <Chip after={after} empty={!text}>
          {text || <span className="nk-sr">not filled in yet</span>}
        </Chip>
      </span>
    );
  };
  return (
    <section className="rule nk-f-grey">
      <h2 className="nk-heading">The rule you are writing</h2>
      <p className="nk-sentence is-app">
        Accept a release only from {at('repository', ',')} on {at('branch', '.')}
      </p>
      <p className="nk-sentence is-app">
        The job must come from <Chip>Nilkey's release.yml</Chip> and run in {at('environment', '.')}
      </p>
      <p className="nk-sentence is-app">
        It may call only <Chip>upgrade</Chip> on {at('target', '.')}
      </p>
    </section>
  );
}
