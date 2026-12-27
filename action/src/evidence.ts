import { describeError, type NilkeyError, type ReleaseReceipt } from '@nilkey/sdk';
import { inspectAuthEntry } from '@stellar/stellar-sdk';
import type { ActionError, Inputs } from './inputs.ts';

/** What a run did. All of it is missing when the contract had the wasm already. */
export interface Outcome {
  release?: Partial<ReleaseReceipt> | undefined;
  error?: unknown;
}

export type Evidence = ReturnType<typeof evidenceOf>;

/** What a run was asked to do. */
interface Request
  extends Pick<Inputs, 'network' | 'account' | 'ruleId' | 'contract'>,
    Partial<Pick<Inputs, 'publication' | 'newContract' | 'approval'>> {
  call: string;
  wasmHash?: Uint8Array;
}

/** Everything that someone needs to check the run, whether it released anything or not. */
export function evidenceOf(inputs: Request | undefined, { release, error }: Outcome) {
  const failure = error as Partial<NilkeyError> | ActionError | undefined;
  const { txHash, attempt } = (failure ?? {}) as Partial<NilkeyError>;
  const { digest, identity, token } = release ?? attempt ?? {};
  // In parts, so that nobody takes it for a leaked secret. It can approve nothing but this call.
  const [header, payload, signature] = token?.split('.') ?? [];
  return {
    network: inputs?.network,
    account: inputs?.account,
    rule_id: inputs?.ruleId,
    contract: inputs?.contract,
    call: inputs?.call,
    registry_name: inputs?.publication?.name,
    registry_version: inputs?.publication?.version,
    new_contract: inputs?.newContract,
    wasm_hash: hex(inputs?.wasmHash),
    tx_hash: release?.txHash ?? txHash,
    ledger: release?.ledger,
    fee: release?.fee?.toString(),
    instructions: release?.instructions,
    approved_by: release && inputs?.approval && inspectAuthEntry(inputs.approval).address,
    digest: hex(digest),
    identity: hex(identity),
    token: token && { header, payload, signature },
    error: failure && describe(failure, Boolean(inputs?.publication)),
  };
}

/** What the Stellar Registry means by its codes. The SDK explains those of our contracts. */
const REGISTRY_ERRORS: Record<number, string> = {
  1: 'Nobody has published under this name.',
  3: 'Somebody else has this name. Choose another one.',
  5: 'It has a contract with this name already. Choose another one.',
  8: 'The version has to be higher than the newest one.',
  11: 'It has this wasm already, maybe under another name. Release another commit.',
};

function describe(error: Partial<NilkeyError> | ActionError, inRegistry: boolean) {
  const contract_error = 'contractError' in error ? error.contractError : undefined;
  const reason = inRegistry && REGISTRY_ERRORS[contract_error ?? 0];
  return {
    code: error.code ?? 'unexpected',
    stage: 'stage' in error ? error.stage : undefined,
    contract_error,
    message: reason
      ? `Refused by the Registry with its error ${contract_error}. ${reason}`
      : describeError(error),
  };
}

const hex = (bytes: Uint8Array | undefined) => bytes && Buffer.from(bytes).toString('hex');

/** The code of the policy when somebody whom the rule names did not sign. */
const SIGNERS_MISSING = 4105;

/** For that person. The command builds the commit again before it signs. */
function howToApprove(evidence: Evidence, payload = ''): string {
  const { account, rule_id, contract, wasm_hash } = evidence;
  const { repository, sha } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return `
The new code is for the contract \`${contract}\`. That person reads what has changed since the last
release, then runs this in a clone of Nilkey. It builds the commit again, compares the two files and
prints the approval.

\`\`\`
npm run approve -- --account ${account} --rule ${rule_id} --repository ${repository} --commit ${sha} --wasm-sha256 ${wasm_hash}
\`\`\`
`;
}

/** The page of the run shows this. */
export function summaryOf(evidence: Evidence): string {
  const { network, account, rule_id, contract, wasm_hash, tx_hash, ledger, fee, error } = evidence;
  const { registry_name: name, registry_version: version, approved_by, token } = evidence;
  const { new_contract } = evidence;
  if (error) {
    const isUnapproved = error.contract_error === SIGNERS_MISSING && token && !name;
    const help = isUnapproved ? howToApprove(evidence, token.payload) : '';
    return `### Not released\n\n${error.message}\n${help}`;
  }

  const explorer = `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : network}`;
  const id = new_contract ?? contract;
  const target = `[\`${id}\`](${explorer}/contract/${id})`;
  const signers = approved_by ? `this run and \`${approved_by}\`` : 'this run';
  if (!tx_hash) {
    const state = name ? `The newest version of \`${name}\` is already` : `${target} already runs`;
    return `### Nothing to release\n\n${state} \`${wasm_hash}\`.\n`;
  }
  const title = new_contract ? 'Deployed' : name ? 'Published' : 'Released';
  return `### ${title}

| | |
| --- | --- |
${name ? `| Name | \`${name}\` ${version} |\n` : ''}\
| ${title === 'Published' ? 'Registry' : 'Contract'} | ${target} |
| Wasm | \`${wasm_hash}\` |
| Transaction | [\`${tx_hash}\`](${explorer}/tx/${tx_hash}) in ledger ${ledger} |
| Signed by | ${signers}, for rule ${rule_id} of [\`${account}\`](${explorer}/contract/${account}) |
| Fee | ${Number(fee) / 10_000_000} XLM |
`;
}
