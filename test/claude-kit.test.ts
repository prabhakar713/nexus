import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './phase3-helpers.js';

/**
 * T47 Claude Code kit wiring: F7-A01..A10, A12, A13, A16. The guard vectors and the fail-closed tests are in claude-guard.test.ts.
 * Nothing here runs Claude Code. What Claude Code does with these files is NOT verifiable in this repository (see ops/claude-setup/CONFIRMED-FACTS.md).
 */
const read = (...p: string[]): string => readFileSync(path.join(REPO_ROOT, ...p), 'utf8');
const exists = (...p: string[]): boolean => existsSync(path.join(REPO_ROOT, ...p));
const list = (...p: string[]): string[] => readdirSync(path.join(REPO_ROOT, ...p)).sort();
const json = (...p: string[]): Settings => JSON.parse(read(...p)) as Settings;

interface Hook { type: string; command: string; args: string[] }
interface Settings {
  autoMemoryEnabled?: boolean;
  permissions: { defaultMode?: string; disableBypassPermissionsMode?: string; allow: string[]; ask: string[]; deny: string[] };
  hooks?: Record<string, { matcher: string; hooks: Hook[] }[]>;
  allowManagedHooksOnly?: boolean;
}

const COMMANDS = ['nexus-session-start', 'nexus-inventory', 'nexus-baseline', 'nexus-plan', 'nexus-next', 'nexus-leap-check', 'nexus-compare', 'nexus-evidence', 'nexus-review', 'nexus-selftest'];
const SETTINGS_FILES = ['.claude/settings.json', 'data/claude/settings.service.example.json', 'data/claude/managed-settings.example.json'];

/** Every text file of the kit that a model or a human reads. */
function kitTexts(): Record<string, string> {
  const out: Record<string, string> = { 'CLAUDE.md': read('CLAUDE.md'), 'data/claude/CLAUDE.service.md': read('data/claude/CLAUDE.service.md') };
  for (const c of COMMANDS) out[`.claude/commands/${c}.md`] = read('.claude', 'commands', `${c}.md`);
  out['.claude/agents/nexus-diff-reviewer.md'] = read('.claude/agents/nexus-diff-reviewer.md');
  for (const f of SETTINGS_FILES) out[f] = read(f);
  return out;
}

describe('F7-A01..A03 CLAUDE.md', () => {
  const md = read('CLAUDE.md');
  const lines = md.split('\n');
  const stripped = md.replace(/<!--[\s\S]*?-->/g, '');

  it('A01 the first non-comment line is @AGENTS.md and the file is under 200 lines', () => {
    const first = stripped.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('# '))[0];
    expect(first).toBe('@AGENTS.md');
    expect(lines.length).toBeLessThan(200);
  });
  it('A01 CLAUDE.md is byte-identical to the template ops/claude-setup/CLAUDE.md (test/ops-kit.test.ts says the same)', () => {
    expect(md).toBe(read('ops/claude-setup/CLAUDE.md'));
  });
  it('A02 states the hard rules with their keywords and says it is context, not enforcement', () => {
    for (const [name, re] of [
      ['read-only', /read-only/i], ['no network', /no network|network/i], ['secrets', /secrets?/i], ['file and line only', /file and line|file path plus line number/i],
      ['exit codes', /exit codes?/i], ['never push', /git push/i], ['verify', /npm run verify/], ['tests first', /failing tests first/i], ['one task per commit', /one task per commit/i],
    ] as const) expect(stripped, name).toMatch(re);
    expect(stripped).toMatch(/context, not enforcement/);
  });
  it('A02 lists the human-only commands and the commands the AI may run', () => {
    for (const w of ['fleet approve|start|advance|finish|block|unblock|init', 'baseline init|record', 'memory init|signoff|expire|link-proposal', '`learn`', '`apply`', '--write', '--yes',
      '--accept-dep', '--accept-baseline-failure', '--restart', 'inventory', 'baseline check', 'compare', 'leap check', 'selftest']) expect(stripped, w).toContain(w);
  });
  it('A02 does not contradict itself on npm install (one rule: denied, a human runs it)', () => {
    expect(stripped).not.toMatch(/a human has approved in this session/);
  });
  it('A03 every @path import exists (relative to the file)', () => {
    const imports = stripped.split('\n').map((l) => /^@(\S+)$/.exec(l.trim())?.[1]).filter((x): x is string => x !== undefined);
    expect(imports.length).toBeGreaterThanOrEqual(1);
    for (const i of imports) expect(exists(i), i).toBe(true);
  });
  it('A06 every .claude/ and data/claude/ path named in CLAUDE.md exists', () => {
    const named = [...stripped.matchAll(/`(\.claude\/[\w./-]*|data\/claude\/[\w./-]*)`/g)].map((m) => m[1]!.replace(/\/$/, ''));
    expect(named.length).toBeGreaterThanOrEqual(3);
    for (const n of named) expect(exists(n), n).toBe(true);
  });
});

