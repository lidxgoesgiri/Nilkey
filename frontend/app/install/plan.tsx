import { CopyIcons, useCopy } from '@/components/copy';
import { Icon } from '@/components/icon';
import { Button, Data, Digit, FactTable, Notice, Tag, Value, Wait } from '@/components/parts';
import { LATE } from '@/components/trouble';
import type { SetupPlan } from '@/lib/api';
import { short } from '@/lib/format';

/** Splits a text around what `pattern` finds, and draws each find. */
const draw = (
  text: string,
  pattern: RegExp,
  find: (found: string, key: number) => React.ReactNode,
) => text.split(pattern).map((part, i) => (i % 2 ? find(part, i) : part));

/** A sentence of the API has code between backticks, and whole addresses, which are short here. */
const prose = (text: string) =>
  draw(text, /(`[^`]+`|\b[GC][A-Z2-7]{55}\b)/, (found, key) =>
    found.startsWith('`') ? (
      <Data key={key}>{found.slice(1, -1)}</Data>
    ) : (
      <span key={key} className="nk-data" title={found} translate="no">
        {short(found)}
      </span>
    ),
  );

/** A line never ends inside the name of an option. */
const command = (text: string) =>
  draw(text, /(?<=^|\s)(--?[a-z][\w-]*|--)(?=\s|$)/, (found, key) => (
    <span key={key} className="flag">
      {found}
    </span>
  ));

function save(file: string, text: string) {
  const link = document.createElement('a');
  link.href = `data:text/yaml;charset=utf-8,${encodeURIComponent(text)}`;
  link.download = file;
  link.click();
}

/** A command, or a file. The code scrolls inside its block, so the buttons stay in view. */
function Block({ text, n, file, off }: { text: string; n: number; file?: string; off: boolean }) {
  const { copy, said, copied } = useCopy(text);
  return (
    <div className={`nk-code cmd${file ? ' is-file' : ''}`}>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for fields, this only needs a name */}
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: long code scrolls with the arrow keys
        tabIndex={0}
        role="group"
        translate="no"
        aria-label={file ? `The file ${file}` : `Command of step ${n}`}
      >
        {file ? text : command(text)}
      </pre>
      <div className="acts">
        <Button
          className={`nk-btn2 nk-btn-s${copied ? ' is-copied' : ''}`}
          aria-disabled={off}
          onClick={() => off || copy()}
        >
          <span className="nk-swap">
            <CopyIcons />
          </span>
          {file ? 'Copy workflow' : 'Copy command'}
        </Button>
        <span className="said nk-small" role="status">
          {said}
        </span>
        {file && (
          <Button
            className="nk-btn2 nk-btn-s"
            aria-disabled={off}
            onClick={() => off || save(file, text)}
          >
            <Icon name="download" size={18} />
            Download {file}
          </Button>
        )}
      </div>
    </div>
  );
}

type Props = {
  plan: SetupPlan;
  /** The form has changed since. The plan can be read, but not copied. */
  old: boolean;
  again: () => void;
};

/** Three parts come one after the other: who releases, what to fix, and the steps. */
export function Plan({ plan, old, again }: Props) {
  const file = plan.workflow.path.replace(/^.*\//, '');
  const look = old ? 'is-old' : '';
  return (
    <>
      <div className={look}>
        <div className="head">
          <h2 className="nk-heading" tabIndex={-1}>
            Your install plan
          </h2>
          <Tag>Testnet</Tag>
        </div>
        <FactTable
          rows={[
            [
              'Release account',
              <Value key="account" what="address of the release account" off={old}>
                {plan.account}
              </Value>,
            ],
            ['Network', 'Stellar testnet'],
            ['Rule number', plan.rule_id],
          ]}
        />
      </div>
      <div role="status">
        {old && (
          <Notice
            kind="warn"
            title="You changed the form."
            action={
              <Button className="nk-btn-s" onClick={again}>
                Get the plan
              </Button>
            }
          >
            Get the plan again.
          </Notice>
        )}
      </div>
      {plan.warnings.length > 0 && (
        <div className={`warn is-2nd ${look}`}>
          {plan.warnings.map(({ code, message }, i) => (
            <Notice key={code} kind="warn" title={i ? 'Also check this' : 'Fix this first'}>
              {prose(message)}
            </Notice>
          ))}
        </div>
      )}
      <div className={`trust is-2nd ${look}`}>
        <p>
          <strong>
            Run the commands on your computer, in bash. This page never asks for a key.
          </strong>
        </p>
        <p>
          The plan decides who can release your contract. When that contract matters, make the plan
          with your own server.
        </p>
      </div>
      <ol className={`steps is-3rd ${look}`}>
        {plan.steps.map(({ title, details, command }, i) => (
          <li key={title} className={`nk-step nk-f-${i === 2 ? 'blue' : 'grey'}`}>
            <Digit n={i + 1} />
            <div className="in">
              <h3 className="nk-heading">{title}</h3>
              <p>{prose(details)}</p>
              {i === 1 && (
                <p>
                  <strong>
                    Do not skip this step. After the next one, only the owner can correct a mistake.
                  </strong>
                </p>
              )}
              {command && <Block text={command} n={i + 1} off={old} />}
              {i === plan.steps.length - 1 && (
                <Block text={plan.workflow.yaml} n={i + 1} file={file} off={old} />
              )}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

export const PlanSoon = ({ late }: { late: boolean }) => (
  <div className="nk-soon">
    <p className="nk-late" role="status">
      {late ? LATE : 'Making the plan…'}
    </p>
    <ol className="steps" aria-hidden="true">
      {[1, 2, 3, 4].map((n) => (
        <li key={n} className="nk-step nk-f-grey">
          <Digit n={n} />
          <div className="in">
            <Wait w="min(260px, 100%)" h="24px" />
            <Wait w="90%" />
            <Wait w="100%" h="48px" />
          </div>
        </li>
      ))}
    </ol>
  </div>
);
