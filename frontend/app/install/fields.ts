export type FieldId =
  | 'repository'
  | 'branch'
  | 'workflow_file'
  | 'environment'
  | 'cargo_package'
  | 'target'
  | 'owner'
  | 'deployer';
/** `kind` is what may release: one branch, or any tag. */
export type Values = Record<FieldId | 'kind', string>;

export type Field = { id: FieldId; label: string; help?: string; bad: string; ok: RegExp };

/** In the order of the form. `ok` is what the API accepts. Only the API knows the checksum of an address. */
export const FIELDS: Field[] = [
  {
    id: 'repository',
    label: 'Repository',
    help: 'owner/name. It has to be public.',
    bad: 'Use the form owner/name.',
    ok: /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/,
  },
  {
    id: 'branch',
    label: 'Release from',
    bad: 'Use letters, numbers, dots, dashes, underscores and slashes.',
    ok: /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/,
  },
  {
    id: 'workflow_file',
    label: 'Workflow file',
    help: 'The plan gives you this file. Choose a name that .github/workflows does not have yet.',
    bad: 'Enter a name that ends in .yml or .yaml, without a path or spaces.',
    ok: /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\.ya?ml$/,
  },
  {
    id: 'environment',
    label: 'Environment',
    help: 'Whoever approves a run in this GitHub environment approves the upgrade.',
    bad: 'Use letters, numbers, dots, dashes and underscores.',
    ok: /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/,
  },
  {
    id: 'cargo_package',
    label: 'Cargo package',
    help: 'The name in the Cargo.toml of your contract.',
    bad: 'Use letters, numbers, dashes and underscores.',
    ok: /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/,
  },
  {
    id: 'target',
    label: 'Contract to upgrade',
    help: 'Its address on testnet.',
    bad: 'This is not a contract address. It starts with C and has 56 characters.',
    ok: /^C[A-Z2-7]{55}$/,
  },
  {
    id: 'owner',
    label: 'Owner',
    help: 'Can change the rules later and take the contract back. Choose an account that needs several signatures.',
    bad: 'Enter an address that starts with G or C and has 56 characters.',
    ok: /^[GC][A-Z2-7]{55}$/,
  },
  {
    id: 'deployer',
    label: 'Account that sends the first transaction',
    help: 'Needed because the owner is a contract, and a contract cannot send a transaction.',
    bad: 'Enter an account that starts with G and has 56 characters.',
    ok: /^G[A-Z2-7]{55}$/,
  },
];

/** A field that the form shows and the request has. */
export const isWanted = (id: FieldId, values: Values) =>
  id === 'branch'
    ? values.kind === 'branch'
    : id !== 'deployer' || values.owner.trim().startsWith('C');

/** Why the API would refuse this field. */
export const wrong = ({ id, ok, bad }: Field, values: Values) =>
  isWanted(id, values) && !ok.test(values[id].trim()) ? bad : undefined;

/** The body of POST /setup-plans. */
export function requestOf(values: Values) {
  const { branch, ...rest } = Object.fromEntries(
    FIELDS.filter(({ id }) => isWanted(id, values)).map(({ id }) => [id, values[id].trim()]),
  );
  return {
    ...rest,
    ref: branch === undefined ? { kind: 'any_tag' } : { kind: 'branch', name: branch },
  };
}
