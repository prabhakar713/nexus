/**
 * Example Plugin 1: Custom Compatibility Rule Plugin (Task 16).
 *
 * Detects deprecated internal `legacyCryptoHash(...)` calls without producing
 * false positives on comments.
 */

import type { PluginManifest } from '../manager.js';
import type { CustomCompatFinding, CustomCompatRule } from '../enterprise-runtime.js';

export const INTERNAL_COMPAT_PLUGIN_MANIFEST: PluginManifest = {
  id: 'org.internal-legacy-api-rule',
  name: 'Internal Legacy API Compatibility Rule',
  version: '1.0.0',
  description: 'Flags deprecated internal legacyCryptoHash() calls prior to Node 24 migration.',
  author: 'platform-eng',
  category: 'compat-rule',
  supportedEngineRange: '>=1.0.0',
  supportedNodeMajors: [14, 16, 18, 20, 22, 24],
  capabilities: ['compat-rule'],
  permissions: ['read-fs'],
  entry: './internal-compat-rule-plugin.js',
};

export const internalLegacyCryptoRule: CustomCompatRule = {
  id: 'ORG-R001',
  evaluate(ctx): CustomCompatFinding[] {
    const out: CustomCompatFinding[] = [];
    const lines = ctx.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      if (/^\s*\/\//.test(lineText)) continue;
      if (/\blegacyCryptoHash\s*\(/.test(lineText)) {
        out.push({
          ruleId: 'ORG-R001',
          severity: 'high',
          confidence: 'SAFE',
          file: ctx.file,
          line: i + 1,
          evidence: 'legacyCryptoHash() call detected',
          explanation: 'Internal legacyCryptoHash helper relies on deprecated OpenSSL defaults unsupported in Node 24.',
          remediation: 'Replace with node:crypto createHash("sha256").',
          documentationUrl: 'https://nodejs.org/api/crypto.html',
        });
      }
    }
    return out;
  },
};
