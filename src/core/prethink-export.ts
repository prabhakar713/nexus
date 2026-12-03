import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { InMemoryDataTableStore } from './data-table.js';
import { resolveOut } from './safe-out.js';
import { writeOutputAtomic } from './safe-write.js';

export interface PrethinkExportOptions {
  projectDirs?: string[];
  maxBytesPerFile?: number;
}

export interface PrethinkExportResult {
  outDir: string;
  files: string[];
  contextMarkdown: string;
}

function kebabName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'table';
}

export function exportDataTablesContext(
  store: InMemoryDataTableStore,
  outDirArg: string,
  opts: PrethinkExportOptions = {},
): PrethinkExportResult {
  const safeDir = resolveOut(outDirArg, {
    kind: 'dir',
    projectDirs: opts.projectDirs ?? [],
    allowMissingParent: true,
    overwrite: true,
  });
  mkdirSync(safeDir, { recursive: true });

  const maxBytes = opts.maxBytesPerFile ?? 1024 * 1024;
  const writtenFiles: string[] = [];
  const mdSections: string[] = ['# NEXUS Prethink Context', ''];

  for (const table of store.getDataTables()) {
    const csv = store.toCsv(table);
    const lines = csv.trimEnd().split('\n');
    const header = lines[0] ?? '';
    const dataLines = lines.slice(1);
    const base = kebabName(table.descriptor.name);

    const chunks: string[] = [];
    let currentLines = [header];
    let currentBytes = Buffer.byteLength(header + '\n', 'utf8');

    for (const rowLine of dataLines) {
      const rowBytes = Buffer.byteLength(rowLine + '\n', 'utf8');
      if (currentLines.length > 1 && currentBytes + rowBytes > maxBytes) {
        chunks.push(currentLines.join('\n') + '\n');
        currentLines = [header, rowLine];
        currentBytes = Buffer.byteLength(header + '\n' + rowLine + '\n', 'utf8');
      } else {
        currentLines.push(rowLine);
        currentBytes += rowBytes;
      }
    }
    chunks.push(currentLines.join('\n') + '\n');

    const tableFiles: string[] = [];
    chunks.forEach((chunk, idx) => {
      const fileName = idx === 0 ? `${base}.csv` : `${base}-${String(idx + 1).padStart(3, '0')}.csv`;
      writeOutputAtomic(path.join(safeDir, fileName), chunk);
      writtenFiles.push(fileName);
      tableFiles.push(fileName);
    });

    mdSections.push(`## ${table.descriptor.displayName} (\`${table.descriptor.name}\`)`);
    mdSections.push(table.descriptor.description);
    mdSections.push(`- Columns: ${table.descriptor.columns.map((c) => `\`${c}\``).join(', ')}`);
    mdSections.push(`- Files: ${tableFiles.map((f) => `\`${f}\``).join(', ')}`);
    mdSections.push('');
  }

  const contextMd = mdSections.join('\n');
  writeOutputAtomic(path.join(safeDir, 'context.md'), contextMd);

  return {
    outDir: safeDir,
    files: writtenFiles,
    contextMarkdown: 'context.md',
  };
}
