import { NilkeyError } from '@nilkey/sdk';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

const KINDS = {
  'invalid-request': [400, 'The request does not follow the schema'],
  'not-found': [404, 'There is nothing at this address'],
  'payload-too-large': [413, 'The body is too large'],
  'unsupported-media-type': [415, 'The body has to be JSON'],
  'repository-unavailable': [422, 'GitHub does not show this repository to everyone'],
  'target-unsupported': [422, 'Nilkey cannot release this contract'],
  'not-a-release': [422, 'This transaction is not a release'],
  'rate-limited': [429, 'Too many requests'],
  'cooldown-active': [429, 'The last live release was less than five minutes ago'],
  internal: [500, 'Something went wrong here'],
  'upstream-failed': [502, 'The Stellar node or GitHub does not answer'],
  'database-unavailable': [503, 'The database does not answer'],
  'live-releases-disabled': [503, 'This server cannot start workflow runs'],
  'upstream-timeout': [504, 'The Stellar node or GitHub takes too long to answer'],
} as const;
type Kind = keyof typeof KINDS;

interface ProblemDetails {
  errors?: { field: string; problem: string }[];
  last_live_release_id?: string;
}

/** An answer other than success, in the form of RFC 9457. */
export class Problem extends Error {
  readonly kind: Kind;
  readonly details: ProblemDetails;

  constructor(kind: Kind, detail?: string, details: ProblemDetails = {}) {
    super(detail);
    this.kind = kind;
    this.details = details;
  }
}

/** Codes of a failed connection, of the driver and of a Postgres that cannot take more work. */
const NO_DATABASE = /^((?!ERR_)E[A-Z_]+|CONNECT.*|08...|53...|57P..)$/;

/**
 * Whether the Stellar node failed. Its client throws an error of its own when there is no answer.
 * When the node answers with an error it throws that one, a plain object with a negative code.
 */
export const isNodeFailure = ({ name, code }: { name?: string; code?: string | number }) =>
  name === 'AxiosError' || Number(code) < 0;

function problemOf(error: Error): Problem {
  if (error instanceof Problem) return error;
  if (error instanceof NilkeyError && error.code === 'rpc_unavailable') {
    return new Problem('upstream-failed', error.message);
  }
  const { name, message, code, validation, ...rest } = error as FastifyError;
  const { validationContext, statusCode = 500 } = rest;
  if (isNodeFailure(error)) return new Problem('upstream-failed', `Stellar node: ${message}`);
  if (NO_DATABASE.test(code)) return new Problem('database-unavailable');
  if (validation) {
    const errors = validation.map(({ instancePath, message = 'is not valid' }) => ({
      field: `${validationContext}${instancePath.replaceAll('/', '.')}`,
      problem: message,
    }));
    return new Problem('invalid-request', undefined, { errors });
  }
  if (statusCode === 413) return new Problem('payload-too-large');
  if (statusCode === 415) return new Problem('unsupported-media-type');
  return statusCode < 500 ? new Problem('invalid-request', message) : new Problem('internal');
}

export function answerWithProblem(error: Error, request: FastifyRequest, reply: FastifyReply) {
  const { kind, message, details } = problemOf(error);
  const [status, title] = KINDS[kind];
  if (status >= 500) request.log.error(error, kind);
  const detail = message || undefined;
  const body = { type: `/problems/${kind}`, title, status, detail, request_id: request.id };
  return reply
    .status(status)
    .type('application/problem+json')
    .send({ ...body, ...details });
}

export const ProblemSchema = Type.Object(
  {
    type: Type.String({ examples: ['/problems/not-found'] }),
    title: Type.String(),
    status: Type.Integer(),
    detail: Type.Optional(Type.String()),
    request_id: Type.String(),
    errors: Type.Optional(
      Type.Array(Type.Object({ field: Type.String(), problem: Type.String() }), {
        description: 'Which parts of the request are wrong',
      }),
    ),
    last_live_release_id: Type.Optional(
      Type.String({ description: 'With `cooldown-active`: the run to look at instead' }),
    ),
  },
  { $id: 'Problem', description: 'An error in the form of RFC 9457' },
);

/** The responses of a route that can end with these problems. Every route has the first two. */
export function problems(...kinds: Kind[]): Record<never, never> {
  const responses: Record<number, { description: string; content: unknown }> = {};
  for (const kind of ['rate-limited', 'internal', ...kinds] as const) {
    const [status, title] = KINDS[kind];
    const other = responses[status];
    const description = other ? `${other.description}. Or: ${title}` : title;
    const content = { 'application/problem+json': { schema: Type.Ref('Problem') } };
    responses[status] = { description, content };
  }
  return responses;
}
