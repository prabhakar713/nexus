/**
 * CLI registration for Prompt 10 Secure Plugin Manager:
 *   nexus plugins list [dir] [--json]
 *   nexus plugins register <manifestFile> [--dir <dir>] [--json]
 *   nexus plugins enable <id> [--dir <dir>] [--json]
 *   nexus plugins disable <id> [--dir <dir>] [--json]
 *   nexus plugins remove <id> [--dir <dir>] [--json]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../core/cmd.js';
import { PluginManager, PluginManifestSchema } from '../plugins/manager.js';
import { generatePluginTemplate } from '../plugins/enterprise-runtime.js';
import { LocalPluginRegistry } from '../plugins/registry.js';
import { SdkPluginMetadataSchema, checkSdkCompatibility } from '../plugins/sdk.js';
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

  ctx.withAudit(
    cmd
      .command('init <id>')
      .description('Scaffold a new NEXUS plugin starter template.')
      .option('--out <dir>', 'Output directory', '.')
      .option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { out: string; json?: boolean }) => {
    await ctx.run(() => {
      const destDir = path.resolve(opts.out, id);
      mkdirSync(destDir, { recursive: true });
      const manifest = {
        id,
        name: id,
        version: '1.0.0',
        author: 'NEXUS Developer',
        description: `Custom NEXUS plugin ${id}`,
        category: 'recipe',
        sdkVersionRange: '^1.0.0',
        nexusCoreVersionRange: '^1.0.0',
        permissions: ['ast-transform'],
        capabilities: ['ast:ts-morph'],
        dependencies: {},
      };
      writeFileSync(path.join(destDir, 'nexus-plugin.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
      writeFileSync(
        path.join(destDir, 'index.js'),
        `export function runPlugin(input) {\n  return { handled: true, input };\n}\n`,
        'utf8',
      );
      if (opts.json) return { exitCode: 0, stdout: { dir: destDir, manifest } };
      return { exitCode: 0, stdoutText: `Scaffolded plugin "${id}" at ${destDir}\n` };
    });
  });

  ctx.withAudit(
    cmd
      .command('validate <pluginDir>')
      .description('Validate plugin manifest schema and SDK compatibility.')
      .option('--json', 'Output as JSON'),
  ).action(async (pluginDir: string, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const abs = path.resolve(pluginDir);
      const manifestPath = path.join(abs, 'nexus-plugin.json');
      if (!existsSync(manifestPath)) {
        return { exitCode: 2, stderr: [`Missing nexus-plugin.json in ${abs}`] };
      }
      const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
      const meta = SdkPluginMetadataSchema.parse(raw);
      const compat = checkSdkCompatibility(meta.sdkVersionRange);
      const ok = compat.compatible;
      if (opts.json) return { exitCode: ok ? 0 : 1, stdout: { ok, meta, compat } };
      return {
        exitCode: ok ? 0 : 1,
        stdoutText: ok
          ? `Plugin ${meta.id}@${meta.version} is structurally valid and SDK-compatible.\n`
          : `Incompatible plugin ${meta.id}: ${compat.reason}\n`,
      };
    });
  });

  ctx.withAudit(
    cmd
      .command('search [query]')
      .description('Search a local or enterprise plugin registry.')
      .option('--registry <dir>', 'Registry directory', '.nexus/registry')
      .option('--json', 'Output as JSON'),
  ).action(async (query: string | undefined, opts: { registry: string; json?: boolean }) => {
    await ctx.run(() => {
      const reg = new LocalPluginRegistry(opts.registry);
      const hits = reg.search(query ?? '');
      if (opts.json) return { exitCode: 0, stdout: { hits } };
      const lines = hits.map((h) => `${h.meta.id}@${h.meta.version} [${h.meta.category}] — ${h.meta.description}`);
      return { exitCode: 0, stdoutText: (lines.length ? lines.join('\n') : 'No matching plugins.') + '\n' };
    });
  });

  ctx.withAudit(
    cmd
      .command('install <pluginId>')
      .description('Install a verified plugin from a local/enterprise registry.')
      .option('--registry <dir>', 'Registry directory', '.nexus/registry')
      .option('--target <dir>', 'Install target directory', '.nexus/installed-plugins')
      .option('--json', 'Output as JSON'),
  ).action(async (pluginId: string, opts: { registry: string; target: string; json?: boolean }) => {
    await ctx.run(() => {
      const reg = new LocalPluginRegistry(opts.registry);
      const installed = reg.install(pluginId, opts.target);
      if (opts.json) return { exitCode: 0, stdout: installed };
      return { exitCode: 0, stdoutText: `Installed ${installed.meta.id}@${installed.meta.version} into ${opts.target}\n` };
    });
  });

  ctx.withAudit(
    cmd
      .command('inspect <id>')
      .description('Inspect manifest and status of a registered plugin.')
      .option('--dir <dir>', 'Workspace root', '.')
      .option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { dir: string; json?: boolean }) => {
    await ctx.run(() => {
      const found = makeManager(opts.dir).list().find((p) => p.manifest.id === id);
      if (!found) return { exitCode: 1, stderr: [`Plugin "${id}" not found.`] };
      if (opts.json) return { exitCode: 0, stdout: found };
      return { exitCode: 0, stdoutText: `${found.manifest.id}@${found.manifest.version} (${found.enabled ? 'ENABLED' : 'DISABLED'})\n` };
    });
  });

  ctx.withAudit(
    cmd
      .command('check-manifest <manifestFile>')
      .description('Validate a plugin manifest against PluginManifestSchema without executing it.')
      .option('--json', 'Output as JSON'),
  ).action(async (manifestFile: string, opts: { json?: boolean }) => {
    await ctx.run(() => {
      const raw = JSON.parse(readFileSync(path.resolve(manifestFile), 'utf8')) as unknown;
      const parsed = PluginManifestSchema.safeParse(raw);
      if (!parsed.success) {
        return { exitCode: 1, stderr: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
      }
      if (opts.json) return { exitCode: 0, stdout: { valid: true, manifest: parsed.data } };
      return { exitCode: 0, stdoutText: `Valid plugin manifest: ${parsed.data.id}@${parsed.data.version}\n` };
    });
  });

  ctx.withAudit(
    cmd
      .command('create <pluginId>')
      .description('Generate a TypeScript starter plugin template.')
      .option('--out <dir>', 'Output directory', '.')
      .option('--author <name>', 'Author name', 'platform-team')
      .option('--json', 'Output as JSON'),
  ).action(async (pluginId: string, opts: { out: string; author: string; json?: boolean }) => {
    await ctx.run(() => {
      const created = generatePluginTemplate(path.resolve(opts.out, pluginId), pluginId, opts.author);
      if (opts.json) return { exitCode: 0, stdout: created };
      return { exitCode: 0, stdoutText: `Created plugin template at ${created.manifestPath}\n` };
    });
  });
}
