import { Fragment, type ReactNode } from 'react';
import { CheckList } from '@/components/checks';
import { Icon } from '@/components/icon';
import { Page } from '@/components/page';
import { ButtonLink, Digit, Tag, TextLink } from '@/components/parts';
import { rowsOf, Ticket } from '@/components/ticket';
import { Wake } from '@/components/wake';
import MEASURED from '@/data/measured.json';
import { checkOf, nameOf } from '@/lib/checks';
import { ATTACKS, attack, EARLIER, EARLIER_TEXT, NETWORK, RECORDED } from '@/lib/data';
import { date, short } from '@/lib/format';
import { factsOf } from '@/lib/token';
import { vars } from '@/lib/vars';
import { Panel } from './_home/hero';
import { CountUp } from './_home/numbers';
import { RawToken } from './_home/token';
import './home.css';
import './home-motion.css';

const { release, claims, facts, raw } = RECORDED;
const DAY = date(release.token.issued_at);
const SECONDS = (Date.parse(release.closed_at) - Date.parse(release.token.issued_at)) / 1000;

const Actions = () => (
  <div className="acts">
    <ButtonLink href="/lab">Run an attack</ButtonLink>
    <ButtonLink href="/install" className="nk-btn2">
      Plan your install
    </ButtonLink>
  </div>
);

const Contract = () => (
  <span>
    Contract{' '}
    <span className="nk-data" title={release.call.contract}>
      {short(release.call.contract)}
    </span>
  </span>
);

/** Both words are there, so the line keeps its width while one takes over from the other. */
const Outcome = () => (
  <>
    <span className="was" aria-hidden="true">
      Waiting for the approval
    </span>
    <span className="now">
      <Icon name="check" />
      Upgraded in ledger {release.ledger}
    </span>
  </>
);

/** A long value may break after a sign, not inside a word. */
const Soft = ({ children }: { children: string }) =>
  children.split(/(?<=[/:.@])(?=.)/).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one constant text
    <span key={i}>
      {part}
      <wbr />
    </span>
  ));

/** The piece of a claim that the ticket shows. The scene lets it travel there. */
const Part = ({ children }: { children: string }) => <span className="part">{children}</span>;

const [workflowPath = '', workflowRef = ''] = claims.job_workflow_ref.split('@');
const CLAIMS: [name: string, value: ReactNode, used?: boolean][] = [
  ['repository', <Part key="r">{claims.repository}</Part>, true],
  [
    'job_workflow_ref',
    <>
      <span className="nw">
        …/
        <wbr />
        <Part>{workflowPath.split('/').pop() ?? ''}</Part>@
      </span>
      <wbr />
      <span className="nw">
        <Soft>{workflowRef}</Soft>
      </span>
    </>,
    true,
  ],
  ['environment', <Part key="e">{claims.environment}</Part>, true],
  [
    'aud',
    <>
      <Soft>{claims.aud.slice(0, -64)}</Soft>
      <Part>{short(facts.hash)}</Part>
    </>,
    true,
  ],
  ...['ref', 'event_name', 'run_id', 'run_attempt', 'runner_environment', 'iss'].map(
    (name): [string, ReactNode] => [name, <Soft key={name}>{String(claims[name])}</Soft>],
  ),
];

/** One sentence of the rule. The values slide in one after the other. */
const Says = ({ parts }: { parts: (string | [value: string, after: string])[] }) => (
  <p className="nk-sentence">
    {parts.map((part, i) => (
      <Fragment key={String(part)}>
        {typeof part === 'string' ? (
          <span className="w">{part}</span>
        ) : (
          <span className="nk-keep">
            <span className="spot">
              <span className="nk-chip" style={vars({ '--k': (i - 1) / 2 })}>
                {part[0]}
              </span>
            </span>
            <span className="w">{part[1]}</span>
          </span>
        )}{' '}
      </Fragment>
    ))}
  </p>
);

const { functions, workflow: RULE } = NETWORK.demo_rule;

const STEPS = [
  ['Create the release account', "A contract that accepts GitHub's signature. You stay its owner."],
  [
    'Test the key of the owner',
    'This changes nothing. It proves that you can still change the rules later.',
  ],
  [
    'Hand the contract over',
    'The release account becomes the admin. The old key of the admin has no rights anymore.',
  ],
  ['Commit the workflow', 'Start a run in GitHub Actions. The run gets its own approval.'],
];

