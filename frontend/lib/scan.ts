/**
 * Finds the GitHub secrets that a workflow uses to sign on Stellar. It reads the text of the file and
 * runs nothing, so it does not see what a script does. All line numbers start at 0.
 */

/** A command of the Stellar CLI that gets the key. */
export type Use = {
  /** Without its arguments, such as `stellar contract deploy`. */
  command: string;
  /** Where the command starts, and where the key is in it. */
  line: number;
  use: number;
};

export type Found = {
  secret: string;
  /** The variables that hold it. */
  names: string[];
  /** Where the file takes it from the secrets of the repository. */
  from: number[];
  /** Empty when the file does not show which command gets the key. */
  by: Use[];
};

export type Scan = {
  /** The file uses the Stellar CLI. */
  stellar: boolean;
  /** The run makes a key of its own, so nobody stores one. */
  makes: boolean;
  /** The line that calls our workflow, or -1. */
  nilkey: number;
  /** The keys that reach a command come first. */
  found: Found[];
};

const CLI = /\b(?:stellar|soroban)\s+(?:contract|keys|tx|registry)\b/;
const SIGNS =
  /\b(?:stellar|soroban)\s+(?:contract\s+(?:deploy|upload|install|invoke|extend|restore)|tx\s+(?:new|sign|send)|registry\s+(?:publish|deploy|register\S*|create\S*)|keys\s+add)\b/;
/** The CLI reads these variables by itself: in each command that signs, and in `keys add`. */
const OWN = /^(?:STELLAR|SOROBAN)_(?:ACCOUNT|SIGN_WITH_KEY)$/;
const OWN_ADD = /^(?:STELLAR|SOROBAN)_SECRET_KEY$/;
/** Names of secrets that nobody can sign with on Stellar. */
const OPEN =
  /^(?:EVM|ETH|ETHEREUM|SOLANA)_|PUBLIC|PUBKEY|ADDRESS|CONTRACT|PASSPHRASE|URL|RPC|TOKEN|WEBHOOK|NETWORK|API_?KEY|_ID$/i;
/** Names that say what they are, for a key that goes to a script. */
const NAMED =
  /(?:STELLAR|SOROBAN|DEPLOY|ADMIN|TESTNET|MAINNET|FUTURENET)\w*(?:SECRET|SEED|PRIVATE|KEY|MNEMONIC)|(?:SECRET|SEED|PRIVATE|MNEMONIC)\w*(?:STELLAR|SOROBAN|DEPLOY|ADMIN)/i;
