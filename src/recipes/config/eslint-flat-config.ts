import type { Site } from '../../core/edit.js';
import type { RecipeContext } from '../../core/recipe.js';
import { baseName, ConfigSites } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

const LEGACY_ESLINTRC_NAMES = new Set([
  '.eslintrc',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.yml',
  '.eslintrc.yaml',
]);

/**
 * nexus.cfg.eslint-flat-config (opt-in):
 * Flags legacy ESLint v8 `.eslintrc*` configuration files for migration to ESLint v9+
 * flat config (`eslint.config.mjs`). Emits a REVIEW site so custom lint rules are
 * never silently discarded.
 */
export function analyseEslintFlatConfig(file: ConfigFile, _ctx?: RecipeContext): Site[] {
  const name = baseName(file.path).toLowerCase();
  if (!LEGACY_ESLINTRC_NAMES.has(name)) return [];

  const b = new ConfigSites(file.text);
  const end = Math.min(file.text.length, Math.max(1, file.text.indexOf('\n') === -1 ? file.text.length : file.text.indexOf('\n')));
  b.review('eslint-v8-legacy-config', 0, end);
  return b.result();
}

/**
 * Generate a starter ESLint v9 `eslint.config.mjs` from a legacy `.eslintrc.json` string.
 */
export function generateEslintFlatConfigStarter(eslintrcJsonText?: string): string {
  let rulesBlock = '    rules: {},';
  let globalsComment = '';
  if (eslintrcJsonText) {
    try {
      const parsed = JSON.parse(eslintrcJsonText) as {
        rules?: Record<string, unknown>;
        env?: Record<string, boolean>;
      };
      if (parsed.rules && Object.keys(parsed.rules).length > 0) {
        const formatted = JSON.stringify(parsed.rules, null, 2)
          .split('\n')
          .map((line, idx) => (idx === 0 ? line : `    ${line}`))
          .join('\n');
        rulesBlock = `    rules: ${formatted},`;
      }
      if (parsed.env && Object.keys(parsed.env).length > 0) {
        const envs = Object.keys(parsed.env).filter((k) => parsed.env?.[k]);
        if (envs.length > 0) {
          globalsComment = `    // Migrated env targets: ${envs.join(', ')} (add \`globals\` package if needed)\n`;
        }
      }
    } catch {
      // Keep default starter if input is not JSON
    }
  }

  return [
    "import js from '@eslint/js';",
    '',
    'export default [',
    '  js.configs.recommended,',
    '  {',
    '    languageOptions: {',
    "      ecmaVersion: 'latest',",
    "      sourceType: 'module',",
    '    },',
    ...(globalsComment ? [globalsComment.trimEnd()] : []),
    rulesBlock,
    '  },',
    '];',
    '',
  ].join('\n');
}

export const eslintFlatConfigRecipe = defineConfigRecipe(
  {
    id: 'nexus.cfg.eslint-flat-config',
    description: 'Detect legacy ESLint v8 .eslintrc* files requiring migration to ESLint v9 flat config (eslint.config.mjs).',
    appliesTo: 20,
    risk: 'low',
    bankingSensitive: false,
    files: ['**/.eslintrc', '**/.eslintrc.json', '**/.eslintrc.js', '**/.eslintrc.cjs', '**/.eslintrc.yml', '**/.eslintrc.yaml'],
  },
  analyseEslintFlatConfig,
);
