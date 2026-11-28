import { SiteBuilder, type Site } from '../../core/edit.js';
import { membersOf, objectValue, parseJsonObject, stringValue } from './json.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.legacy-provider-flag (T37, REJECTED R12): --openssl-legacy-provider and the weak-TLS flags --tls-min-v1.0 and --tls-min-v1.1 in a
 * package.json script, a Dockerfile, a compose file, a CI file, a PM2 ecosystem file or a shell script. ALWAYS REVIEW, never an edit, in either direction:
 * removing it re-exposes ERR_OSSL_EVP_UNSUPPORTED, adding it silently re-enables legacy ciphers in a bank. Node 24 still accepts all three flags (executed), so removal is a decision.
 * The proposal carries no edits; its note says to keep the flag until the algorithm is fixed. Flags in prose are ignored: in package.json only values under "scripts" count,
 * in other files a whole-line comment (# or //) is skipped and the flag must stand alone as a token. .env files are never read.
 */
const NOTE = 'This flag keeps legacy OpenSSL algorithms (for example MD4) or old TLS versions enabled. Node 24 still accepts it, so nothing breaks; removing it can bring back ERR_OSSL_EVP_UNSUPPORTED or handshake failures. Keep it until the code or build no longer needs the legacy algorithm (webpack 5 uses xxhash64), then remove it by hand; banking policy decides about legacy crypto. NEXUS does not edit it.';
const FLAG = /(?<=^|[\s"'=,;(])--(?:openssl-legacy-provider|tls-min-v1\.0|tls-min-v1\.1)(?=$|[\s"'=,;)])/g;

export const LEGACY_FLAG_GLOBS = [
  '**/package.json', '**/Dockerfile*', '**/*.dockerfile', '**/docker-compose*.{yml,yaml}', '**/compose*.{yml,yaml}', '**/.github/workflows/*.{yml,yaml}',
  '**/.gitlab-ci.yml', '**/ecosystem.config.*', '**/Procfile', '**/Jenkinsfile', '**/*.sh',
];

export function analyseLegacyProviderFlag(file: { path: string; text: string }, _ctx?: SuggestContext): Site[] {
  const b = new SiteBuilder(file.text);
  if (!file.text.includes('--')) return b.sites;
  const proposal = { edits: [], note: NOTE };
  const base = file.path.replace(/\\/g, '/').split('/').pop() ?? '';
  if (base === 'package.json') {
    const parsed = parseJsonObject(file.text);
    if (!parsed) return b.sites;
    const scripts = membersOf(parsed.sf, parsed.root).find((m) => m.name === 'scripts');
    const obj = scripts ? objectValue(scripts.value) : null;
    if (!obj) return b.sites;
    for (const m of membersOf(parsed.sf, obj)) {
      const v = stringValue(m.value);
      if (v === null) continue;
      FLAG.lastIndex = 0;
      if (FLAG.test(v)) b.leftAt('REVIEW', 'legacy-crypto-flag', m.nameStart, m.valueEnd, proposal);
    }
    return b.sites;
  }
  let pos = 0;
  for (const line of file.text.split('\n')) {
    const start = pos;
    pos += line.length + 1;
    const t = line.trimStart();
    if (t.startsWith('#') || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) continue;
    FLAG.lastIndex = 0;
    const m = FLAG.exec(line);
    if (m) b.leftAt('REVIEW', 'legacy-crypto-flag', start + m.index, start + m.index + m[0].length, proposal);
  }
  return b.sites;
}
