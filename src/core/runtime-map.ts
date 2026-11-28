import path from 'node:path';
import { listMatching, readSourceFile } from './files.js';
import { resolveDeclared } from './node-version.js';
import { parseYamlBounded } from './yaml-parse.js';
import { analyseRuntimeText, RUNTIME_IGNORE } from './runtime-bump.js';
import { K8S_GLOB, k8sNodePins } from '../scanner/index.js';
import { TARGET_MAJOR } from './target.js';

export interface RuntimeSelectorEntry {
  file: string;
  selector: string;
  kind:
    | 'engines.node'
    | 'volta.node'
    | 'devEngines.runtime'
    | 'packageManager'
    | 'nvmrc'
    | 'node-version'
    | 'n-node-version'
    | 'tool-versions'
    | 'mise-toml'
    | 'dockerfile'
    | 'compose'
    | 'github-actions'
    | 'jenkins'
    | 'gitlab-ci'
    | 'k8s-helm'
    | 'shell-script'
    | 'process-manager';
  rawValue: string;
  parsedMajor: number | null;
  alignedWithTarget: boolean;
  editableByBumpRuntime: boolean;
}

export interface RuntimeMapReport {
  dir: string;
  target: number;
  aligned: boolean;
  selectorCount: number;
  driftedCount: number;
  selectors: RuntimeSelectorEntry[];
}

function majorOfRaw(raw: string): number | null {
  const direct = /^v?(\d+)/.exec(raw.trim());
  const r = resolveDeclared(raw);
  if (r.major !== null) return r.major;
  return direct ? Number(direct[1]) : null;
}

