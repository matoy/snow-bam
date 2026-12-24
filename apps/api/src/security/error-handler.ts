import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

const CLIENT_DB_ERRORS: Record<string, { status: number; error: string }> = {
  '22P02': { status: 400, error: 'Invalid identifier or value' },
  '23503': { status: 400, error: 'Referenced record does not exist' },
  '23505': { status: 409, error: 'Duplicate value conflicts with an existing record' },
};

export function postgresErrorCode(err: unknown): string | null {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

// Translates client-caused PostgreSQL errors into 4xx responses; everything else
// is rethrown so Fastify's default handler keeps its usual response format.
export function apiErrorHandler(
  err: FastifyError,
  req: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const mapped = CLIENT_DB_ERRORS[postgresErrorCode(err) ?? ''];
  if (!mapped) throw err;
  req.log.warn({ err }, 'Rejected request with invalid database input');
  return reply.code(mapped.status).send({ error: mapped.error });
}
