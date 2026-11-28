// SYNTHETIC FIXTURE. Import assertions (removed in Node 22; the 'with' keyword replaces them).
import limits from './limits.json' assert { type: 'json' };

export const maxItems = limits.maxItems;

export async function lazyLimits() {
  const m = await import('./limits.json', { assert: { type: 'json' } });
  return m.default;
}
