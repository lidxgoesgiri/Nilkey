/** The image of the Stellar CLI. One with this digest never changes, and Stellar publishes it. */
const IMAGE = /^docker\.io\/stellar\/stellar-cli@sha256:[0-9a-f]{64}$/;
const OPTION = /^--[A-Za-z][A-Za-z0-9_-]*(=.+)?$/;

// Node has it. Its types do not.
declare const WebAssembly: {
  Module: {
    new (wasm: Uint8Array): object;
    customSections(module: object, name: string): ArrayBuffer[];
  };
};

/**
 * How to build a wasm again, as it says itself (SEP-58). The image gets the options after
 * `contract build`, and the commit as the folder `/source`.
 */
export function recipeOf(wasm: Uint8Array): { image: string; options: string[] } {
  // The compiler writes the entries of the source again. The Stellar CLI puts its own in a section
  // that starts with its version, and those are only there when it gets them as options.
  const [, ...entries] = metadataOf(wasm).find(([first]) => first?.[0] === 'cliver') ?? [];
  const valuesOf = (key: string) => entries.flatMap(([name, value]) => (name === key ? value : []));

  const [image, ...others] = valuesOf('bldimg');
  if (!image) throw new Error('This wasm does not say how to build it again');
  const options = valuesOf('bldopt');
  const isBuild = valuesOf('bldarg').length === 0 && options.every((option) => OPTION.test(option));
  if (!IMAGE.test(image) || others.length > 0 || !isBuild) {
    throw new Error(`We will not build this: ${JSON.stringify(entries)}`);
  }
  return {
    image,
    options: [...options, ...entries.map(([key, value]) => `--meta=${key}=${value}`)],
  };
}

function metadataOf(wasm: Uint8Array) {
  const sections = WebAssembly.Module.customSections(
    new WebAssembly.Module(wasm),
    'contractmetav0',
  );
  return sections.map((section) => [...entriesIn(Buffer.from(section))]);
}

/** Each entry is XDR: a zero, then a key and a value with their lengths, filled up to 4 bytes. */
function* entriesIn(section: Buffer): Generator<[key: string, value: string]> {
  let at = 0;
  const text = () => {
    const start = at + 4;
    const end = start + section.readUInt32BE(at);
    at = start + Math.ceil((end - start) / 4) * 4;
    return section.toString('utf8', start, end);
  };
  while (at < section.length) {
    at += 4;
    yield [text(), text()];
  }
}
