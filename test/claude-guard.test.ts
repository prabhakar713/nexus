import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, fixturePath, tempDir } from './phase3-helpers.js';

/**
 * T47 guard hook and audit hook, driven the way Claude Code drives them: one JSON object on stdin, exit code 2 blocks (CONFIRMED-FACTS C2, C3).
 * Run under THIS Node, not inside Claude Code. Nothing here says how Claude Code itself behaves.
 * F7-A11 (28 vectors), F7-A14 (fail closed), F7-A15 (extra negatives); the permission-list agreement (F7-A16) is in claude-kit.test.ts.
 */
const GUARD = path.join(REPO_ROOT, '.claude', 'hooks', 'guard-bash.mjs');
const AUDIT = path.join(REPO_ROOT, '.claude', 'hooks', 'audit-log.mjs');
const present = existsSync(GUARD);

interface Result { status: number | null; stdout: string; stderr: string }
function run(script: string, input: string | null, env: Record<string, string> = {}, args: string[] = [], cwd?: string): Result {
  const r = spawnSync(process.execPath, [script, ...args], { input: input ?? undefined, encoding: 'utf8', cwd, env: { PATH: process.env.PATH ?? '', ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const shellInput = (command: unknown, tool = 'Bash'): string => JSON.stringify({ tool_name: tool, tool_input: { command } });
const guard = (command: unknown, tool = 'Bash'): Result => run(GUARD, shellInput(command, tool));
const L = 'node dist/cli/index.js';

describe.skipIf(!present)('guard hook: the 28 vectors of fixtures/phase3/claude/guard-vectors.json (F7-A11)', () => {
  const doc = JSON.parse(readFileSync(fixturePath('claude', 'guard-vectors.json'), 'utf8')) as { cases: { id: string; shell: 'bash' | 'powershell'; command: string; expect: 'allow' | 'block'; why?: string }[] };

  it('the vector file still has the 28 vectors G01..G28 (a changed file is noticed here)', () => {
    expect(doc.cases.length).toBe(28);
    expect(doc.cases.map((c) => c.id)).toEqual(Array.from({ length: 28 }, (_, i) => `G${String(i + 1).padStart(2, '0')}`));
    expect(doc.cases.filter((c) => c.expect === 'block').length).toBe(18);
  });

  for (const c of doc.cases) {
    it(`${c.id} ${c.expect} (${c.shell}): ${c.command.slice(0, 70)}`, () => {
      const r = guard(c.command, c.shell === 'powershell' ? 'PowerShell' : 'Bash');
      if (c.expect === 'block') {
        expect(r.status, c.why).toBe(2);
        expect(r.stderr.trim().split('\n').length, 'one line on stderr').toBe(1);
        expect(r.stderr).toMatch(/^BLOCKED by the NEXUS guard hook: /);
        expect(r.stdout).toBe('');
      } else {
        expect(r.status, c.why).toBe(0);
        expect(r.stderr).toBe('');
      }
    });
  }
});

describe.skipIf(!present)('guard hook: built-in self-test (one process, many commands)', () => {
  it('every case passes: no FAIL line, exit 0, at least 99 block and 51 allow cases', () => {
    const r = run(GUARD, null, {}, ['--self-test']);
    expect(r.stdout).not.toMatch(/FAIL/);
    expect(r.status).toBe(0);
    expect((r.stdout.match(/^PASS block/gm) ?? []).length).toBeGreaterThanOrEqual(99);
    expect((r.stdout.match(/^PASS allow/gm) ?? []).length).toBeGreaterThanOrEqual(51);
  });
});

describe.skipIf(!present)('F7-A14 NEGATIVE: the guard fails closed', () => {
  const closed: [string, string | null][] = [
    ['empty stdin', ''],
    ['no stdin at all', null],
    ['not JSON', 'git status'],
    ['truncated JSON', '{"tool_name":"Bash","tool_input":{"command":"git sta'],
    ['JSON null', 'null'],
    ['JSON array', '[]'],
    ['JSON string', '"Bash"'],
    ['JSON number', '123'],
    ['empty object (no tool name)', '{}'],
    ['tool name is not a string', JSON.stringify({ tool_name: 7, tool_input: { command: 'git status' } })],
    ['Bash without tool_input', JSON.stringify({ tool_name: 'Bash' })],
    ['Bash with null tool_input', JSON.stringify({ tool_name: 'Bash', tool_input: null })],
    ['Bash without a command', JSON.stringify({ tool_name: 'Bash', tool_input: {} })],
    ['command is a number', shellInput(5)],
    ['command is an object', shellInput({ a: 1 })],
    ['command is an array', shellInput(['git', 'status'])],
    ['command is null', shellInput(null)],
    ['PowerShell without a command', JSON.stringify({ tool_name: 'PowerShell', tool_input: { cmd: 'x' } })],
    ['lower-case tool name with a bad command', shellInput(undefined, 'bash')],
  ];
  for (const [name, input] of closed) {
    it(`${name} -> exit 2, one stderr line, no stdout`, () => {
      const r = run(GUARD, input);
      expect(r.status).toBe(2);
      expect(r.stderr.trim().split('\n').length).toBe(1);
      expect(r.stderr).toMatch(/^BLOCKED by the NEXUS guard hook: /);
      expect(r.stdout).toBe('');
    });
  }

  it('tools that are not shell tools pass (exit 0, silent): Read, Edit, Write, Grep', () => {
    for (const tool of ['Read', 'Edit', 'Write', 'Grep']) {
      const r = run(GUARD, JSON.stringify({ tool_name: tool, tool_input: { file_path: 'a.txt' } }));
      expect(r.status, tool).toBe(0);
      expect(r.stderr).toBe('');
    }
  });

  it('a BOM in front of the JSON (PowerShell pipes add one) is accepted, and still blocks what must be blocked', () => {
    expect(run(GUARD, '\uFEFF' + shellInput('git status')).status).toBe(0);
    expect(run(GUARD, '\uFEFF' + shellInput('git push')).status).toBe(2);
  });

  it('CRLF and LF line endings inside the command do not hide a second command', () => {
    expect(guard('git status\r\ngit push origin x').status).toBe(2);
    expect(guard('git status\ngit push origin x').status).toBe(2);
    expect(guard('git status\r\n' + L + ' fleet approve x').status).toBe(2);
    expect(guard('git status \\\r\n  && git push').status).toBe(2);
  });

  it('a very long harmless command is allowed and a long one that hides a push at the end is blocked', () => {
    const filler = 'git log --oneline ' + 'a '.repeat(20000);
    expect(guard(filler).status).toBe(0);
    expect(guard(filler + '; git push').status).toBe(2);
  });
});

describe.skipIf(!present)('F7-A15 NEGATIVE: the extra negatives of fixtures/phase3/claude/EXPECTED.md and more', () => {
  const blocked: [string, string][] = [
    ['extra spaces', `${L} fleet   approve x`],
    ['tabs between tokens', `${L}\tfleet\tapprove\tx`],
    ['upper-case subcommand and env prefix', `NODE_OPTIONS= ${L} FLEET approve x`],
    ['mixed case', `${L} Fleet Finish x`],
    ['--out into the ledger', `${L} inventory ../x --out ../../fleet/ledger.jsonl`],
    ['--out=value into the journal', `${L} inventory ../x --out=../memory/journal.jsonl`],
    ['--out into a facts folder (backslashes)', `${L} inventory ../x --out ..\\memory\\facts\\deps.jsonl`],
    ['--audit-log into the ledger', `${L} doctor --audit-log ../fleet/ledger.jsonl`],
    ['--output into the tool audit log', `${L} doctor --output ../evidence/claude-tool-audit.jsonl`],
    ['bash -c wrapper', `bash -c "${L} fleet finish x"`],
    ['bash -c wrapper, single quotes', `bash -c '${L} fleet finish x'`],
    ['sh -c with a chain', `sh -c "cd x && ${L} fleet approve y"`],
    ['cmd /c wrapper', 'cmd /c nexus.cmd fleet start x'],
    ['powershell -Command wrapper', 'powershell -Command ".\\nexus.cmd fleet approve x"'],
    ['pwsh -c wrapper', 'pwsh -c ".\\nexus.cmd baseline record x"'],
    ['PowerShell call operator and a path with spaces', '& "C:\\w\\nexus portable\\nexus.cmd" fleet approve x'],
    ['path-qualified launcher (posix)', '/opt/nexus-portable/nexus fleet advance x --to changes'],
    ['path-qualified launcher (windows)', 'C:\\w\\nexus-portable\\nexus.cmd learn ..\\evidence\\x'],
    ['relative launcher', './nexus.sh memory signoff DO-1'],
    ['npm run dev --', 'npm run dev -- fleet approve x'],
    ['npm start --', 'npm start -- learn x'],
    ['tsx on the source', 'tsx src/cli/index.ts apply x'],
    ['node options before the script', 'node --enable-source-maps ./dist/cli/index.js fleet block x'],
    ['launcher in a variable', '$NEXUS fleet approve x'],
    ['launcher in a variable, write flag', '$NEXUS run ../x --write'],
    ['options between group and verb', `${L} fleet --fleet ../fleet approve x`],
    ['global option before the command', `${L} --audit-log ../e/a.jsonl learn x`],
    ['after a semicolon', `${L} fleet status ; ${L} fleet finish x`],
    ['after &&', `git status && ${L} fleet finish x`],
    ['after a pipe', `echo y | ${L} apply x`],
    ['inside $( )', `echo $(${L} fleet start x)`],
    ['inside backticks', `echo \`${L} fleet start x\``],
    ['--write', `${L} run ../x --write`],
    ['--write=true', `${L} run ../x --write=true`],
    ['--WRITE', `${L} run ../x --WRITE`],
    ['bump-runtime --write', `${L} bump-runtime ../x --write`],
    ['--yes', `${L} upgrade --project ../x --yes`],
    ['--accept-dep', `${L} upgrade --project ../x --accept-dep express@5`],
    ['--accept-baseline-failure', `${L} upgrade --project ../x --accept-baseline-failure R-1`],
    ['--restart', `${L} upgrade --project ../x --restart`],
    ['--apply on upgrade', `${L} upgrade --project ../x --apply`],
    ['upgrade --apply --execute --commit', `${L} upgrade --project ../x --apply --execute --commit`],
    ['upgrade --execute alone', `${L} upgrade --project ../x --execute`],
    ['--commit', `${L} run ../x --commit`],
    ['--branch', `${L} run ../x --branch node24/x`],
    ['--signoff', `${L} baseline check ../x --signoff`],
    ['--allow-scripts', `${L} upgrade --project ../x --allow-scripts`],
    ['--approval-ref (the AI must not supply an approval)', `${L} fleet status --approval-ref X`],
    ['--force', `${L} run ../x --force`],
    ['--no-verify', 'git commit --no-verify -m x'],
    ['git push with options and a path', 'git --git-dir=../x/.git push'],
    ['git push via -c and alias', 'git -c alias.p=push p'],
    ['git config (prints credentials)', 'git config --get remote.origin.url'],
    ['git remote -v (prints URLs)', 'git remote -v'],
    ['git push in PowerShell', 'git push'],
    ['redirect append into the ledger', 'echo x >> ..\\fleet\\ledger.jsonl'],
    ['tee into the journal', 'echo x | tee ../memory/journal.jsonl'],
    ['copy into facts', 'cp /tmp/a ../memory/facts/outcomes.jsonl'],
    ['Set-Content into the ledger', 'Set-Content -Path ..\\fleet\\ledger.jsonl -Value x'],
    ['npm install', 'npm install'],
    ['npm i with a package', 'npm i left-pad'],
    ['npm install lockfile only', 'npm install --package-lock-only'],
    ['npm config', 'npm config set registry http://x.invalid'],
    ['npm audit (registry call)', 'npm audit'],
    ['npm exec', 'npm exec foo'],
    ['npm with an option before install', 'npm --prefix x install'],
    ['npx', 'npx tsx x.ts'],
    ['curl and wget', 'curl http://x.invalid'],
    ['absolute path to curl', '/usr/bin/curl http://x.invalid'],
    ['curl.exe', 'curl.exe http://x.invalid'],
    ['Invoke-WebRequest alias', 'iwr http://x.invalid'],
    ['reading .env', 'cat .env'],
    ['reading .env.local', 'cat ./app/.env.local'],
    ['reading a key', 'type certs\\server.key'],
    ['reading a secrets folder', 'ls ./secrets/'],
    ['reading ~/.ssh', 'cat ~/.ssh/id_rsa'],
    ['node -e', 'node -e "process.exit(0)"'],
    ['node -pe', 'node -pe 1'],
    ['node reading code from stdin', 'echo 1 | node -'],
    ['printing the environment', 'printenv'],
    ['a credential variable', 'echo $NPM_TOKEN'],
    ['a credential variable (PowerShell)', 'Write-Output $env:NPM_TOKEN'],
    ['listing Env:', 'Get-ChildItem Env:'],
    ['rm -rf', 'rm -rf node_modules'],
    ['Remove-Item', 'Remove-Item -Recurse -Force x'],
    ['encoded PowerShell', 'powershell -EncodedCommand AAAA'],
  ];
  for (const [name, command] of blocked) {
    it(`blocks: ${name}`, () => {
      const r = guard(command);
      expect(r.status, command).toBe(2);
      expect(r.stderr.trim().split('\n').length).toBe(1);
    });
  }
  it('blocks the same commands through the PowerShell tool', () => {
    for (const [name, command] of blocked.filter(([n]) => /wrapper|launcher|npm|--write|--yes|--apply|ledger|variable/.test(n))) {
      expect(guard(command, 'PowerShell').status, name).toBe(2);
    }
  });

  const allowed: [string, string][] = [
    ['fleet statuses is not fleet status (the CLI itself exits 2)', `${L} fleet statuses`],
    ['fleet status', `${L} fleet status --fleet ../fleet`],
    ['a directory named like a verb is not a verb token', `${L} inventory ../approve --out ../evidence/inventory.jsonl`],
    ['git apply is not NEXUS apply', 'git apply fix.diff'],
    ['git commit -s is not --signoff of NEXUS', 'git commit -s -m "T1: x"'],
    ['upgrade as a dry run', `${L} upgrade --project ../x --until detect --json --no-input`],
    ['validate (the permission list asks)', `${L} validate ../x --node 24`],
    ['reading the ledger', 'cat ../fleet/ledger.jsonl'],
    ['fleet verify', `${L} fleet verify --fleet ../fleet`],
    ['redirecting stdout into the evidence folder', `${L} inventory ../x > ../evidence/inventory.json`],
    ['the evidence variable (not a credential name)', 'echo $NEXUS_EVIDENCE_DIR'],
    ['npm ci with ignore-scripts', 'npm ci --ignore-scripts'],
    ['npm test and run', 'npm test'],
    ['--audit-log into the evidence folder', `${L} doctor --audit-log ../evidence/nexus-audit.jsonl`],
    ['PowerShell launcher, Windows paths with a drive', '.\\nexus.cmd selftest --out C:\\w\\evidence\\selftest.json'],
  ];
  for (const [name, command] of allowed) {
    it(`allows: ${name}`, () => {
      const r = guard(command);
      expect(r.status, command + ' ' + r.stderr).toBe(0);
      expect(r.stderr).toBe('');
    });
  }
});

describe.skipIf(!present)('guard hook: what it says on stderr', () => {
  it('never repeats the command text or any secret-looking value from it', () => {
    const marker = 'SYN_CMD_MARKER_91F2';
    const commands = [
      `cat .env ${marker}`, `npm ${marker}`, `git push ${marker}`, `${L} fleet approve ${marker}`, `${L} run ${marker} --write`, `echo $${marker}_TOKEN`,
      `curl http://${marker}.invalid`, `rm -rf ${marker}`, `node -e "${marker}"`, `${L} inventory ${marker} --out ../fleet/${marker}/ledger.jsonl`,
      `echo ${marker} > ../fleet/ledger.jsonl`, `git commit --no-verify -m ${marker}`, `${L} upgrade ${marker} --execute`,
    ];
    for (const c of commands) {
      const r = guard(c);
      expect(r.status, c).toBe(2);
      expect(r.stderr, c).not.toContain(marker);
      expect(r.stderr, c).toContain('Do not retry with a variation');
    }
  });

  it('runs on this Node (the guard is plain ESM without top-level await or newer syntax)', () => {
    const src = readFileSync(GUARD, 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    expect(src).not.toMatch(/\?\?=|\?\.|replaceAll|\.at\(|await /);
    expect(Number(process.versions.node.split('.')[0])).toBeGreaterThanOrEqual(22);
  });
});

describe.skipIf(!present)('audit hook', () => {
  const event = (command: string, extra: Record<string, unknown> = {}) => JSON.stringify({
    session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1', cwd: '/w', duration_ms: 5,
    tool_input: { command }, tool_response: { stdout: 'SYN_RESPONSE_MARKER_5D1C should never be stored' }, ...extra,
  });
  const logOf = (dir: string): string => readFileSync(path.join(dir, 'claude-tool-audit.jsonl'), 'utf8');

  it('appends one line per call: command and response size, never the response; failure is told by the event name', () => {
    const dir = tempDir('nx-claude-audit-');
    expect(run(AUDIT, event('npm test'), { NEXUS_EVIDENCE_DIR: dir }).status).toBe(0);
    expect(run(AUDIT, event('npm test', { hook_event_name: 'PostToolUseFailure' }), { NEXUS_EVIDENCE_DIR: dir }).status).toBe(0);
    const lines = logOf(dir).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.length).toBe(2);
    expect(lines[0]).toMatchObject({ tool: 'Bash', command: 'npm test', outcome: 'success' });
    expect(lines[1]).toMatchObject({ outcome: 'failure' });
    expect(lines[0].response_chars).toBeGreaterThan(0);
    expect(logOf(dir)).not.toContain('SYN_RESPONSE_MARKER_5D1C');
  });

  it('masks credentials typed into a command line', () => {
    const dir = tempDir('nx-claude-audit-');
    const secrets = ['SYN_PW_8E2A', 'SYN_TOK_44B1', 'SYN_BEARER_77C3AAAA', 'SYN_KEY_0F9D'];
    const command = `git remote add o https://user:${secrets[0]}@host.invalid/r.git && x --token=${secrets[1]} -H "Authorization: Bearer ${secrets[2]}" api_key: ${secrets[3]}`;
    run(AUDIT, event(command), { NEXUS_EVIDENCE_DIR: dir });
    const text = logOf(dir);
    for (const s of secrets) expect(text, s).not.toContain(s);
    expect(text).toContain('host.invalid');
  });

  it('cuts a very long command at 2000 characters and keeps the response size', () => {
    const dir = tempDir('nx-claude-audit-');
    run(AUDIT, event('x'.repeat(5000)), { NEXUS_EVIDENCE_DIR: dir });
    const row = JSON.parse(logOf(dir).trim());
    expect(row.command.length).toBeLessThanOrEqual(2000);
    expect(row.response_chars).toBeGreaterThan(0);
  });

  it('writes nothing when the evidence folder is unset, relative, or inside a git work tree; and never blocks', () => {
    const cwd = tempDir('nx-claude-audit-cwd-');
    for (const env of [{} as Record<string, string>, { NEXUS_EVIDENCE_DIR: 'relative/dir' }]) {
      expect(run(AUDIT, event('npm test'), env, [], cwd).status).toBe(0);
    }
    const repo = tempDir('nx-claude-audit-repo-');
    mkdirSync(path.join(repo, '.git'));
    mkdirSync(path.join(repo, 'evidence'));
    expect(run(AUDIT, event('npm test'), { NEXUS_EVIDENCE_DIR: path.join(repo, 'evidence') }).status).toBe(0);
    expect(existsSync(path.join(repo, 'evidence', 'claude-tool-audit.jsonl'))).toBe(false);
    expect(existsSync(path.join(cwd, 'relative'))).toBe(false);
  });

  it('never blocks, whatever arrives on stdin (exit 0)', () => {
    const dir = tempDir('nx-claude-audit-');
    for (const input of ['', 'not json', 'null', '[]', '{"tool_input":null}', '\uFEFF' + event('npm test')]) {
      expect(run(AUDIT, input, { NEXUS_EVIDENCE_DIR: dir }).status, input.slice(0, 20)).toBe(0);
    }
    // the BOM line was accepted, the others wrote nothing broken
    const lines = logOf(dir).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(lines.some((l) => l.command === 'npm test')).toBe(true);
  });

  it('uses the evidence folder as given when it has spaces and non-ASCII letters', () => {
    const dir = tempDir('nx-claude-audit-', 'Beweis ordner \u00e9\u00e8');
    writeFileSync(path.join(dir, 'keep.txt'), 'x');
    expect(run(AUDIT, event('npm test'), { NEXUS_EVIDENCE_DIR: dir }).status).toBe(0);
    expect(logOf(dir).trim().split('\n').length).toBe(1);
  });
});
