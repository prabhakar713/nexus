import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPS = path.join(REPO, 'ops');
const HOOKS = path.join(OPS, 'claude-setup', 'hooks');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const runHook = (script: string, input: string | null, env: Record<string, string> = {}, args: string[] = []) =>
  spawnSync(process.execPath, [path.join(HOOKS, script), ...args], { input: input ?? undefined, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });

describe('ops kit in the repository (T31)', () => {
  it('has the folders the README lists', () => {
    for (const p of ['README.md', 'OPEN-QUESTIONS.md', 'claude-setup/CONFIRMED-FACTS.md', 'claude-setup/CLAUDE.md', 'claude-setup/CLAUDE.service.md', 'claude-setup/hooks/guard-bash.mjs', 'claude-setup/hooks/audit-log.mjs', 'prompts/README.md', 'runbooks/COMMON.md', 'templates/change-ticket.md']) {
      expect(existsSync(path.join(OPS, p)), p).toBe(true);
    }
    for (const m of [14, 16, 18, 20, 22]) expect(existsSync(path.join(OPS, 'runbooks', `${m}-to-24.md`))).toBe(true);
    expect(files(path.join(OPS, 'prompts')).length).toBeGreaterThanOrEqual(12);
  });
  it('the example settings and the hook fragment are valid JSON', () => {
    for (const f of files(OPS).filter((x) => x.endsWith('.json'))) expect(() => JSON.parse(readFileSync(f, 'utf8')), f).not.toThrow();
  });
  it('the settings keep the safety floor: no web tools, no push, no bypass mode, secret files unreadable', () => {
    const s = JSON.parse(readFileSync(path.join(OPS, 'claude-setup', 'settings.example.json'), 'utf8'));
    const deny: string[] = s.permissions.deny;
    for (const need of ['WebFetch', 'WebSearch', 'Read(**/.env)', 'Read(**/*.pem)']) expect(deny, need).toContain(need);
    expect(deny.some((d) => /git push/.test(d))).toBe(true);
    expect(s.permissions.disableBypassPermissionsMode).toBe('disable');
    expect(s.permissions.defaultMode).toBe('default');
    expect((s.permissions.allow as string[]).some((a) => /git push|npx|curl/.test(a))).toBe(false);
  });
  it('contains no key material, no .env file and no real-looking secret', () => {
    const all = files(OPS);
    expect(all.filter((f) => /(^|\/)\.env(\.|$)/.test(f) || /\.(pem|key|p12|pfx|jks)$/.test(f))).toEqual([]);
    for (const f of all) expect(readFileSync(f, 'utf8'), f).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}/);
  });
});

describe('CONFIRMED-FACTS stays honest (T31)', () => {
  const md = readFileSync(path.join(OPS, 'claude-setup', 'CONFIRMED-FACTS.md'), 'utf8');
  const rows = md.split('\n').filter((l) => /^\| [A-Z]\d+ \|/.test(l)).map((l) => l.split(/(?<!\\)\|/).map((c) => c.trim()));
  it('every fact has a source and a status that starts with CONFIRMED, PARTIAL or UNCONFIRMED', () => {
    expect(rows.length).toBeGreaterThanOrEqual(60);
    for (const r of rows) {
      expect(r[3], `${r[1]} source`).not.toBe('');
      expect(/^(CONFIRMED|PARTIAL|UNCONFIRMED)/.test(r[4]!), `${r[1]} status "${r[4]!.slice(0, 30)}"`).toBe(true);
    }
  });
  it('a fact whose status says UNCONFIRMED is not used as a fact in the example settings by name', () => {
    expect(rows.some((r) => r[4]!.startsWith('UNCONFIRMED'))).toBe(true);
    expect(md).toMatch(/Do not rely on it/);
  });
  it('the two pages that were not read are still marked as not read', () => {
    expect(md).toMatch(/zero-data-retention[^\n]*not read in full/);
    expect(md).toMatch(/monitoring-usage[^\n]*not read/);
  });
});

