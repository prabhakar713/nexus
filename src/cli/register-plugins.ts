/**
 * CLI registration for Prompt 10 Secure Plugin Manager:
 *   nexus plugins list [dir] [--json]
 *   nexus plugins register <manifestFile> [--dir <dir>] [--json]
 *   nexus plugins enable <id> [--dir <dir>] [--json]
 *   nexus plugins disable <id> [--dir <dir>] [--json]
 *   nexus plugins remove <id> [--dir <dir>] [--json]
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { PluginManager } from '../plugins/manager.js';
import { loadProjectConfig } from '../enterprise/project-config.js';

function makeManager(dir?: string): PluginManager {
  const root = path.resolve(dir ?? '.');
  const cfg = loadProjectConfig(root);
  return new PluginManager(root, { allowlist: cfg.config.pluginAllowlist });
}

export function registerPlugins(ctx: CliContext): void {
  const cmd = ctx.program.command('plugins').description('Manage validated, allowlist-enforced NEXUS extension plugins.');

  ctx.withAudit(
    cmd.command('list [dir]').description('List registered plugins.').option('--json', 'Output as JSON'),
  ).action(async (dir: string | undefined, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const plugins = makeManager(dir).list();
      if (opts.json) return { exitCode: 0, stdout: { schema: 1, plugins } };
      const lines = plugins.map((p) => `${p.manifest.id.padEnd(28)} v${p.manifest.version.padEnd(10)} ${p.enabled ? 'ENABLED ' : 'DISABLED'} [${p.manifest.category}]`);
      return { exitCode: 0, stdoutText: (lines.length > 0 ? lines.join('\n') : 'No plugins registered.') + '\n' };
    });
  });

  ctx.withAudit(
    cmd.command('register <manifestFile>').description('Validate and register a plugin manifest (disabled by default).').option('--dir <dir>', 'Workspace root', '.').option('--json', 'Output as JSON'),
  ).action(async (manifestFile: string, opts: { dir: string; json?: boolean }) => {
    await ctx.run(() => {
      const raw = JSON.parse(readFileSync(path.resolve(manifestFile), 'utf8')) as unknown;
      const entry = makeManager(opts.dir).register(raw);
      if (opts.json) return { exitCode: 0, stdout: entry };
      return { exitCode: 0, stdoutText: `Registered plugin ${entry.manifest.id} v${entry.manifest.version} (disabled).\n` };
    });
  });

  ctx.withAudit(
    cmd.command('enable <id>').description('Enable a registered plugin.').option('--dir <dir>', 'Workspace root', '.').option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { dir: string; json?: boolean }) => {
    await ctx.run(() => {
      const entry = makeManager(opts.dir).enable(id);
      if (opts.json) return { exitCode: 0, stdout: entry };
      return { exitCode: 0, stdoutText: `Enabled plugin ${entry.manifest.id}.\n` };
    });
  });

  ctx.withAudit(
    cmd.command('disable <id>').description('Disable a registered plugin.').option('--dir <dir>', 'Workspace root', '.').option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { dir: string; json?: boolean }) => {
    await ctx.run(() => {
      const entry = makeManager(opts.dir).disable(id);
      if (opts.json) return { exitCode: 0, stdout: entry };
      return { exitCode: 0, stdoutText: `Disabled plugin ${entry.manifest.id}.\n` };
    });
  });

  ctx.withAudit(
    cmd.command('remove <id>').description('Remove a registered plugin.').option('--dir <dir>', 'Workspace root', '.').option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { dir: string; json?: boolean }) => {
    await ctx.run(() => {
      const removed = makeManager(opts.dir).remove(id);
      if (!removed) return { exitCode: 2, stderr: [`Plugin "${id}" not found.`] };
      if (opts.json) return { exitCode: 0, stdout: { removed: true, id } };
      return { exitCode: 0, stdoutText: `Removed plugin ${id}.\n` };
    });
  });
}