/** Collect every Node.js runtime or toolchain selector in a repository (`M085`). Read-only. */
export async function buildRuntimeMap(dir: string, target: number = TARGET_MAJOR): Promise<RuntimeMapReport> {
  const root = path.resolve(dir);
  const selectors: RuntimeSelectorEntry[] = [];

  const read = (rel: string): string | null => {
    const r = readSourceFile(path.join(root, rel));
    return r.status === 'ok' ? r.text : null;
  };

  const add = (
    file: string,
    selector: string,
    kind: RuntimeSelectorEntry['kind'],
    rawValue: string,
    editableByBumpRuntime: boolean,
  ): void => {
    const parsedMajor = majorOfRaw(rawValue);
    const alignedWithTarget = kind === 'packageManager' ? true : (parsedMajor !== null && parsedMajor >= target);
    selectors.push({ file, selector, kind, rawValue, parsedMajor, alignedWithTarget, editableByBumpRuntime });
  };

  for (const rel of await listMatching(root, ['**/package.json'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    try {
      const pkg = JSON.parse(text) as {
        engines?: { node?: unknown };
        volta?: { node?: unknown };
        devEngines?: { runtime?: unknown };
        packageManager?: unknown;
      } | null;
      if (typeof pkg?.engines?.node === 'string') {
        add(rel, 'engines.node', 'engines.node', pkg.engines.node, true);
      }
      if (typeof pkg?.volta?.node === 'string') {
        add(rel, 'volta.node', 'volta.node', pkg.volta.node, true);
      }
      const devRt = pkg?.devEngines?.runtime;
      const entries = Array.isArray(devRt) ? devRt : (devRt && typeof devRt === 'object' ? [devRt] : []);
      for (const e of entries) {
        if (e && typeof e === 'object' && (e as { name?: unknown }).name === 'node' && typeof (e as { version?: unknown }).version === 'string') {
          add(rel, 'devEngines.runtime', 'devEngines.runtime', String((e as { version: string }).version), true);
        }
      }
      if (typeof pkg?.packageManager === 'string') {
        add(rel, 'packageManager', 'packageManager', pkg.packageManager, false);
      }
    } catch { /* invalid JSON handled by scan */ }
  }

  for (const rel of await listMatching(root, ['**/.nvmrc', '**/.node-version', '**/.n-node-version'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    const base = path.basename(rel);
    const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0 && !l.startsWith('#'));
    if (line) {
      const kind: RuntimeSelectorEntry['kind'] =
        base === '.nvmrc' ? 'nvmrc' : base === '.n-node-version' ? 'n-node-version' : 'node-version';
      add(rel, base, kind, line, true);
    }
  }

  for (const rel of await listMatching(root, ['**/.tool-versions'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(nodejs|node)\s+(\S+)/.exec(line);
      if (m) add(rel, `.tool-versions (${m[1]})`, 'tool-versions', m[2]!, true);
    }
  }

  for (const rel of await listMatching(root, ['**/.mise.toml', '**/mise.toml'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    let inTools = false;
    for (const line of text.split(/\r?\n/)) {
      const sec = /^\s*\[([^\]]+)\]/.exec(line);
      if (sec) { inTools = sec[1]!.trim() === 'tools'; continue; }
      if (!inTools) continue;
      const m = /^\s*(nodejs|node)\s*=\s*["']([^"']+)["']/.exec(line);
      if (m) add(rel, rel, 'mise-toml', m[2]!, true);
    }
  }

  for (const rel of await listMatching(root, ['**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*FROM\s+(?:--\S+\s+)*(\S+)/i.exec(line);
      if (!m) continue;
      const ref = m[1]!;
      if (/(?:^|\/)node:([^\s@]+)/.test(ref)) {
        const tag = ref.slice(ref.lastIndexOf(':') + 1).split('@')[0]!;
        const analysis = analyseRuntimeText(rel, `FROM ${ref}\n`);
        const editable = analysis.sites.some((s) => s.confidence === 'SAFE');
        add(rel, 'Dockerfile', 'dockerfile', tag, editable);
      }
    }
  }

  for (const rel of await listMatching(root, ['**/{docker-compose,compose}*.{yml,yaml}'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    try {
      const doc = parseYamlBounded(text) as { services?: Record<string, { image?: unknown }> } | null;
      for (const [svcName, svc] of Object.entries(doc?.services ?? {})) {
        if (typeof svc?.image === 'string' && /(?:^|\/)node:(\S+)/.test(svc.image)) {
          const tag = svc.image.slice(svc.image.lastIndexOf(':') + 1).split('@')[0]!;
          add(rel, `compose:${svcName}`, 'compose', tag, false);
        }
      }
    } catch { /* skip broken YAML */ }
  }

  for (const rel of await listMatching(root, ['**/.github/workflows/*.{yml,yaml}'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    const analysis = analyseRuntimeText(rel, text);
    for (const m of text.matchAll(/node-version:\s*["']?([^\s"'\n]+)["']?/g)) {
      const raw = m[1]!;
      const editable = analysis.sites.some((s) => s.confidence === 'SAFE');
      add(rel, '.github/workflows', 'github-actions', raw, editable);
    }
  }

  for (const rel of await listMatching(root, ['**/Jenkinsfile*'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const m of text.matchAll(/nodejs\s+['"]([^'"]+)['"]|NODE_VERSION\s*=\s*['"]([^'"]+)['"]/gi)) {
      add(rel, 'Jenkinsfile', 'jenkins', m[1] ?? m[2]!, false);
    }
  }

  for (const rel of await listMatching(root, ['**/.gitlab-ci.yml'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const m of text.matchAll(/(?:^|[\s/])node:([^\s"']+)/g)) {
      add(rel, '.gitlab-ci.yml', 'gitlab-ci', m[1]!, false);
    }
  }

  for (const rel of await listMatching(root, K8S_GLOB, RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const pin of k8sNodePins(text)) {
      add(rel, 'k8s-helm', 'k8s-helm', pin, false);
    }
  }

  for (const rel of await listMatching(root, ['**/*.sh'], RUNTIME_IGNORE)) {
    const text = read(rel);
    if (!text) continue;
    for (const m of text.matchAll(/\bnvm\s+use\s+(v?\d+(?:\.\d+){0,2})/g)) {
      add(rel, 'shell-nvm', 'shell-script', m[1]!, false);
    }
  }

  selectors.sort((a, b) => a.file.localeCompare(b.file) || a.selector.localeCompare(b.selector) || a.rawValue.localeCompare(b.rawValue));
  const driftedCount = selectors.filter((s) => !s.alignedWithTarget).length;
  return {
    dir: root,
    target,
    aligned: driftedCount === 0,
    selectorCount: selectors.length,
    driftedCount,
    selectors,
  };
}
