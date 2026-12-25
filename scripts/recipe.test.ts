import { readFileSync } from 'node:fs';
import { xdr } from '@stellar/stellar-sdk';
import { expect, test } from 'vitest';
import { recipeOf } from './recipe.ts';

type Entries = [key: string, value: string][];

/** A wasm without code. The compiler writes its own section, and the Stellar CLI adds another. */
const wasmWith = (...sections: Entries[]) =>
  Buffer.concat([Buffer.from('0061736d01000000', 'hex'), ...sections.map(section)]);

function section(entries: Entries) {
  const encoded = entries.map(([key, val]) =>
    xdr.ScMetaEntry.scMetaV0(new xdr.ScMetaV0({ key, val })).toXdr(),
  );
  const name = Buffer.from('contractmetav0');
  const content = Buffer.concat([Buffer.from([name.length]), name, ...encoded]);
  // The length as LEB128, in two bytes.
  return Buffer.concat([
    Buffer.from([0, (content.length & 0x7f) | 0x80, content.length >> 7]),
    content,
  ]);
}

const image = `docker.io/stellar/stellar-cli@sha256:${'e5'.repeat(32)}`;
const compiler: Entries = [
  ['rsver', '1.100.1'],
  ['Description', 'of the author'],
];
const cli: Entries = [
  ['cliver', '30.1.0'],
  ['source_repo', 'github:octo/token'],
  ['source_sha256', 'ab'.repeat(32)],
  ['bldimg', image],
  ['bldopt', '--locked'],
  ['bldopt', '--package=token'],
];
const withEntry = (key: string, value: string): Entries => [...cli, [key, value]];
const withImage = (other: string): Entries =>
  cli.map(([key, value]) => [key, key === 'bldimg' ? other : value]);

test('builds again with the same options, and writes the same entries', () => {
  expect(recipeOf(wasmWith(compiler, cli))).toEqual({
    image,
    options: ['--locked', '--package=token'],
    entries: [
      '--meta=source_repo=github:octo/token',
      `--meta=source_sha256=${'ab'.repeat(32)}`,
      `--meta=bldimg=${image}`,
      '--meta=bldopt=--locked',
      '--meta=bldopt=--package=token',
    ],
  });
});

test('builds again what the shared workflow built', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  const [, pinned = ''] = workflow.match(/\bIMAGE: (\S+)/) ?? [];
  const [, list = ''] = workflow.match(/\boptions=\((.*)\)/) ?? [];
  // One list goes to the build and into the wasm, so both have the same options.
  expect(workflow).toMatch(/"\$IMAGE" contract build "\$\{options\[@\]\}"/);
  expect(workflow).toMatch(/"bldimg=\$IMAGE" "\$\{options\[@\]\/#\/--meta=bldopt=\}"/);

  const inputs = list.replace('$DIRECTORY', 'contracts/token').replace('$PACKAGE', 'token');
  const options = inputs.replaceAll('"', '').split(' ');
  const written = [
    ...cli.filter(([key]) => !key.startsWith('bld')),
    ['bldimg', pinned],
    ...options.map((option) => ['bldopt', option]),
  ] as Entries;
  const recipe = recipeOf(wasmWith(compiler, written));
  expect(recipe.image).toBe(pinned);
  expect(recipe.options).toEqual(options);
});

test.each<[string, Entries[]]>([
  ['no entries', []],
  ['no entries of the CLI', [compiler]],
  ['no image', [compiler, cli.filter(([key]) => key !== 'bldimg')]],
])('needs a recipe, so not a wasm with %s', (_, sections) => {
  expect(() => recipeOf(wasmWith(...sections))).toThrow(/does not say how to build it again/);
});

// An image could answer with any wasm, and an argument could start another command than a build.
test.each<[string, Entries]>([
  ['an image of others', withImage(image.replace('stellar/', 'mallory/'))],
  ['an image that can change', withImage('docker.io/stellar/stellar-cli:30.1.0')],
  ['two images', withEntry('bldimg', image)],
  ['another command', withEntry('bldarg', 'version')],
  ['an option that is none', withEntry('bldopt', 'archive')],
  // This one gives another contract from the same commit.
  ['an option that the shared workflow never uses', withEntry('bldopt', '--features=dev')],
])('refuses %s', (_, entries) => {
  expect(() => recipeOf(wasmWith(compiler, entries))).toThrow(/will not build/);
});

// The wasm can come from somebody who wants the person to read "ok".
test.each([
  ['a new line', '\nok     build'],
  ['a command for the terminal', '\u001b[8m'],
  ['the same command in one sign', '\u009b8m'],
  ['a change of direction', '\u202e'],
])('refuses %s in the text of a wasm, and does not print it', (_, text) => {
  for (const entry of [withEntry('source_repo', text), withEntry('bldopt', `--package=a${text}`)]) {
    const read = () => recipeOf(wasmWith(compiler, entry));
    expect(read).toThrow(/^We will not build this: [ -~]+$/);
  }
});