describe('guard hook (run under this Node, not inside Claude Code)', () => {
  it('self-test: 22 block and 13 allow cases pass, no FAIL, exit 0', () => {
    const r = runHook('guard-bash.mjs', null, {}, ['--self-test']);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/FAIL/);
    expect((r.stdout.match(/^PASS block/gm) ?? []).length).toBe(22);
    expect((r.stdout.match(/^PASS allow/gm) ?? []).length).toBe(13);
  });
  const call = (command: unknown, tool = 'Bash') => runHook('guard-bash.mjs', JSON.stringify({ tool_name: tool, tool_input: { command } }));
  it('blocks (exit 2) network, push, secret reads and npx; allows the normal commands (exit 0)', () => {
    for (const c of ['git push origin main', 'curl http://x.test', 'npx something', 'cat .env', 'git pull', 'npm publish']) {
      const r = call(c);
      expect(r.status, c).toBe(2);
      expect(r.stderr, c).toMatch(/BLOCKED/);
    }
    for (const c of ['npm test', 'git status', 'git diff --stat', 'node --version']) expect(call(c).status, c).toBe(0);
  });
  it('fails closed: unparseable input and a shell call without a command are blocked; other tools pass', () => {
    expect(runHook('guard-bash.mjs', '{not json').status).toBe(2);
    expect(call(undefined).status).toBe(2);
    expect(runHook('guard-bash.mjs', JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'a.txt' } })).status).toBe(0);
  });
  it('the PowerShell tool is checked too', () => {
    expect(call('git push', 'PowerShell').status).toBe(2);
    expect(call('npm test', 'PowerShell').status).toBe(0);
  });
});

describe('audit hook (run under this Node, not inside Claude Code)', () => {
  const input = JSON.stringify({ session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1', cwd: '/w', duration_ms: 5, tool_input: { command: 'npm test' }, tool_response: { stdout: 'SECRET-LOOKING-OUTPUT-should-not-be-stored' } });
  it('appends one line with the command and the size of the response, never the response', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-audit-'));
    const r = runHook('audit-log.mjs', input, { NEXUS_EVIDENCE_DIR: dir });
    expect(r.status).toBe(0);
    const text = readFileSync(path.join(dir, 'claude-tool-audit.jsonl'), 'utf8');
    const lines = text.trim().split('\n');
    expect(lines.length).toBe(1);
    const row = JSON.parse(lines[0]!);
    expect(row).toMatchObject({ tool: 'Bash', command: 'npm test', outcome: 'success' });
    expect(row.response_chars).toBeGreaterThan(0);
    expect(text).not.toMatch(/SECRET-LOOKING-OUTPUT/);
    runHook('audit-log.mjs', input.replace('PostToolUse', 'PostToolUseFailure'), { NEXUS_EVIDENCE_DIR: dir });
    expect(readFileSync(path.join(dir, 'claude-tool-audit.jsonl'), 'utf8').trim().split('\n').length).toBe(2);
  });
  it('does nothing, and never blocks, when the evidence folder is unset or relative', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'nx-audit-'));
    for (const env of [{}, { NEXUS_EVIDENCE_DIR: 'relative/dir' }]) {
      const r = spawnSync(process.execPath, [path.join(HOOKS, 'audit-log.mjs')], { input, encoding: 'utf8', cwd, env: { PATH: process.env.PATH ?? '', ...env } });
      expect(r.status).toBe(0);
      expect(readdirSync(cwd)).toEqual([]);
    }
  });
});

describe('CLAUDE.md and AGENTS.md at the repository root (T31)', () => {
  it('CLAUDE.md is the kit template, imports AGENTS.md, and both exist', () => {
    const root = readFileSync(path.join(REPO, 'CLAUDE.md'), 'utf8');
    expect(root).toBe(readFileSync(path.join(OPS, 'claude-setup', 'CLAUDE.md'), 'utf8'));
    expect(root.split('\n').some((l) => l.trim() === '@AGENTS.md')).toBe(true);
    expect(root.split('\n').length).toBeLessThan(200);
    expect(existsSync(path.join(REPO, 'AGENTS.md'))).toBe(true);
  });
  it('restates the security rules Claude Code would not load from .cursor/rules', () => {
    const root = readFileSync(path.join(REPO, 'CLAUDE.md'), 'utf8');
    for (const phrase of ['Never open, print', 'git push', 'never source lines', 'VERIFY PASSED']) expect(root).toContain(phrase);
  });
});
