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
  /** Its name, or `secrets[…]` when the name depends on the run. */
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
  /** The line that gives secrets, maybe a key, to a workflow in another repository, or -1. */
  gives: number;
  /** The first command that takes a key, wherever that comes from. */
  signs: { command: string; line: number } | undefined;
  /** The keys that reach a command come first. */
  found: Found[];
};

const CLI = /\b(?:stellar|soroban)(?:-cli\b|\s+(?:contract|keys|tx|registry|token)\b)/;
const SIGNS =
  /\b(?:stellar|soroban)\s+(?:contract\s+(?:(?:asset\s+)?deploy|upload|install|invoke|extend|restore)|tx\s+(?:new|sign|op(?:eration)?\s+add)|token\s+[a-z-]+|message\s+sign|registry\s+(?:publish|deploy|register\S*|create\S*)|(?:keys|config\s+identity)\s+add)\b/g;

/** ${{ … }} */
const VALUE = String.raw`\$\{\{(?:(?!\$\{\{|\}\})[^])*\}\}`;
const VALUES = new RegExp(VALUE, 'g');
/** One of them, or a variable of the shell. */
const WORD = String.raw`["']?(${VALUE}|\$\{?(?:env:)?\w+)`;
const FLAGGED = new RegExp(
  String.raw`\s(-s|--source(?:-account)?|--sign-with-key)(?:\s+|=)${WORD}`,
  'g',
);
/** What goes into the key store. Right after `add` is the name of the key. */
const STORED = new RegExp(
  String.raw`(\badd\s+|\s--(?!secret-key|seed-phrase)[\w-]+\s+)?(?<=[\s"'(<]|_SECRET_KEY=)${WORD}`,
  'g',
);
/** The secrets that an expression can give, without those that it only compares or tests. */
const SECRET =
  /(?<![\w.-]|![\s(]*|[!=]=\s*)secrets(?:\.([A-Za-z_]\w*)\b|\[([^[\]]+)\])(?!\s*(?:[!=]=|&&))/g;

/** Nobody can sign with a secret of this name. */
const OPEN = /^GITHUB_TOKEN$|(?:ADDRESS|PUBLIC|PUBLIC_?KEY|PUBKEY)$/i;
/** Names that say what they are, for a key that goes to a script, and names that say something else. */
const NAMED =
  /(?:STELLAR|SOROBAN|DEPLOY|ADMIN|TESTNET|MAINNET|FUTURENET)\w*(?:SECRET|SEED|PRIVATE|KEY|MNEMONIC)|(?:SECRET|SEED|PRIVATE|MNEMONIC)\w*(?:STELLAR|SOROBAN|DEPLOY|ADMIN)/i;
const OTHER =
  /^(?:EVM|ETH|ETHEREUM|SOLANA)_|SSH|GPG|JWT|PUBLIC|PUBKEY|ADDRESS|CONTRACT|PASSPHRASE|URL|RPC|TOKEN|WEBHOOK|NETWORK|API_?KEY|_ID$/i;
/** In `secrets[…]` only what is in quotes says that. The network, for example, chooses between two keys. */
const isOther = (name = '') =>
  OTHER.test(
    name.startsWith('secrets[')
      ? Array.from(name.matchAll(/'([^']*)'/g), ([, text]) => text).join(' ')
      : name,
  );
/** This is enough when `uses` says that the key goes to something for Stellar. */
const KEY = /(?:SECRET|SIGN(?:ING|ER)?)_?KEY|SEED|MNEMONIC/i;
const isNamed = (name = '', uses = '') =>
  (NAMED.test(name) || (KEY.test(name) && /\b(?:stellar|soroban)/i.test(uses))) && !isOther(name);

/** An action or a reusable workflow in another repository. The file does not show what it does with a key. */
const ELSEWHERE = /^\s*(?:-\s+)?uses:\s*["']?(?!\.)([^\s"'#]+)/;
const isWorkflow = (uses = '') => uses.includes('/.github/workflows/');

/** What an empty line or a comment has instead of a column. */
const NONE = Number.POSITIVE_INFINITY;
type Line = {
  text: string;
  /** Where its key starts. In a list that is after the dash. */
  left: number;
  isItem: boolean;
  /** The nearest line above that is further left. -1: there is none. */
  parent: number;
  /** See blockOf. */
  block?: Block;
};
type Block = {
  from: number;
  to: number;
  /** The action or the reusable workflow that it runs, when that is in another repository. */
  uses?: string | undefined;
};

function linesOf(text: string) {
  const all: Line[] = [];
  for (const line of text.split(/\r?\n/)) {
    const start = line.match(/^\s*(?:-\s+)?/)?.[0] ?? '';
    const left = /^\s*(?:#|$)/.test(line) ? NONE : start.length;
    let parent = all.length - 1;
    for (let above = all[parent]; above && above.left >= left; above = all[parent])
      parent = above.parent;
    all.push({ text: line, left, isItem: start.includes('-'), parent });
  }
  return all;
}

/** Lines that the shell reads as one, without comments. `parts` says where each line starts in `text`. */
type Command = {
  text: string;
  /** Where it starts in the text of all. */
  at: number;
  parts: { line: number; start: number }[];
};

function commandsOf(lines: Line[]) {
  const all: Command[] = [];
  let goesOn = false;
  /** Of a YAML key with a text. The lines that are further right belong to that text. */
  let key = NONE;
  for (const [line, { text, left }] of lines.entries()) {
    if (left === NONE) continue;
    let open = all.at(-1);
    if (!open || !(goesOn || left > key)) {
      open = { text: '', at: open ? open.at + open.text.length : 0, parts: [] };
      all.push(open);
      // Not after `run: |`. There each line is a command.
      const hasText = /^\s*(?:-\s+)?["']?[\w-]+["']?:\s+[^\s|#&]/.test(text);
      key = hasText ? left : NONE;
    }
    open.parts.push({ line, start: open.text.length });
    open.text += text.replace(/\\\s*$/, ' ');
    // `run: |` starts a block. Any other | at the end is a pipe.
    goesOn = /\\\s*$/.test(text) || (/\|\s*$/.test(text) && !/:\s*\|\s*$/.test(text));
  }
  return all;
}
const partOf = ({ parts }: Command, index: number) =>
  parts.findLast(({ start }) => start <= index) ?? { line: 0, start: 0 };

/** The step, the job or the file that the key in line `at` belongs to: every line around it that is not further left. */
function blockOf(lines: Line[], at: number): Block {
  const one = lines[at];
  if (!one) return { from: 0, to: lines.length };
  if (one.block) return one.block;
  const isInside = (i: number) => (lines[i]?.left ?? -1) >= one.left;
  const starts = (i: number) => lines[i]?.isItem && lines[i]?.left === one.left;
  let from = at;
  let to = at;
  while (!starts(from) && isInside(from - 1)) from -= 1;
  while (!starts(to + 1) && isInside(to + 1)) to += 1;
  const keys = lines.slice(from, to + 1).filter(({ left }) => left === one.left);
  const uses = keys.map(({ text }) => text.match(ELSEWHERE)?.[1]).find(Boolean);
  const block = { from, to, uses };
  for (const key of keys) key.block = block;
  return block;
}
/** What gets the values in line `at`, when that is in another repository. */
const callAt = (lines: Line[], at: number): string | undefined =>
  lines[at] && (blockOf(lines, at).uses ?? callAt(lines, lines[at].parent));

/** The variable or the input that gets what comes after `before` in line `at`, and the lines that can read it. */
function variableOf(lines: Line[], at: number, before: string) {
  const line = lines[at];
  const name = before.match(/([A-Za-z_][\w-]*)["']?\s*:\s*["']?$/)?.[1]?.replaceAll('-', '_');
  // `env: { A: … }`, or a line for each of them
  const isEnv = /^\s*(?:-\s+)?(?:env|with|secrets):\s*(&)?/;
  const env = line && !isEnv.test(line.text) ? line.parent : at;
  const [is, anchor] = lines[env]?.text.match(isEnv) ?? [];
  // `env: &a` is for every step that says `env: *a`
  if (name && is) return { name, ...blockOf(lines, anchor ? -1 : env) };

  const shell = before.match(/(?<![\w-])([A-Za-z_]\w*)=["']?$/)?.[1];
  // It can go on to the next steps through GITHUB_ENV, but not to another job
  let steps = at;
  while (lines[steps] && !/^\s*steps:/.test(lines[steps]?.text ?? ''))
    steps = lines[steps]?.parent ?? -1;
  return shell ? { name: shell, ...blockOf(lines, steps) } : undefined;
}

/** Where a command gets its key: at a place in the text of all, or from a variable. */
type Key = { use: number; from: (number | string | undefined)[] };

/** The commands that sign in these lines. */
function callsOf(lines: Command): { command: string; line: number; keys: Key[] }[] {
  if (/^\s*(?:-\s+)?(?:name|description):/.test(lines.text)) return [];
  // In an expression && and || do not end a command
  const text = lines.text.replace(VALUES, (value) => value.replace(/[;|&]/g, ' '));
  const ends = Array.from(text.matchAll(/&&|\|\||;/g), ({ index }) => index);
  const calls = [...text.matchAll(SIGNS)];

  let next = 0;
  return calls.flatMap(({ 0: command, index }, i) => {
    const isStore = /(?:keys|identity)\s+add$/.test(command);
    while ((ends[next] ?? NONE) < index) next += 1;
    const start = Math.max(ends[next - 1] ?? 0, calls[i - 1]?.index ?? 0);
    const end = Math.min((isStore && ends[next]) || NONE, calls[i + 1]?.index ?? NONE);
    // A pipe can bring the key to the store. A flag comes after the command.
    const from = isStore ? start : index;
    const own = text.slice(from, end);
    const isPrinted = /\b(?:echo|printf)\b[^|$]*$/.test(text.slice(start, index).slice(-300));
    if (isPrinted || /\s--(?:build-only|help)\b/.test(own)) return [];

    const isSigned = /\s--sign-with/.test(own);
    const isKey = ({ 1: flag, index }: RegExpExecArray) => {
      if (isStore) return !flag;
      if (isSigned) return flag === '--sign-with-key';
      return flag !== '-s' || !/[;|&]/.test(own.slice(0, index)); // curl has it too
    };
    const words = [...own.matchAll(isStore ? STORED : FLAGGED)].filter(isKey);
    const keys = words.map(({ 0: all, 2: word = '', index }): Key => {
      const at = from + index + all.length - word.length;
      const [, shell, env] = word.match(/^\$\{?(?:env:)?(\w+)|\benv\.(\w+)/) ?? [];
      return { use: partOf(lines, at).line, from: [lines.at + at, shell ?? env] };
    });

    // The CLI also reads variables by itself, when no flag says something else
    const isSourced = /\s(?:-s|--source(?:-account)?)[\s=]/.test(own);
    const itself = isStore
      ? ['SECRET_KEY']
      : [isSourced ? '' : 'ACCOUNT', isSigned ? '' : 'SIGN_WITH_KEY'];
    const { line } = partOf(lines, index);
    for (const name of itself)
      if (name) keys.push({ use: line, from: [`STELLAR_${name}`, `SOROBAN_${name}`] });
    return [{ command: command.replace(/\s+/g, ' '), line, keys }];
  });
}

export function scan(text: string): Scan {
  const lines = linesOf(text);
  const commands = commandsOf(lines);
  const whole = commands.map((command) => command.text).join('\n');
  const isAboutStellar = /stellar|soroban/i.test(whole);

  let signs: Scan['signs'];
  const uses = new Map<Key['from'][number], Use[]>();
  for (const command of commands)
    for (const { keys, ...call } of callsOf(command)) {
      signs ??= call;
      for (const { use, from } of keys)
        for (const one of from) {
          const all = uses.get(one) ?? [];
          all.push({ ...call, use });
          uses.set(one, all);
        }
    }

  let gives = lines.findIndex(
    ({ text }, i) => /^\s*secrets:\s*["']?inherit\b/.test(text) && isWorkflow(callAt(lines, i)),
  );

  const found = new Map<string, { names: Set<string>; from: Set<number>; by: Map<number, Use> }>();
  for (const command of commands) {
    if (/^\s*(?:-\s+)?if:/.test(command.text)) continue;
    for (const { 0: value, index } of command.text.matchAll(VALUES)) {
      const secrets = Array.from(
        value.matchAll(SECRET),
        ([, name, other = '']) =>
          name ?? other.match(/^\s*'(\w+)'\s*$/)?.[1] ?? `secrets[${other.trim()}]`,
      ).filter((secret) => !OPEN.test(secret));
      if (!secrets.length) continue;

      const { line, start } = partOf(command, index);
      const before = command.text.slice(Math.max(start, index - 200), index);
      const { name, from = 0, to = 0 } = variableOf(lines, line, before) ?? {};
      const call = callAt(lines, line);
      const read = (name && uses.get(name)) || [];
      const by = [
        ...(uses.get(command.at + index) ?? []),
        ...read.filter((use) => from <= use.line && use.line <= to),
      ];
      for (const secret of secrets) {
        const isLikely = isNamed(secret, call) || (isNamed(name, call) && !isOther(secret));
        if (!by.length && !(isAboutStellar && isLikely)) {
          if (gives < 0 && isWorkflow(call) && !isOther(secret) && !isOther(name)) gives = line;
          continue;
        }
        const one = found.get(secret) ?? { names: new Set(), from: new Set(), by: new Map() };
        found.set(secret, one);
        if (name) one.names.add(name);
        one.from.add(line);
        for (const use of by) if (!one.by.has(use.line)) one.by.set(use.line, use);
      }
    }
  }

  return {
    stellar: CLI.test(whole),
    makes: /\b(?:stellar|soroban)\s+(?:keys|config\s+identity)\s+generate\b/.test(whole),
    nilkey: lines.findIndex(
      ({ text, left }) => left < NONE && /uses:\s*['"]?lidxgoesgiri\/Nilkey\//i.test(text),
    ),
    gives,
    signs,
    found: Array.from(found, ([secret, { names, from, by }]) => ({
      secret,
      names: [...names],
      from: [...from],
      by: [...by.values()],
    })).sort((a, b) => Number(!a.by.length) - Number(!b.by.length)),
  };
}
