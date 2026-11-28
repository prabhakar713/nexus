/**
 * NEXUS_FORBID_OVERRIDES support (T56, UX design 04 section 8 and 01). When the variable is "1", a command refuses the four override
 * flags with NX-E120 (exit 2). The override flags have NO short aliases and no config or environment equivalent, so this list is complete.
 * The variable is read by name only (the value is compared to "1", never printed). `upgrade` calls assertOverridesAllowed with the flags the
 * operator passed.
 */
import { NexusRefusal } from './error-catalogue.js';

/** Every flag a person uses to override a gate. No short aliases exist. */
export const OVERRIDE_FLAGS = ['--yes', '--accept-dep', '--accept-baseline-failure', '--restart'] as const;

export function overridesForbidden(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NEXUS_FORBID_OVERRIDES === '1';
}

/** Normalise a flag as typed (`--yes`, `--accept-dep=name`) to its flag name. */
function flagName(f: string): string {
  const i = f.indexOf('=');
  return i > 0 ? f.slice(0, i) : f;
}

/** The override flags present in `flags` (as typed on the command line or as option names), in the order OVERRIDE_FLAGS lists them. */
export function overrideFlagsIn(flags: readonly string[]): string[] {
  const set = new Set(flags.map(flagName));
  return OVERRIDE_FLAGS.filter((f) => set.has(f));
}

/**
 * Throws NexusRefusal NX-E120 when NEXUS_FORBID_OVERRIDES=1 and `flags` holds an override flag. Does nothing otherwise.
 * `env` is injectable for tests. The message names the flags, never any value.
 */
export function assertOverridesAllowed(flags: string[], env: NodeJS.ProcessEnv = process.env): void {
  if (!overridesForbidden(env)) return;
  const used = overrideFlagsIn(flags);
  if (used.length === 0) return;
  throw new NexusRefusal('NX-E120', `Overrides are disabled in this session (${used.join(', ')}).`);
}
