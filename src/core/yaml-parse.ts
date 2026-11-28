import { parse } from 'yaml';

/** Alias expansion stops here. Set in code so a library default cannot reopen it (SEC-025). */
export const YAML_MAX_ALIAS_COUNT = 100;
/** A configuration document larger than this is not parsed. One scalar over this size is inside a document over this size. */
export const YAML_MAX_CHARS = 1024 * 1024;

/**
 * Parse YAML from a project. `maxAliasCount` is explicit. A document over 1 MiB is refused before parsing.
 * The returned value is the document only; this does not merge keys into `Object.prototype`.
 */
export function parseYamlBounded(text: string): unknown {
  if (text.length > YAML_MAX_CHARS) throw new Error('YAML document is larger than 1 MiB');
  return parse(text, { maxAliasCount: YAML_MAX_ALIAS_COUNT });
}
