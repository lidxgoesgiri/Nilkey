import type { ReactNode } from 'react';
import { Data } from '@/components/parts';
import type { Found } from '@/lib/scan';
import { isSure, type Look, unclear } from './look';
import type { Refusal } from './workflows';

/** Who signs: a stored key, GitHub, or nobody that this page can see. */
export type Sign = 'key' | 'ticket' | 'none';
type Words = { title: ReactNode; text: ReactNode[] };

const LIST = new Intl.ListFormat('en-GB');
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "line 6", or "lines 6 and 10". Of many lines it names three. */
function linesOf(at: number[]) {
  const all = [...new Set(at)].sort((a, b) => a - b).map((line) => String(line + 1));
  const some = all.length > 4 ? [...all.slice(0, 3), `${all.length - 3} more`] : all;
  return `${all.length === 1 ? 'line' : 'lines'} ${LIST.format(some)}`;
}

/** "A and B, in lines 6 and 10." */
const Names = ({ of }: { of: Found[] }) => (
  <>
    {LIST.formatToParts(of.map(({ secret }) => secret)).map(({ type, value }) =>
      type === 'element' ? <Data key={value}>{value}</Data> : value,
    )}
    , in {linesOf(of.flatMap(({ from }) => from))}.
  </>
);

/** One file, in the list of all. */
export function aboutFile(file: Look): ReactNode {
  const { found, nilkey, makes, stellar } = file.says;
  if (found.length) {
    const sure = found.filter(({ by }) => by.length);
    const likely = found.filter(({ by }) => !by.length);
    return (
      <>
        {sure.length > 0 && (
          <>
            Stores <Names of={sure} />{' '}
          </>
        )}
        {likely.length > 0 && (
          <>
            Takes <Names of={likely} /> The file does not show what uses{' '}
            {likely.length > 1 ? 'them' : 'it'}.
          </>
        )}
      </>
    );
  }
  const signs = unclear(file);
  if (signs?.command)
    return (
      <>
        Runs <Data>{signs.command}</Data> in line {signs.line + 1}. {NO_KEY}
      </>
    );
  if (signs) return `Gives ${awayIn(signs.line)}`;
  if (nilkey >= 0) return 'Uses Nilkey. No stored key found.';
  if (makes) return 'Makes a new key in each run.';
  return stellar ? 'Uses the Stellar CLI. No stored key found.' : 'No Stellar key found.';
}

const RISK =
  'This is not a leak. But every action in that job can reach the key, and the key signs any call.';
const UNSEEN = 'A key on a laptop, on a server or in another repository does not show here.';
const NO_KEY = 'The file shows no stored key for it.';
const awayIn = (line: number) =>
  `secrets to a reusable workflow in line ${line + 1}. This page does not look inside that one.`;
const THERE = 'Look there to see what it signs.';

/** The answer for a repository. `shown` is the file on the paper. */
export function answerOf(files: Look[], shown: Look, isExample: boolean): Words & { sign: Sign } {
  const [first] = shown.says.found;
  const name = <span translate="no">{shown.name}</span>;
  if (first) {
    const [by] = first.by;
    const goes = (
      <>
        <Data>{shown.name}</Data> gives <Data>{first.secret}</Data> to{' '}
        {by ? (
          <>
            <Data>{by.command}</Data> in line {by.line + 1}.
          </>
        ) : (
          'something that this page does not read, such as a script or a reusable workflow.'
        )}
      </>
    );
    if (isExample)
      return {
        sign: 'key',
        title: 'This is what it looks for.',
        text: [<>A stored secret that signs on Stellar. In this example, {goes}</>, RISK],
      };

    const keys = shown.says.found.filter(({ by }) => by.length).length;
    const sure = files.filter(isSure).length;
    const keyed = files.filter(({ says }) => says.found.length).length;
    const title = !sure ? (
      <>{name} takes a secret that looks like a key.</>
    ) : keyed > 1 ? (
      `${sure} of ${files.length} workflows ${sure === 1 ? 'stores' : 'store'} a key.`
    ) : (
      <>
        {name} stores {keys > 1 ? `${keys} keys` : 'a key'}.
      </>
    );
    return { sign: 'key', title, text: [goes, by ? RISK : THERE] };
  }

  const signs = unclear(shown);
  if (signs)
    return {
      sign: 'none',
      title: 'This page cannot tell.',
      text: signs.command
        ? [
            <>
              <Data>{shown.name}</Data> runs <Data>{signs.command}</Data> in line {signs.line + 1}.{' '}
              {NO_KEY}
            </>,
            'The key can come from a script, an input of the run, or the machine that runs the job.',
          ]
        : [
            <>
              <Data>{shown.name}</Data> gives {awayIn(signs.line)}
            </>,
            THERE,
          ],
    };

  const these = files.length === 1 ? 'this workflow' : `these ${files.length} workflows`;
  if (shown.says.nilkey >= 0)
    return {
      sign: 'ticket',
      title: 'This repository uses Nilkey.',
      text: [
        `No stored key found in ${these}. GitHub signs each release, and the contract runs 21 checks on it.`,
      ],
    };
  const own = files.find(({ says }) => says.makes);
  if (own)
    return {
      sign: 'none',
      title: `No stored key found in ${these}.`,
      text: [
        <>
          <Data>{own.name}</Data> makes a new key in each run, so there is nothing to store.
        </>,
        UNSEEN,
      ],
    };
  if (files.some(({ says }) => says.stellar))
    return { sign: 'none', title: `No stored key found in ${these}.`, text: [UNSEEN] };
  return {
    sign: 'none',
    title:
      files.length === 1
        ? 'This workflow does not use the Stellar CLI.'
        : `None of ${these} use the Stellar CLI.`,
    text: [`No stored key found. ${UNSEEN}`],
  };
}

/** After the button that shows the file without a key. */
export const afterOf = (isExample: boolean): Words => ({
  title: 'With Nilkey, GitHub signs instead.',
  text: [
    'Its signature approves one exact call, and the contract runs 21 checks on it. No key is stored.',
    `${
      isExample
        ? 'A plan fills in the two addresses.'
        : 'The plan already has your repository. You add the two addresses.'
    } When the new file works, remove the key from the old one and delete the secret.`,
  ],
});

type Notice = { kind?: 'warn' | 'fail'; title: string; text: ReactNode };
export function noticeOf(refusal: Refusal): Notice {
  switch (refusal.why) {
    case 'empty':
      return {
        title: 'This repository has no workflows.',
        text: (
          <>
            There is nothing to read in <Data>.github/workflows</Data>. If you release from a
            laptop, the key is there.
          </>
        ),
      };
    case 'hidden':
      return {
        kind: 'fail',
        title: 'GitHub does not show this repository to everyone.',
        text: 'Check the name. This page cannot read a private repository.',
      };
    case 'limit':
      return {
        kind: 'warn',
        title: 'GitHub takes no more questions from your network for now.',
        text: `It answers 60 an hour without an account. Try again in ${
          refusal.minutes < 60 ? count(refusal.minutes, 'minute') : 'an hour'
        }.`,
      };
    case 'silent':
      return {
        kind: 'fail',
        title: 'GitHub did not answer.',
        text: 'Your input is still here. Try again in a moment.',
      };
  }
}
