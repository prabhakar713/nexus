import type { CommandResult } from '../core/cmd.js';

/**
 * A refusal: a state-changing command that would not write, or a read that cannot derive state (SPEC 4.5). It carries a machine code from the
 * reason-code index (SPEC section 9), a short message and optional structured detail. A refusal NEVER echoes a rejected input value.
 * Handlers throw it (or return refusalResult(...)); the command wrapper turns it into exit 2 with the code on stderr and a JSON document on stdout.
 */
export class Refusal extends Error {
  constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'Refusal';
  }
}

export function refusalResult(r: Refusal, kind: string): CommandResult {
  return {
    exitCode: 2,
    stdout: { schema: 1, kind, refused: true, code: r.code, message: r.message, ...r.extra },
    stderr: [`${r.code}: ${r.message}`],
  };
}

/** Runs a handler body; a thrown Refusal becomes exit 2 (nothing printed on stdout other than the refusal document). Other errors propagate (exit 2 "nexus: <message>"). */
export async function guarded(kind: string, body: () => CommandResult | Promise<CommandResult>): Promise<CommandResult> {
  try {
    return await body();
  } catch (e) {
    if (e instanceof Refusal) return refusalResult(e, kind);
    throw e;
  }
}

/** Parses an ISO-8601 instant ("2026-11-28T00:00:00Z" or with milliseconds) into the chain form with milliseconds and Z. */
export function parseInstant(value: string | undefined, flag: string, clock: () => Date): string {
  if (value === undefined) return clock().toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Refusal('LABEL_REJECTED', `${flag} must be an ISO-8601 instant such as 2026-11-28T00:00:00Z`);
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Refusal('LABEL_REJECTED', `${flag} is not a real date`);
  return new Date(t).toISOString();
}