describe('F7-A04 NEGATIVE: no credential, seed or token in the kit files', () => {
  const texts = kitTexts();
  for (const [name, text] of Object.entries(texts)) {
    it(`${name}`, () => {
      expect(text).not.toMatch(/[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i);
      expect(text).not.toMatch(/FAKE_|DO_NOT_LEAK|DO_NOT_READ/);
      expect(text).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{30,}|\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/);
      expect(text).not.toMatch(/(authToken|_auth|password|secret|token)\s*[=:]\s*["']?[A-Za-z0-9+/=_-]{16,}/i);
    });
  }
});

describe('F7-A05 CLAUDE.service.md is a template', () => {
  const md = read('data/claude/CLAUDE.service.md');
  it('has the six placeholders and no filled value', () => {
    for (const p of ['<SERVICE>', '<FROM>', '<EVIDENCE_DIR>', '<MEMORY_DIR>', '<FLEET_DIR>', '<TICKET>']) expect(md, p).toContain(p);
    expect(md).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(md).not.toMatch(/(^|\n)\|[^|\n]*\| `(?!<|nexus|24|node24\/<|\d)[^`\n]*` \|\s*(\n|$)/); // a parameter row whose value is not a placeholder
  });
  it('has no path, user name or host of a real machine', () => {
    expect(md).not.toMatch(/C:\\(Users|w\\projects)\\[A-Za-z]|\/Users\/|\/home\/[a-z]/);
  });
  it('names the human-only commands and the stop-at-every-gate rule, and says the tool audit hook does not replace the command log', () => {
    expect(md).toContain('## What only a human runs');
    expect(md).toMatch(/fleet approve/);
    expect(md).toMatch(/Stop at every gate/);
    expect(md).toMatch(/does not replace your own rows/);
  });
  it('stays under 200 lines (A4: long memory files are followed less well)', () => {
    expect(md.split('\n').length).toBeLessThan(200);
  });
});

describe('F7-A07..A10 settings files', () => {
  it('A07 the settings files parse as strict JSON (no BOM, no comments) and have the $schema key', () => {
    for (const f of SETTINGS_FILES) {
      const t = read(f);
      expect(t.charCodeAt(0), f).not.toBe(0xfeff);
      expect(() => JSON.parse(t), f).not.toThrow();
      expect(JSON.parse(t).$schema, f).toBe('https://json.schemastore.org/claude-code-settings.json');
      expect(t, f).not.toMatch(/^\s*\/\//m);
    }
  });
  it('A08 .claude/settings.json denies the secret-file reads and edits, git push, npm install, npm config, WebFetch and WebSearch', () => {
    const deny = json('.claude/settings.json').permissions.deny;
    for (const need of [
      'Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.npmrc)', 'Read(**/*.pem)', 'Read(**/*.key)', 'Read(**/*.p12)', 'Read(**/*.pfx)', 'Read(**/*.jks)', 'Read(**/secrets/**)',
      'Edit(**/.env)', 'Edit(**/.npmrc)', 'Edit(**/*.pem)', 'Edit(**/*.key)', 'Edit(**/secrets/**)', 'Write(**/.env)', 'Write(**/.npmrc)', 'Write(**/*.pem)', 'Write(**/*.key)', 'Write(**/secrets/**)',
      'Bash(git push *)', 'Bash(git * push *)', 'Bash(npm install *)', 'Bash(npm config *)', 'Bash(curl *)', 'Bash(wget *)', 'Bash(npx *)',
      'PowerShell(git push *)', 'PowerShell(Invoke-WebRequest *)', 'PowerShell(Get-Content *.npmrc)', 'PowerShell(npm install *)', 'PowerShell(npx *)',
      'WebFetch', 'WebSearch',
    ]) expect(deny, need).toContain(need);
  });
  it('A08 the service example and the managed example carry the same floor', () => {
    for (const f of ['data/claude/settings.service.example.json', 'data/claude/managed-settings.example.json']) {
      const deny = json(f).permissions.deny;
      for (const need of ['Read(**/.env)', 'Read(**/.npmrc)', 'Edit(**/.env)', 'Write(**/.npmrc)', 'Bash(git push *)', 'Bash(npm install *)', 'Bash(npm config *)', 'Bash(curl *)', 'PowerShell(git push *)', 'PowerShell(Get-Content *.npmrc)', 'WebFetch', 'WebSearch']) expect(deny, `${f} ${need}`).toContain(need);
    }
  });
  it('A09 default mode, bypass lock, auto memory', () => {
    for (const f of ['.claude/settings.json', 'data/claude/settings.service.example.json']) {
      const s = json(f);
      expect(s.permissions.defaultMode, f).toBe('default');
      expect(s.permissions.disableBypassPermissionsMode, f).toBe('disable');
      expect(s.autoMemoryEnabled, f).toBe(false);
    }
    expect(json('data/claude/managed-settings.example.json').permissions.disableBypassPermissionsMode).toBe('disable');
    expect(json('data/claude/managed-settings.example.json').allowManagedHooksOnly).toBe(true);
  });
  it('A09 NEGATIVE: no allow rule lets the model push, fetch a program, read a secret, run a human-only command or write with --write', () => {
    for (const f of SETTINGS_FILES) {
      for (const a of json(f).permissions.allow ?? []) {
        expect(a, `${f} ${a}`).not.toMatch(/git push|npx|curl|wget|npm install|npm i |--write|--yes|--apply|fleet (approve|start|advance|finish|block|unblock|init)|baseline (init|record)|memory (init|signoff|expire)|\blearn\b|\bapply\b|\.env|\.npmrc|Bash\(\*\)|Bash\(node \*\)/);
      }
    }
  });
  it('A10 every hook command and args path exists in the repository (the kit placeholders are replaced by the real folders)', () => {
    const subst = (a: string, f: string): string => a
      .replace('${CLAUDE_PROJECT_DIR}', REPO_ROOT)
      .replace('REPLACE-NEXUS-DIR', REPO_ROOT)
      .replace('REPLACE-ADMIN-HOOKS-DIR', path.join(REPO_ROOT, 'data', 'claude', 'hooks'))
      .replace(/^REPLACE-.*$/, f);
    for (const f of SETTINGS_FILES) {
      const hooks = json(f).hooks;
      expect(hooks, f).toBeDefined();
      const seen: string[] = [];
      for (const groups of Object.values(hooks!)) {
        for (const g of groups) {
          for (const h of g.hooks) {
            expect(h.type).toBe('command');
            expect(h.command, 'a plain program name plus args: no shell quoting of a path with spaces').toBe('node');
            for (const a of h.args) { const p = subst(a, f); seen.push(p); expect(existsSync(p), `${f} ${a}`).toBe(true); expect(path.isAbsolute(p)).toBe(true); }
          }
        }
      }
      expect(seen.length, f).toBeGreaterThanOrEqual(f.includes('managed') ? 1 : 3);
    }
  });
  it('A10 PreToolUse covers Bash and PowerShell with the guard; PostToolUse and PostToolUseFailure use the audit hook; nothing else is registered', () => {
    const h = json('.claude/settings.json').hooks!;
    expect(Object.keys(h).sort()).toEqual(['PostToolUse', 'PostToolUseFailure', 'PreToolUse']);
    expect(h.PreToolUse![0]!.matcher).toBe('Bash|PowerShell');
    expect(h.PreToolUse![0]!.hooks[0]!.args[0]).toMatch(/guard-bash\.mjs$/);
    for (const e of ['PostToolUse', 'PostToolUseFailure']) expect(h[e]![0]!.hooks[0]!.args[0]).toMatch(/audit-log\.mjs$/);
  });
  it('the settings protect the kit itself: the model cannot edit or write .claude/ and needs approval for CLAUDE.md and AGENTS.md', () => {
    const s = json('.claude/settings.json').permissions;
    expect(s.deny).toContain('Edit(.claude/**)');
    expect(s.deny).toContain('Write(.claude/**)');
    for (const f of ['CLAUDE.md', 'AGENTS.md']) { expect(s.ask).toContain(`Edit(${f})`); expect(s.ask).toContain(`Write(${f})`); }
  });
  it('--write and npm install are not "ask" any more (T47 decision: a human types them)', () => {
    for (const f of ['.claude/settings.json', 'data/claude/settings.service.example.json']) {
      for (const a of json(f).permissions.ask) expect(a, `${f} ${a}`).not.toMatch(/--write|npm install|npm i |npm uninstall/);
    }
  });
});

describe('F7-A12 / A13 slash commands', () => {
  it('there are exactly the ten commands of SPEC 7.4, in .claude/commands and in data/claude/commands, identical', () => {
    expect(list('.claude', 'commands')).toEqual(COMMANDS.map((c) => `${c}.md`).sort());
    expect(list('data', 'claude', 'commands')).toEqual(list('.claude', 'commands'));
    for (const c of COMMANDS) expect(read('data', 'claude', 'commands', `${c}.md`), c).toBe(read('.claude', 'commands', `${c}.md`));
  });
  for (const c of COMMANDS) {
    const text = read('.claude', 'commands', `${c}.md`);
    it(`A13 ${c}: frontmatter has description and argument-hint, the body uses $ARGUMENTS`, () => {
      const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
      expect(m, 'frontmatter block').not.toBeNull();
      const front = m![1]!;
      expect(front).toMatch(/^description: \S.{10,}$/m);
      expect(front).toMatch(/^argument-hint: \S.*$/m);
      expect(front.split('\n').every((l) => /^(description|argument-hint): /.test(l)), 'only the keys relied on (CONFIRMED-FACTS D1)').toBe(true);
      expect(m![2]).toContain('$ARGUMENTS');
    });
    it(`A12 ${c}: no curl, wget, git push, npm install, secret file name, FAKE_ seed or URL`, () => {
      expect(text).not.toMatch(/\bcurl\b|\bwget\b|git push|npm install|npm i\b|npx\b|WebFetch|WebSearch/);
      expect(text).not.toMatch(/\.env\b|\.npmrc|\.pem\b|\.key\b|\.p12|\.pfx|\.jks|secrets\//);
      expect(text).not.toMatch(/https?:\/\/|FAKE_/);
    });
    it(`${c}: never tells the model to run a human-only command or option (it only names them to forbid or to propose)`, () => {
      for (const line of text.split('\n')) {
        if (!/^\s*(-|\d+\.)\s*(Run|run):?\s+`/.test(line) && !/^\s*-\s+`nexus /.test(line)) continue;
        expect(line, line).not.toMatch(/fleet (approve|start|advance|finish|block|unblock|init)|baseline (init|record)|memory (init|signoff|expire|link-proposal)|\blearn\b|\bapply\b|--write|--yes|--accept|--restart|--apply|--commit|--execute/);
      }
    });
  }
  it('A13 every command the kit documents in CLAUDE.md and CLAUDE.service.md exists as a file', () => {
    for (const doc of ['CLAUDE.md', 'data/claude/CLAUDE.service.md']) {
      const named = [...read(doc).matchAll(/`\/(nexus-[a-z-]+)`/g)].map((m) => m[1]!);
      expect(named.length, doc).toBeGreaterThanOrEqual(10);
      for (const n of named) expect(COMMANDS, `${doc} names /${n}`).toContain(n);
    }
  });
});

describe('the copies under data/claude/ are the files under .claude/', () => {
  it('guard, audit hook and reviewer agent are identical', () => {
    for (const [a, b] of [
      ['.claude/hooks/guard-bash.mjs', 'data/claude/hooks/guard-bash.mjs'], ['.claude/hooks/audit-log.mjs', 'data/claude/hooks/audit-log.mjs'],
      ['.claude/agents/nexus-diff-reviewer.md', 'data/claude/agents/nexus-diff-reviewer.md'],
    ] as const) expect(read(b), b).toBe(read(a));
  });
  it('the reviewer is read-only: tools are Read, Grep, Glob, Bash and Edit, Write are disallowed', () => {
    const t = read('.claude/agents/nexus-diff-reviewer.md');
    expect(t).toMatch(/^name: nexus-diff-reviewer$/m);
    expect(t).toMatch(/^tools: Read, Grep, Glob, Bash$/m);
    expect(t).toMatch(/^disallowedTools: Edit, Write, NotebookEdit$/m);
    expect(t).toMatch(/human-only NEXUS command/);
  });
  it('the hook files run on Node 22+ and do not need a build (plain .mjs, no import from the repository)', () => {
    for (const f of ['guard-bash.mjs', 'audit-log.mjs']) {
      const src = read('.claude/hooks', f);
      expect(src, f).not.toMatch(/from '\.\.?\//);
      expect(src, f).not.toMatch(/require\(/);
    }
    for (const f of ['guard-bash.mjs', 'audit-log.mjs']) {
      const r = spawnSync(process.execPath, ['--check', path.join(REPO_ROOT, '.claude', 'hooks', f)], { encoding: 'utf8' });
      expect(r.status, f + r.stderr).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// F7-A16: the permission list and the guard agree. Rule matching is a small implementation of CONFIRMED-FACTS B3/B4 as read by the author:
// `*` matches any text, a trailing " *" also matches the bare command. It is NOT Claude Code's matcher (not verifiable here); it checks that the rules
// WE wrote cover the commands we say are human-only, and none of the commands we say the AI may run.
// ---------------------------------------------------------------------------------------------------------------------------------------------
const rulesOf = (tool: 'Bash' | 'PowerShell', list: string[]): string[] => list.filter((r) => r.startsWith(`${tool}(`) && r.endsWith(')')).map((r) => r.slice(tool.length + 1, -1));
function globMatch(pattern: string, command: string): boolean {
  let p = pattern;
  let bare = false;
  if (p.endsWith(' *')) { bare = true; p = p.slice(0, -2); }
  const body = p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${bare ? '( .*)?' : ''}$`, 's').test(command);
}
const matches = (tool: 'Bash' | 'PowerShell', list: string[], command: string): string | undefined => rulesOf(tool, list).find((p) => globMatch(p, command));

const HUMAN_ONLY: { name: string; sample: string }[] = [
  ...['approve', 'start', 'advance', 'finish', 'block', 'unblock', 'init'].map((v) => ({ name: `fleet ${v}`, sample: `fleet ${v} payments-api --fleet ../fleet` })),
  ...['init', 'record'].map((v) => ({ name: `baseline ${v}`, sample: `baseline ${v} ../projects/payments-api --evidence ../evidence/x` })),
  ...['init', 'signoff', 'expire', 'link-proposal'].map((v) => ({ name: `memory ${v}`, sample: `memory ${v} X-0001 --memory ../memory` })),
  { name: 'learn', sample: 'learn ../evidence/payments-api --memory ../memory' },
  { name: 'apply', sample: 'apply ../projects/payments-api --plan ../evidence/plan.json' },
];
const OPTIONS = ['--write', '--yes', '--accept-dep a@1', '--accept-baseline-failure R-1', '--restart', '--apply', '--commit', '--allow-scripts', '--approver someone', '--approval-ref X-1', '--force'];
const BASH_LAUNCHERS = ['node dist/cli/index.js', 'nexus', './nexus', 'npm run dev --', 'npm start --'];
const PS_LAUNCHERS = ['node dist/cli/index.js', 'nexus', 'nexus.cmd', '.\\nexus.cmd', 'C:\\w\\nexus-portable\\nexus.cmd', 'npm run dev --'];
const guardExit = (command: string, tool: string): number | null => spawnSync(process.execPath, [path.join(REPO_ROOT, '.claude', 'hooks', 'guard-bash.mjs')], {
  input: JSON.stringify({ tool_name: tool, tool_input: { command } }), encoding: 'utf8', env: { PATH: process.env.PATH ?? '' },
}).status;

describe('F7-A16 the permission list and the guard agree', () => {
  const sets: [string, string[]][] = SETTINGS_FILES.map((f) => [f, json(f).permissions.deny.concat([])]);

  it('every human-only subcommand has a deny rule in all three settings files, for Bash and for PowerShell, and the guard blocks it with every launcher form', () => {
    for (const h of HUMAN_ONLY) {
      for (const [file, deny] of sets) {
        for (const l of BASH_LAUNCHERS) expect(matches('Bash', deny, `${l} ${h.sample}`), `${file}: Bash ${l} ${h.name}`).toBeDefined();
        for (const l of PS_LAUNCHERS) expect(matches('PowerShell', deny, `${l} ${h.sample}`), `${file}: PowerShell ${l} ${h.name}`).toBeDefined();
      }
      for (const l of BASH_LAUNCHERS) expect(guardExit(`${l} ${h.sample}`, 'Bash'), `guard Bash ${l} ${h.name}`).toBe(2);
      for (const l of PS_LAUNCHERS) expect(guardExit(`${l} ${h.sample}`, 'PowerShell'), `guard PowerShell ${l} ${h.name}`).toBe(2);
    }
  }, 120_000);

  it('every override and write option has a deny rule and the guard blocks it (CLI flags with no short alias)', () => {
    for (const o of OPTIONS) {
      const cmd = `node dist/cli/index.js upgrade --project ../x ${o}`;
      for (const [file, deny] of sets) {
        expect(matches('Bash', deny, cmd), `${file} Bash ${o}`).toBeDefined();
        expect(matches('PowerShell', deny, cmd), `${file} PowerShell ${o}`).toBeDefined();
      }
      expect(guardExit(cmd, 'Bash'), `guard ${o}`).toBe(2);
      expect(guardExit(cmd.replace('node dist/cli/index.js', '.\\nexus.cmd'), 'PowerShell'), `guard ps ${o}`).toBe(2);
    }
  }, 120_000);

  it('upgrade --execute is denied (rule and guard); upgrade as a dry run is allowed (service example allow rule, guard, no deny rule)', () => {
    const exec = 'nexus upgrade --project ../x --execute';
    const dry = 'nexus upgrade --project ../x --until detect --json --no-input';
    const service = json('data/claude/settings.service.example.json').permissions;
    expect(matches('Bash', service.deny, exec)).toBeDefined();
    expect(guardExit(exec, 'Bash')).toBe(2);
    expect(guardExit(dry, 'Bash')).toBe(0);
    const allow = service.allow.map((a) => a.replace('REPLACE-NEXUS-LAUNCHER', 'nexus'));
    expect(matches('Bash', allow, dry)).toBeDefined();
    expect(matches('Bash', service.deny, dry)).toBeUndefined();
  });

  const AI_MAY_RUN = [
    'inventory ../p --format jsonl --out ../evidence/inventory.jsonl', 'baseline check ../p --evidence ../evidence/p', 'compare ../evidence/a ../evidence/b',
    'leap check ../p --catalog ../leap/leap-catalog.json', 'leap validate-catalog ../leap/leap-catalog.json', 'fleet status --fleet ../fleet', 'fleet next --fleet ../fleet',
    'fleet gate p --fleet ../fleet --to changes', 'fleet history p --fleet ../fleet', 'fleet verify --fleet ../fleet', 'similar ../p --memory ../m', 'suggest ../p --memory ../m',
    'memory verify --memory ../m', 'memory list --memory ../m', 'memory proposals --memory ../m', 'selftest --out ../evidence/selftest.json', 'explain NX-R001',
    'doctor --audit-log ../evidence/nexus-audit.jsonl', 'deps ../p', 'scan ../p', 'detect ../p', 'plan --project ../p', 'run ../p --plan-out ../evidence/plan.json', 'config validate ../nexus.config.yaml',
  ];
  it('the commands the AI may run are allowed by the guard, matched by an allow rule of the service example, and matched by no deny rule', () => {
    const service = json('data/claude/settings.service.example.json').permissions;
    const allow = service.allow.map((a) => a.replace('REPLACE-NEXUS-LAUNCHER', 'nexus'));
    for (const c of AI_MAY_RUN) {
      const cmd = `nexus ${c}`;
      expect(guardExit(cmd, 'Bash'), `guard ${cmd}`).toBe(0);
      expect(guardExit(`.\\nexus.cmd ${c}`, 'PowerShell'), `guard ps ${c}`).toBe(0);
      expect(matches('Bash', allow, cmd), `service allow ${cmd}`).toBeDefined();
      expect(matches('PowerShell', allow, `nexus ${c}`), `service allow PowerShell ${cmd}`).toBeDefined();
      for (const [file, deny] of sets) {
        expect(matches('Bash', deny, cmd), `${file} denies ${cmd}`).toBeUndefined();
        expect(matches('PowerShell', deny, cmd), `${file} PowerShell denies ${cmd}`).toBeUndefined();
      }
    }
  }, 120_000);

  it('in the repository settings the built CLI form of the same commands is allowed and not denied', () => {
    const s = json('.claude/settings.json').permissions;
    for (const c of AI_MAY_RUN) {
      const cmd = `node dist/cli/index.js ${c}`;
      expect(matches('Bash', s.allow, cmd), `allow ${cmd}`).toBeDefined();
      expect(matches('Bash', s.deny, cmd), `deny ${cmd}`).toBeUndefined();
      expect(guardExit(cmd, 'Bash')).toBe(0);
    }
  }, 120_000);

  it('the human-only list in the guard source, in CLAUDE.md and in CLAUDE.service.md name the same commands', () => {
    const guard = read('.claude/hooks/guard-bash.mjs');
    const md = read('CLAUDE.md');
    const svc = read('data/claude/CLAUDE.service.md');
    for (const h of HUMAN_ONLY) {
      const [group, verb] = h.name.split(' ');
      if (verb !== undefined) {
        expect(guard, h.name).toMatch(new RegExp(`${group}: \\[[^\\]]*'${verb}'`));
        for (const [name, doc] of [['CLAUDE.md', md], ['CLAUDE.service.md', svc]] as const) expect(doc, `${name} ${h.name}`).toContain(verb === 'init' || verb === 'record' ? `${group} ` : verb);
      } else {
        expect(guard, h.name).toMatch(new RegExp(`HUMAN_SINGLE = \\[[^\\]]*'${group}'`));
        for (const [name, doc] of [['CLAUDE.md', md], ['CLAUDE.service.md', svc]] as const) expect(doc, `${name} ${h.name}`).toContain(`\`${group}\``);
      }
    }
    for (const o of OPTIONS.map((x) => x.split(' ')[0]!).filter((x) => x !== '--force')) {
      expect(guard, o).toContain(`'${o}'`);
      expect(svc, o).toContain(o);
    }
  });

  it('the matcher used here behaves as documented (sanity: it is not accepting everything)', () => {
    expect(globMatch('git push *', 'git push')).toBe(true);
    expect(globMatch('git push *', 'git pushy')).toBe(false);
    expect(globMatch('* fleet approve*', 'nexus fleet approve x')).toBe(true);
    expect(globMatch('* fleet approve*', 'nexus fleet status')).toBe(false);
    expect(globMatch('*nexus.cmd learn*', '.\\nexus.cmd learn x')).toBe(true);
    expect(globMatch('npm test', 'npm test x')).toBe(false);
  });
});
