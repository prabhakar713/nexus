/**
 * WS5.2 Helm & Kubernetes Node.js Runtime Analyzer (Static / Read-Only).
 *
 * Inspects Chart.yaml, values.yaml, and Kubernetes YAML manifests for
 * hardcoded `node:<major>` image pins and Go-templated image references
 * (`{{ .Values.* }}`), flagging templated tags as `needs-review`.
 */

import fg from 'fast-glob';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface HelmK8sFinding {
  file: string;
  line: number;
  kind: 'helm-values' | 'helm-template' | 'k8s-manifest';
  status: 'incompatible-pin' | 'needs-review' | 'ok';
  detectedImage: string;
  declaredMajor: number | null;
  message: string;
}

export interface HelmK8sReport {
  schema: 1;
  dir: string;
  filesScanned: number;
  helmChartsFound: number;
  findings: HelmK8sFinding[];
}

export async function analyzeHelmAndK8s(projectDir: string, targetMajor = 24): Promise<HelmK8sReport> {
  const absDir = path.resolve(projectDir);
  if (!existsSync(absDir)) {
    return { schema: 1, dir: absDir, filesScanned: 0, helmChartsFound: 0, findings: [] };
  }

  const files = (
    await fg(['**/Chart.yaml', '**/values.yaml', '**/values.*.yaml', '**/templates/**/*.{yml,yaml}', '**/k8s/**/*.{yml,yaml}'], {
      cwd: absDir,
      ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**'],
      onlyFiles: true,
      followSymbolicLinks: false,
    })
  ).sort();

  let helmChartsFound = 0;
  const findings: HelmK8sFinding[] = [];

  for (const rel of files) {
    if (path.basename(rel) === 'Chart.yaml') {
      helmChartsFound++;
      continue;
    }
    const text = readFileSync(path.join(absDir, rel), 'utf8');
    const lines = text.split('\n');
    const kind: HelmK8sFinding['kind'] = rel.includes('templates/')
      ? 'helm-template'
      : path.basename(rel).startsWith('values')
        ? 'helm-values'
        : 'k8s-manifest';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const templateMatch = /image:\s*['"]?([^'"\s]*\{\{[^}]+\}\}[^'"\s]*)['"]?/.exec(line);
      if (templateMatch) {
        findings.push({
          file: rel,
          line: i + 1,
          kind,
          status: 'needs-review',
          detectedImage: templateMatch[1],
          declaredMajor: null,
          message: `Templated container image "${templateMatch[1]}" cannot be statically resolved; verify rendered Helm values target Node ${targetMajor}.`,
        });
        continue;
      }

      const nodePin = /\b(?:image:\s*['"]?|tag:\s*['"]?)(?:(?:docker\.io\/)?(?:library\/)?node:)?(\d{2})(?:-[a-z0-9._-]+)?['"]?/i.exec(line);
      if (nodePin && /image:|tag:|repository:\s*node/i.test(line)) {
        const major = Number(nodePin[1]);
        if (major >= 12 && major < targetMajor) {
          findings.push({
            file: rel,
            line: i + 1,
            kind,
            status: 'incompatible-pin',
            detectedImage: nodePin[0].trim(),
            declaredMajor: major,
            message: `Container pin uses Node.js ${major}, below target Node.js ${targetMajor}.`,
          });
        }
      }
    }
  }

  return {
    schema: 1,
    dir: absDir,
    filesScanned: files.length,
    helmChartsFound,
    findings,
  };
}