const LIMITS = [
  'It does not limit what new code can do. Permission to upgrade is full control.',
  'It does not prove that the code comes from the commit. It proves which run asked for it.',
  'It does not remove your trust in GitHub, or in the admins of your repository.',
  'It does not hide the run. The token stays public, with the names of the repository and of the GitHub user.',
];

const holes = (count: number, kind: 'passed' | 'refused') =>
  Array.from({ length: count }, (_, i) => (
    <i
      // biome-ignore lint/suspicious/noArrayIndexKey: a row of equal holes
      key={i}
      className={`nk-hole is-${kind}`}
      style={vars({ '--l': 1, '--c': i + 1, '--i': i })}
    />
  ));

// A second token of the same repository, from a run in another environment
const OTHER = attack('other-environment');
const STOP = checkOf(OTHER.expected.code);

export default function Home() {
  return (
    <Page field="blue" className="home">
      <Wake />
      <section className="hero nk-f-blue" data-bar="blue">
        <div className="nk-wrap">
          <h1 className="nk-display">Upgrade your contract without a stored key.</h1>
          <div className="grid">
            <div className="say">
              <div>
                <p className="nk-lead">
                  GitHub signs one approval for one exact call. A contract on Stellar runs 21 checks
                  on it before anything changes.
                </p>
                <Actions />
              </div>
              <p className="nk-small">Testnet only. Not audited.</p>
            </div>
            <Panel
              tag={`Recorded · ${DAY}`}
              rows={rowsOf(facts)}
              contract={<Contract />}
              state={<Outcome />}
              url={release.links.transaction}
            />
          </div>
        </div>
      </section>

      <section className="sec problem nk-f-white">
        <div className="nk-wrap">
          <h2 className="nk-title">
            At least 88 public repositories keep a secret key in GitHub to deploy Stellar contracts.
          </h2>
          <p className="nk-lead">Whoever gets that key can replace the contract.</p>
          <div
            className="keys"
            role="img"
            aria-label="88 keys, one for each repository. 22 of them are darker."
          >
            {Array.from({ length: 8 }, (_, row) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: eight equal rows
              <span key={row} style={vars({ '--r': row })}>
                {Array.from({ length: 11 }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: eleven equal keys
                  <i key={i} className={row < 2 ? 'is-ours' : undefined} />
                ))}
              </span>
            ))}
          </div>
          <small className="nk-small nk-muted">
            GitHub code search, 22 December 2026. We read 210 files and checked 22 of the 88
            repositories by hand: the darker keys.
          </small>
        </div>
      </section>

      <section className="split-track">
        <div className="split">
          <div className="nk-f-grey">
            <div>
              <h2 className="nk-title">GitHub's signed token becomes the approval.</h2>
              <p className="nk-lead">
                A workflow run can ask GitHub for a signed token. The token names the repository,
                the workflow, the branch and the environment. Nilkey adds the hash of the one call
                that it may approve.
              </p>
            </div>
            <div className="in">
              <h3 className="nk-small">What GitHub signs</h3>
              <div className="stack">
                <RawToken token={raw} />
                <table className="nk-claims">
                  <tbody>
                    {CLAIMS.map(([name, value, used], i) => (
                      <tr
                        key={name}
                        className={used ? 'is-used' : undefined}
                        style={vars({ '--i': i })}
                      >
                        <th scope="row">{name}</th>
                        <td className="nk-data">{value}</td>
                        <td className="go">{used && <Icon name="arrow-right" size={18} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="side nk-f-blue">
            <div>
              <h3 className="nk-small">What the contract reads</h3>
              <Ticket
                className="is-auto"
                rows={rowsOf(facts).map(([name, value]) => [
                  name,
                  <span key={name} className="fly">
                    {value}
                  </span>,
                ])}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="run nk-f-blue" data-bar="blue">
        <div className="track">
          <div className="pin">
            <div className="nk-wrap scene">
              <h2 className="hd hd1 nk-title">The contract runs 21 checks, in order.</h2>
              <div className="block b1">
                <p className="sub sub1">
                  <Tag>Recorded on {DAY}</Tag>
                </p>
                <div className="tk tk1">
                  <Ticket className="is-auto is-xl" rows={rowsOf(facts)} state={21} />
                </div>
                <div className="end">
                  <h3 className="hd hd2 nk-heading">All 21 pass, so the contract upgrades.</h3>
                  <p className="ln ln1 nk-small">
                    <Contract />
                    <span className="state">
                      <Outcome />
                    </span>
                  </p>
                </div>
                <CheckList className="cl cl1" state={21} before />
              </div>
              <div className="block b2">
                <h3 className="hd hd3 nk-heading">Same repository, another environment.</h3>
                <p className="sub sub3">GitHub signed this token too.</p>
                <div className="tk tk2">
                  <Ticket
                    className="is-auto is-xl"
                    rows={rowsOf(factsOf(OTHER.input.token.claims))}
                    state={{ refused: STOP }}
                    wrong={nameOf(STOP)}
                  />
                </div>
                <div className="end">
                  <h3 className="hd hd4 nk-heading">
                    Check {STOP} fails. The contract stays as it is.
                  </h3>
                  <p className="ln ln2">
                    <span className="code">
                      {OTHER.expected.code} {OTHER.expected.name}
                    </span>
                  </p>
                </div>
                <CheckList className="cl cl2" state={{ refused: STOP }} before />
              </div>
              <TextLink className="try in" href={`/lab?attack=${OTHER.id}`}>
                Try it yourself in the Lab
              </TextLink>
            </div>
          </div>
        </div>
        <div className="nk-wrap">
          <TextLink className="try after" href={`/lab?attack=${OTHER.id}`}>
            Try it yourself in the Lab
          </TextLink>
        </div>
      </section>

      <section className="sec rule nk-f-white">
        <div className="nk-wrap">
          <h2 className="nk-title">The owner writes the rule once.</h2>
          <div className="three">
            <Says
              parts={[
                'Accept a release only from',
                [RULE.repository, ','],
                'on',
                [RULE.ref.replace('refs/heads/', ''), '.'],
              ]}
            />
            <Says
              parts={[
                'The job must come from',
                [RULE.file, ''],
                'and run in',
                [RULE.environment, '.'],
              ]}
            />
            <Says
              parts={[
                'It may call only',
                [functions.join(', '), ''],
                'on',
                [short(NETWORK.contracts.demo_app.id), '.'],
              ]}
            />
            <p className="nk-muted">This is the rule of our demo contract, as it is on testnet.</p>
          </div>
        </div>
      </section>

      <section className="sec steps nk-f-grey">
        <div className="nk-wrap">
          <h2 className="nk-title">Four steps to remove the key.</h2>
          <ol className="cards">
            {STEPS.map(([title, text], i) => (
              <li
                key={title}
                className={`card nk-f-${i === 2 ? 'blue' : 'white'}`}
                style={vars({ '--i': i })}
              >
                <Digit n={i + 1} />
                <div className="txt">
                  <h3 className="nk-title">{title}</h3>
                  <p className="nk-lead">{text}</p>
                </div>
              </li>
            ))}
          </ol>
          <ButtonLink href="/install">Plan your install</ButtonLink>
        </div>
      </section>

      <section className="sec numbers nk-f-white">
        <div className="nk-wrap">
          <h2 className="nk-title">One recorded release, measured.</h2>
          <ul>
            <CountUp value={21} mark={holes(21, 'passed')}>
              checks passed
            </CountUp>
            <CountUp value={ATTACKS.length} mark={holes(ATTACKS.length, 'refused')}>
              attacks that the contract refuses. Run them yourself.
            </CountUp>
            <CountUp
              value={MEASURED.instructions_million}
              unit="million"
              mark={
                <b>
                  <i style={vars({ '--to': MEASURED.percent / 100 })} />
                </b>
              }
            >
              instructions, {MEASURED.percent}% of what a transaction may use
            </CountUp>
            <CountUp
              value={SECONDS}
              unit="s"
              real
              mark={
                <b className="is-real">
                  {Array.from({ length: SECONDS }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: one bar for each second
                    <i key={i} style={vars({ '--i': i })} />
                  ))}
                </b>
              }
            >
              from GitHub's token to the closed ledger
            </CountUp>
          </ul>
          <p className="nk-small nk-muted">
            From run {release.source.run_id} on {DAY}.{EARLIER && ` ${EARLIER_TEXT}`}
          </p>
        </div>
      </section>

      <section className="sec limits nk-f-grey">
        <div className="nk-wrap">
          <h2 className="nk-title">What Nilkey does not do.</h2>
          <ul>
            {LIMITS.map((text) => (
              <li key={text} className="nk-lead">
                {text}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="sec close nk-f-blue" data-bar="blue">
        <div className="nk-wrap">
          <h2 className="nk-title">After the upgrade, there is no key left to steal.</h2>
          <div className="row">
            <Actions />
            <Ticket className="is-auto is-xl" rows={rowsOf(facts)} state={21} edge hidden />
          </div>
        </div>
      </section>
    </Page>
  );
}
