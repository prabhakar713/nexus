import { configDefaults, defineConfig } from 'vitest/config';
// fixtures/phase3 holds synthetic services and sample ledgers: they are data, never tests (T40, RISKS R-16).
export default defineConfig({ test: { testTimeout: 60000, hookTimeout: 60000, exclude: [...configDefaults.exclude, 'fixtures/phase3/**', 'fixtures/pilot/**'] } });
