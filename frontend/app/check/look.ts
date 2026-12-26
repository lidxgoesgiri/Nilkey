import { type Scan, scan } from '@/lib/scan';
import type { WorkflowFile } from './workflows';

/** A workflow file, and what the rule says about it. */
export type Look = WorkflowFile & { lines: string[]; says: Scan };

/** Of a longer line the paper shows the start. No browser can lay out one of 500 KB. */
const LONGEST = 2000;

export const look = (file: WorkflowFile): Look => ({
  ...file,
  lines: file.text
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.slice(0, LONGEST)),
  says: scan(file.text),
});

/** The file shows which command gets the key. */
export const isSure = ({ says }: Look) => says.found.some(({ by }) => by.length > 0);

/** The command that signs, when the file does not show its key. Or the line that gives secrets to another repository. */
export const unclear = ({ says }: Look): { command?: string; line: number } | undefined => {
  const { found, makes, signs, gives } = says;
  if (found.length) return undefined;
  return signs && !makes ? signs : gives < 0 ? undefined : { line: gives };
};

const rank = (file: Look) => {
  const { found, nilkey, stellar } = file.says;
  if (isSure(file)) return 0;
  if (found.length) return 1;
  const signs = unclear(file);
  if (signs) return signs.command ? 2 : 3;
  if (nilkey >= 0) return 4;
  return stellar ? 5 : 6;
};
/** Of two files with the same rank, the one that is about a release. */
const topic = ({ name }: Look) => (/^deploy\./.test(name) ? 0 : /^release\./.test(name) ? 1 : 2);

/** The file that matters most comes first. */
export const inOrder = (files: WorkflowFile[]) =>
  files
    .map(look)
    .sort((a, b) => rank(a) - rank(b) || topic(a) - topic(b) || a.name.localeCompare(b.name));

/** A name that .github/workflows does not have yet. */
export const newName = (files: Look[]) =>
  files.some(({ name }) => name === 'release.yml') ? 'nilkey-release.yml' : 'release.yml';

/** The Cargo package has the name of its file. With a _ in it nobody knows whether Cargo.toml has a dash there. */
export const packageOf = ({ text }: Look) =>
  text.match(/\/([a-z0-9]+)(?:\.optimized)?\.wasm\b/)?.[1];