/** ${{ … }} */
const VALUE = /\$\{\{(?:[^}]|\}(?!\}))*\}\}/g;
const SECRET = /\bsecrets(?:\.([A-Za-z_]\w*)|\[\s*['"](\w+)['"]\s*\])/g;

const isEmpty = (line = '') => /^\s*(?:#|$)/.test(line);
/** Where the key of a line starts. In a list that is after the dash. */
const column = (line = '') => line.match(/^\s*(?:-\s+)?/)?.[0].length ?? 0;
/** The line only asks whether the secret is there. Nothing gets the key. */
const isQuestion = (line = '', value: string) =>
  /^\s*(?:-\s+)?if:/.test(line) || (/[!=]=/.test(value) && !value.includes('&&'));

/** Lines that the shell reads as one, without comments. `parts` says where each line starts in `text`. */
type Command = { first: number; text: string; parts: { line: number; start: number }[] };

function commandsOf(lines: string[]) {
  const all: Command[] = [];
  let open: Command | undefined;
  for (const [i, line] of lines.entries()) {
    if (isEmpty(line)) continue;
    if (!open) {
      open = { first: i, text: '', parts: [] };
      all.push(open);
    }
    open.parts.push({ line: i, start: open.text.length });
    open.text += line.replace(/\\\s*$/, ' ');
    // `run: |` starts a block. Any other | at the end is a pipe.
    const goesOn = /\\\s*$/.test(line) || (/\|\s*$/.test(line) && !/:\s*\|\s*$/.test(line));
    if (!goesOn) open = undefined;
  }
  return all;
}
const lineOf = ({ first, parts }: Command, index: number) =>
  parts.findLast(({ start }) => start <= index)?.line ?? first;

/** The nearest line above that is further left. -1: there is none. */
function parentOf(lines: string[], at: number) {
  const left = column(lines[at]);
  let i = at - 1;
  while (i >= 0 && (isEmpty(lines[i]) || column(lines[i]) >= left)) i -= 1;
  return i;
}

/** The step, the job or the file that the key in line `at` belongs to: every line around it that is not further left. */
function blockOf(lines: string[], at: number) {
  const left = column(lines[at]);
  const starts = (i: number) => /^\s*-\s/.test(lines[i] ?? '') && column(lines[i]) === left;
  const isInside = (i: number) => isEmpty(lines[i]) || column(lines[i]) >= left;
  let from = at;
  let to = at;
  while (from > 0 && !starts(from) && isInside(from - 1)) from -= 1;
  while (to < lines.length - 1 && isInside(to + 1) && !starts(to + 1)) to += 1;
  return { from, to };
}

/** The variable that gets the secret in line `at`, and the lines that can read it. */
function variableOf(lines: string[], at: number) {
  const line = lines[at] ?? '';
  const name = line.match(/^\s*(?:-\s+)?([A-Za-z_]\w*)\s*:/)?.[1];
  const parent = parentOf(lines, at);
  if (name && /^\s*(?:-\s+)?env:\s*(?:#.*)?$/.test(lines[parent] ?? ''))
    return { name, ...blockOf(lines, parent) };

  const shell = line.match(/([A-Za-z_]\w*)=['"]?\$\{\{/)?.[1];
  if (!shell) return;
  // It can go on to the next steps through GITHUB_ENV, but not to another job
  let steps = at;
  while (steps >= 0 && !/^\s*steps:/.test(lines[steps] ?? '')) steps = parentOf(lines, steps);
  return { name: shell, ...(steps < 0 ? { from: 0, to: lines.length } : blockOf(lines, steps)) };
}

/** The commands that sign with the secret in line `at`: its own, or those that read its variable. */
function usesOf(
  command: Command,
  at: number,
  variable: ReturnType<typeof variableOf>,
  commands: Command[],
): Use[] {
  const own = SIGNS.exec(command.text);
  if (own) return [{ command: own[0], line: lineOf(command, own.index), use: at }];
  if (!variable) return [];
  const { name, from, to } = variable;
  const reads = new RegExp(`\\$\\{?${name}\\b|\\$\\{\\{\\s*env\\.${name}\\b`);
  return commands.flatMap((other) => {
    const cli = SIGNS.exec(other.text);
    const read = other.text.search(reads);
    if (other === command || other.first < from || other.first > to) return [];
    if (!cli) return [];
    if (read < 0 && !(cli[0].endsWith('add') ? OWN_ADD : OWN).test(name)) return [];
    const line = lineOf(other, cli.index);
    return [{ command: cli[0], line, use: read < 0 ? line : lineOf(other, read) }];
  });
}

export function scan(text: string): Scan {
  const lines = text.split(/\r?\n/);
  const commands = commandsOf(lines);
  const whole = commands.map((command) => command.text).join('\n');
  const isAboutStellar = /stellar|soroban/i.test(whole);

  const found = new Map<string, Found>();
  for (const command of commands)
    for (const value of command.text.matchAll(VALUE))
      for (const [, dot, bracket] of value[0].matchAll(SECRET)) {
        const secret = dot ?? bracket ?? '';
        const at = lineOf(command, value.index);
        if (secret === 'GITHUB_TOKEN' || OPEN.test(secret)) continue;
        if (isQuestion(lines[at], value[0])) continue;

        const variable = variableOf(lines, at);
        const uses = usesOf(command, at, variable, commands);
        const isNamed = NAMED.test(secret) || NAMED.test(variable?.name ?? '');
        if (!uses.length && !(isAboutStellar && isNamed)) continue;

        const one = found.get(secret) ?? { secret, names: [], from: [], by: [] };
        found.set(secret, one);
        if (variable && !one.names.includes(variable.name)) one.names.push(variable.name);
        if (!one.from.includes(at)) one.from.push(at);
        for (const use of uses)
          if (!one.by.some(({ line }) => line === use.line))
            one.by.push({ ...use, command: use.command.replace(/\s+/g, ' ') });
      }

  return {
    stellar: CLI.test(whole),
    makes: /\b(?:stellar|soroban)\s+keys\s+generate\b/.test(whole),
    nilkey: lines.findIndex(
      (line) => !isEmpty(line) && /uses:\s*['"]?lidxgoesgiri\/Nilkey\//i.test(line),
    ),
    found: [...found.values()].sort((a, b) => Number(!a.by.length) - Number(!b.by.length)),
  };
}
