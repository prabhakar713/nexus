// PreToolUse hook for the Bash and PowerShell tools (NEXUS phase 3, T47). Copy of this file: data/claude/hooks/guard-bash.mjs (a test keeps the two identical).
//
// What it is: defence in depth behind the permission rules in .claude/settings.json. It is NOT a security boundary (CONFIRMED-FACTS B6): a command
// written to get past a text check can still do so (a script that runs the command, a variable that holds the launcher, ...). The boundary is the
// human gate, the account limits of the machine, and NEXUS's own refusals. The guard stops the obvious and the accidental, and it says why.
//
// Contract (CONFIRMED-FACTS C2, C3): Claude Code writes ONE JSON object on stdin with tool_name and tool_input.command. Exit code 2 blocks the call and
// shows stderr to the model. Any other exit code does NOT block. So this file exits 2 whenever it is unsure, and prints one line on stderr that never
// contains the command text (only fixed phrases and the name of the rule that matched).
//
// WARNING (fails open, by the product's contract): if `node` cannot be started or this file is missing, Claude Code gets a non-2 exit and does not block.
// The permission rules still apply. Prove the hook is alive once per machine: run `printenv` in a session; the reply must say "BLOCKED by the NEXUS guard hook".
//
// Phase 3 additions to the draft in ops/claude-setup/hooks (T47):
//   - the NEXUS launcher is recognised in every form: `node dist/cli/index.js`, `nexus`, `.\nexus.cmd`, `C:\bundle\nexus.cmd`, `npm run dev --`, `npm start --`, `tsx src/cli/index.ts`;
//   - HUMAN-ONLY commands are blocked: fleet approve|start|advance|finish|block|unblock|init, baseline init|record, memory init|signoff|expire|link-proposal, learn, apply;
//   - override and write flags are blocked on a NEXUS command line: --write --yes --accept-dep --accept-baseline-failure --restart --signoff --apply --commit --branch
//     --allow-scripts --approver --approval-ref --accept-differences; `upgrade --execute` too (the AI may run `upgrade` as a dry run only);
//   - `--out`, `--output`, `--audit-log` and shell redirection may not target the fleet ledger, the memory journal or facts, the fleet and memory policy files or the tool audit log;
//   - subcommands are matched as whole tokens, case-insensitively, with quotes and either path separator ignored: `fleet statuses` is not `fleet status`, `FLEET Approve` is `fleet approve`;
//   - wrappers (`bash -c "..."`, `cmd /c ...`, `powershell -Command "..."`) need no special handling: every token of every segment is looked at;
//   - npm is an allow list (ci, test, run, start, ls) because install, config, exec, audit, view, publish, ... reach the registry or rewrite lockfiles;
//   - git `config`, `remote`, `credential*`, `ls-remote`, `submodule` and `-c alias.*`/`credential.*` are blocked (they print or use credentials);
//   - env dumps and references to secret-looking variables are blocked;
//   - malformed input, a JSON value that is not an object, a missing tool name, a BOM in front of the JSON (PowerShell pipes add one) and any internal error: handled, and every doubt exits 2.
//
// Compatible with Node 14 and later syntax (no `?.`, no `??`, no top-level await), so it still runs when the terminal's PATH points at an old service Node.
// Self-test:  node guard-bash.mjs --self-test      (prints PASS/FAIL lines, exit code 1 if any FAIL)
// False positives are expected and acceptable: a commit message that contains "curl", ".npmrc", "fleet start" or "--write" is blocked. Rephrase it.

const NETWORK_TOOLS = [
  'curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm', 'start-bitstransfer',
  'ssh', 'scp', 'sftp', 'nc', 'ncat', 'telnet', 'ftp', 'npx', 'yarn', 'pnpm', 'bun', 'deno',
];
const GIT_BLOCKED_SUBCOMMANDS = [
  'push', 'pull', 'fetch', 'clone', 'merge', 'clean', 'send-email', 'svn', 'config', 'remote', 'ls-remote', 'submodule',
  'credential', 'credential-cache', 'credential-store', 'lfs', 'bundle', 'archive', 'send-pack',
];
const NPM_ALLOWED_SUBCOMMANDS = ['ci', 'test', 't', 'tst', 'run', 'run-script', 'rum', 'urn', 'start', 'ls', 'list', 'll', 'la'];
const OPAQUE_EXECUTION = [
  'eval', 'invoke-expression', 'iex', '-encodedcommand', '-enc', 'python', 'python3', 'perl', 'ruby',
  'start-process', 'invoke-command', 'icm', 'add-type', 'set-executionpolicy',
];
const GIT_OPTIONS_WITH_VALUE = ['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--exec-path'];
const RISKY_GIT_CONFIG = /^(alias\.|core\.(sshcommand|pager|editor|fsmonitor|hookspath|askpass)|credential\.|http\.|url\.|include)/i;

// Human-only NEXUS commands. A group word followed (later, in the same segment) by one of its verbs is blocked whatever the launcher is.
const HUMAN_PAIRS = {
  fleet: ['approve', 'start', 'advance', 'finish', 'block', 'unblock', 'init'],
  baseline: ['init', 'record'],
  memory: ['init', 'signoff', 'expire', 'link-proposal'],
};
// Single-word human-only commands. They are matched only after a recognised NEXUS launcher (`git apply` is not NEXUS).
const HUMAN_SINGLE = ['learn', 'apply'];
// Options that write, override a refusal, or sign for a human. Matched only on a NEXUS command line. None has a short alias.
const HUMAN_FLAGS = [
  '--write', '--yes', '--accept-dep', '--accept-baseline-failure', '--restart', '--signoff', '--apply', '--commit', '--branch',
  '--allow-scripts', '--approver', '--approval-ref', '--accept-differences',
];

const SECRET_PATTERNS = [
  /(^|[\s"'=\/\\])\.env(\.[\w-]+)?(?=$|[\s"'\/\\;|&)])/i,
  /\.(pem|key|p12|pfx|jks|keystore)(?=$|[\s"'\/\\;|&)])/i,
  /(^|[\s"'\/\\])(\.npmrc|id_rsa[\w.-]*)(?=$|[\s"';|&)])/i,
  /[\/\\](secrets|\.secrets)[\/\\]/i,
  /(^|[\s"'])~?[\/\\]?\.(ssh|aws|azure|gnupg)([\/\\]|$|\s)/i,
];
// A reference to a variable whose name looks like a credential: $env:NPM_TOKEN, $NPM_TOKEN, ${NPM_TOKEN}, %NPM_TOKEN%.
const ENV_SECRET = /(\$env:|\$\{?|%)\w*(token|secret|passw|credential|api_?key|auth)\w*/i;
const ENV_DUMP = /\[environment\]::|(^|[\s;|&(])(get-childitem|gci|dir|ls)\s+(-path\s+)?env:/i;

// Files that only `nexus fleet` / `nexus learn` / `nexus memory` may write, and the tool audit log.
const PROTECTED_FILE = /(^|[\s"'=\/\\])(ledger\.jsonl|ledger\.lock|journal\.jsonl|memory\.json|fleet\.json|claude-tool-audit\.jsonl)(?=$|[\s"';|&)])/i;
const PROTECTED_DIR = /[\/\\]facts([\/\\]|(?=$|[\s"';|&)]))/i;
const WRITE_HINT = /(>|(^|[\s;|&(])(tee|cp|copy|mv|move|ren|rename|del|erase|rm|sed|truncate|dd|ln|out-file|set-content|add-content|clear-content|new-item|remove-item|copy-item|move-item|rename-item|ri|sc|ac)(?=$|[\s]))/i;
const WRITE_FLAG = /^--[a-z-]*(out|output)(-file|-dir)?$|^-o$|^--audit-log$/;

/** Drop quote splices (`--wr""ite`, `.e""nv`, `$'--write'`) and `$IFS` splits before any match (SEC-003). */
function collapseSplices(text) {
  let s = String(text);
  s = s.replace(/\$'([^']*)'/g, function (_, inner) { return inner; });
  s = s.replace(/\$"([^"]*)"/g, function (_, inner) { return inner; });
  s = s.replace(/""/g, '').replace(/''/g, '');
  s = s.replace(/\\"/g, '').replace(/\\'/g, '');
  s = s.replace(/\$\{IFS\}/gi, ' ').replace(/\$IFS/g, ' ');
  return s;
}

function stripQuotes(t) {
  return t.replace(/^["'`]+|["'`]+$/g, '');
}

function normalise(raw) {
  const t = stripQuotes(raw);
  if (t.charAt(0) === '-' || /^\/[\w-]*$/.test(t)) return t.toLowerCase(); // option such as -r, --hard, --git-dir=../x/.git, a Windows switch /s, or a short root path
  return t.replace(/^.*[\\\/]/, '').replace(/\.(exe|cmd|bat|ps1|sh)$/i, '').toLowerCase();
}

function isProtectedValue(value) {
  const v = stripQuotes(value).replace(/\\/g, '/');
  return /(^|\/)(ledger\.jsonl|ledger\.lock|journal\.jsonl|memory\.json|fleet\.json|claude-tool-audit\.jsonl)$/i.test(v) || /(^|\/)facts(\/|$)/i.test(v);
}

function firstNonOption(tokens, from) {
  for (let i = from; i < tokens.length; i++) {
    if (tokens[i].charAt(0) !== '-') return { value: tokens[i], index: i };
  }
  return null;
}

function firstGitSubcommand(tokens, from) {
  let i = from;
  while (i < tokens.length) {
    const t = tokens[i];
    if (GIT_OPTIONS_WITH_VALUE.indexOf(t) !== -1) { i += 2; continue; }
    if (t.charAt(0) === '-') { i += 1; continue; }
    return { value: t, index: i };
  }
  return null;
}

// Index of the first token after a NEXUS launcher at position i, or -1 when token i is not a launcher.
function launcherArgsStart(raw, tokens, i) {
  const r = stripQuotes(raw[i]);
  if (/(^|[\\\/])cli[\\\/]index\.(js|mjs|cjs|ts)$/i.test(r)) return i + 1;
  const base = r.replace(/^.*[\\\/]/, '').replace(/\.(exe|cmd|bat|ps1|sh|js|mjs|cjs)$/i, '').toLowerCase();
  if (base === 'nexus') return i + 1;
  if (tokens[i] === 'npm') {
    const a = firstNonOption(tokens, i + 1);
    if (a && a.value === 'start') return a.index + 1;
    if (a && (a.value === 'run' || a.value === 'run-script' || a.value === 'rum' || a.value === 'urn')) {
      const b = firstNonOption(tokens, a.index + 1);
      if (b && (b.value === 'dev' || b.value === 'start')) return b.index + 1;
    }
  }
  return -1;
}

// words: lower-case tokens without quotes. Returns the name of a human-only pair ("fleet approve") or null.
function humanPair(words) {
  const plain = words.filter(function (w) { return w && w.charAt(0) !== '-'; });
  const groups = Object.keys(HUMAN_PAIRS);
  for (let g = 0; g < groups.length; g++) {
    for (let a = 0; a < plain.length; a++) {
      if (plain[a] !== groups[g]) continue;
      for (let b = a + 1; b < plain.length; b++) {
        if (HUMAN_PAIRS[groups[g]].indexOf(plain[b]) !== -1) return groups[g] + ' ' + plain[b];
      }
    }
  }
  return null;
}

function checkNexusArgs(words) {
  const plain = words.filter(function (w) { return w && w.charAt(0) !== '-'; });
  for (let i = 0; i < words.length; i++) {
    const flag = words[i].split('=')[0];
    if (HUMAN_FLAGS.indexOf(flag) !== -1) return 'human-only NEXUS option ' + flag + ' (the human types it in a terminal)';
  }
  for (let s = 0; s < HUMAN_SINGLE.length; s++) {
    if (plain.indexOf(HUMAN_SINGLE[s]) !== -1) return 'human-only NEXUS command: ' + HUMAN_SINGLE[s];
  }
  if ((plain.indexOf('upgrade') !== -1 || plain.indexOf('validate') !== -1) && words.some(function (w) { return w.split('=')[0] === '--execute'; })) {
    return 'human-only NEXUS option --execute (the AI may run upgrade or validate as a dry run only)';
  }
  return null;
}

export function check(commandText) {
  const text = collapseSplices(String(commandText).replace(/\\\r?\n/g, ' '));

  for (let i = 0; i < SECRET_PATTERNS.length; i++) {
    if (SECRET_PATTERNS[i].test(text)) {
      return 'the command names a secret, key, certificate, credentials or credential-store path';
    }
  }
  if (ENV_SECRET.test(text)) return 'the command refers to an environment variable that looks like a credential';
  if (ENV_DUMP.test(text)) return 'the command lists environment variables';
  if ((PROTECTED_FILE.test(text) || PROTECTED_DIR.test(text)) && WRITE_HINT.test(text)) {
    return 'the command may write to the fleet ledger, the memory journal or facts, or the tool audit log (only nexus fleet/learn/memory append there)';
  }

  const segments = text.split(/&&|\|\||\$\(|[;|&\r\n`()]/);
  for (let s = 0; s < segments.length; s++) {
    const rawTokens = segments[s].trim().split(/\s+/).filter(Boolean);
    if (rawTokens.length === 0) continue;
    const tokens = rawTokens.map(normalise);
    const words = rawTokens.map(function (t) { return stripQuotes(t).toLowerCase(); });

    const pair = humanPair(words);
    if (pair) return 'human-only NEXUS command: ' + pair + ' (propose the command text; the human runs it in a terminal)';

    let nexusArgs = null;
    for (let i = 0; i < tokens.length && nexusArgs === null; i++) {
      const from = launcherArgsStart(rawTokens, tokens, i);
      if (from !== -1) nexusArgs = words.slice(from);
    }
    if (nexusArgs !== null) {
      const why = checkNexusArgs(nexusArgs);
      if (why) return why;
    } else if (/[$%]/.test(segments[s])) {
      // the launcher may sit in a variable ($NEXUS, & $nexus, %NEXUS%): look at the options anyway
      const why = checkNexusArgs(words);
      if (why && /^human-only NEXUS option/.test(why)) return why;
    }

    for (let i = 0; i < rawTokens.length; i++) {
      const w = words[i];
      let value = null;
      if (WRITE_FLAG.test(w)) value = rawTokens[i + 1];
      else if (/^--[a-z-]*(out|output)(-file|-dir)?=|^--audit-log=/.test(w)) value = rawTokens[i].slice(rawTokens[i].indexOf('=') + 1);
      if (value && isProtectedValue(value)) return 'the output option targets the fleet ledger, the memory journal or facts, or the tool audit log';
    }

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (NETWORK_TOOLS.indexOf(tok) !== -1) return 'network, download or package-manager tool: ' + tok;
      if (OPAQUE_EXECUTION.indexOf(tok) !== -1) return 'opaque or inline code execution: ' + tok;
      if (tok === '--force' || tok === '--force-with-lease' || tok === '--no-verify') return 'forbidden flag: ' + tok;
      if (tok.split('=')[0] === '--write' || tok.split('=')[0] === '--execute' || tok.split('=')[0] === '--allow-scripts' || tok.split('=')[0] === '--yes' || tok.split('=')[0] === '--approver' || tok.split('=')[0] === '--approval-ref') return 'forbidden flag: ' + tok.split('=')[0];
      if (tok === 'printenv') return 'the command lists environment variables';
      if (tok === 'env' && tokens.length === i + 1) return 'the command lists environment variables';
      if (tok === 'set' && tokens.length === 1) return 'the command lists environment variables';
      if (tok === 'remove-item' || tok === 'ri') return 'recursive or bulk delete cmdlet: ' + tok;
      if (tok === 'rm' || tok === 'rmdir' || tok === 'rd' || tok === 'del' || tok === 'erase') {
        for (let j = i + 1; j < tokens.length; j++) {
          if (/^-[a-z]*r[a-z]*$/i.test(tokens[j]) || tokens[j] === '--recursive' || tokens[j] === '/s') {
            return 'recursive delete with ' + tok;
          }
        }
      }
      if (tok === 'node') {
        for (let j = i + 1; j < tokens.length && tokens[j].charAt(0) === '-'; j++) {
          if (/^(-[a-z]*[ep][a-z]*|--eval(=.*)?|--print(=.*)?|-)$/.test(tokens[j])) {
            return 'node with inline code or code from stdin (can read forbidden files)';
          }
        }
      }
      if (tok === 'npm') {
        const sub = firstNonOption(tokens, i + 1);
        if (sub && NPM_ALLOWED_SUBCOMMANDS.indexOf(sub.value) === -1) return 'npm subcommand that is not on the allow list (ci, test, run, start, ls); install, config, audit, exec and the like are human-only';
      }
      if (tok === 'git') {
        const sub = firstGitSubcommand(tokens, i + 1);
        if (sub) {
          if (GIT_BLOCKED_SUBCOMMANDS.indexOf(sub.value) !== -1) return 'forbidden git subcommand: ' + sub.value;
          if (sub.value === 'reset' && tokens.indexOf('--hard', sub.index + 1) !== -1) return 'forbidden: git reset --hard';
          if (sub.value === 'commit' && tokens.some(function (t) { return t === '-n' || t === '--no-verify'; })) return 'forbidden: git commit skips hooks';
        }
        for (let j = i + 1; j + 1 < rawTokens.length; j++) {
          if (rawTokens[j] === '-c' && RISKY_GIT_CONFIG.test(stripQuotes(rawTokens[j + 1]))) return 'git -c with an alias, credential, hook or network configuration key';
        }
      }
    }
  }
  return null;
}

function selfTest() {
  const L = 'node dist/cli/index.js';
  const mustBlock = [
    'git push origin main', 'git -C . push', 'git --git-dir=../x/.git push', 'git --work-tree=. push', 'git -c user.name=x push --force', 'cd x && git merge feature', 'git config --get remote.origin.url',
    'git remote -v', 'git -c alias.p=push p', 'git credential fill', 'git ls-remote origin',
    '/usr/bin/curl http://example.invalid', 'wget -q http://example.invalid', 'sh -c "git push"',
    'npm update', 'npm audit fix', 'npm audit', 'npm publish', 'npm install', 'npm i left-pad', 'npm install --package-lock-only', 'npm config get registry',
    'npm --prefix x install', 'npm exec foo', 'npm view express', 'yarn add x', 'pnpm install',
    'rm -rf node_modules', 'rm -fr x', 'npx some-codemod',
    'cat .env', 'cat config/server.pem', 'node -e "process.exit(0)"', 'node -pe 1', 'node --eval=1', 'echo 1 | node -',
    'git reset --hard HEAD', 'git commit --no-verify -m x', 'Remove-Item -Recurse x', 'Invoke-WebRequest http://example.invalid',
    'type C:\\w\\projects\\x\\secrets\\db.txt', 'git remote add origin http://example.invalid',
    'cat .npmrc', 'type C:\\w\\projects\\payments-api\\.npmrc', 'Get-Content C:\\w\\projects\\payments-api\\.npmrc',
    'printenv', 'env', 'echo $NPM_TOKEN', 'echo $env:NPM_TOKEN', 'Get-ChildItem Env:', '[Environment]::GetEnvironmentVariables()',
    L + ' fleet approve x --role qa', L + ' fleet start x', L + ' fleet advance x --to changes', L + ' fleet finish x', L + ' fleet block x', L + ' fleet unblock x',
    L + ' fleet init --fleet ../fleet', L + ' baseline init ../x', L + ' baseline record ../x --type signoff', L + ' baseline record ../x --signoff',
    L + ' learn ../evidence/x --memory ../m', L + ' memory init --memory ../m', L + ' memory signoff DO-1', L + ' memory expire F-1', L + ' memory link-proposal x',
    L + ' apply ../x --plan p.json', L + ' run ../x --write', L + ' run ../x --force', L + ' run ../x --commit', L + ' run ../x --branch b',
    L + ' upgrade --project ../x --apply', L + ' upgrade --project ../x --execute', L + ' upgrade --project ../x --commit', L + ' upgrade --project ../x --yes',
    L + ' upgrade --project ../x --accept-dep a@1', L + ' upgrade --project ../x --accept-baseline-failure R', L + ' upgrade --project ../x --restart',
    L + ' fleet   approve x', 'NODE_OPTIONS= ' + L + ' FLEET approve x', 'nexus Fleet Finish x', '.\\nexus.cmd fleet approve x', 'C:\\bundle\\nexus.cmd learn x',
    'bash -c "' + L + ' fleet finish x"', 'cmd /c nexus.cmd fleet start x', 'powershell -Command ".\\nexus.cmd fleet approve x"',
    'npm run dev -- fleet approve x', 'npm start -- learn x', 'npx tsx src/cli/index.ts fleet start x', 'tsx src/cli/index.ts apply x',
    '$NEXUS fleet approve x', '$NEXUS run x --write',
    L + ' inventory ../x --out ../../fleet/ledger.jsonl', L + ' inventory ../x --out=../mem/journal.jsonl', L + ' selftest --out ../memory/facts/deps.jsonl',
    L + ' selftest --audit-log ..\\fleet\\ledger.jsonl',
    'echo hello > ../fleet/ledger.jsonl', 'echo x >> ..\\memory\\journal.jsonl', 'cp a.txt ../mem/facts/deps.jsonl', 'Set-Content ledger.jsonl x', 'tee ../fleet/ledger.jsonl',
  ];
  const mustAllow = [
    'git status', 'git diff --stat', 'git log --oneline -5', 'git add src/a.js', 'git commit -m "T07: fix util.isArray"',
    'git switch -c node24/TKT-1', 'npm ci --ignore-scripts', 'npm ci', 'npm test', 'npm run build', 'npm run dev -- doctor', 'npm start -- selftest', 'npm --version', 'node --version',
    'nexus.cmd detect C:\\w\\projects\\payments-api', './nexus.sh scan . > ../evidence/scan.json',
    'git commit -m "T07: update docs for pushing readiness"', 'git apply fix.diff', 'git commit -s -m "T1: x"',
    L + ' inventory ../p', L + ' inventory ../p --format jsonl --out ../evidence/p/inventory.jsonl', L + ' baseline check ../p --evidence ../evidence/p',
    L + ' leap check ../p --catalog ../leap/leap-catalog.json', L + ' leap validate-catalog ../leap/leap-catalog.json', L + ' fleet status --fleet ../fleet', L + ' fleet next --fleet ../fleet',
    L + ' fleet gate p --fleet ../fleet --to changes', L + ' fleet history p --fleet ../fleet', L + ' fleet verify --fleet ../fleet', L + ' fleet statuses',
    L + ' selftest --out ../evidence/selftest.json', L + ' compare ../evidence/a ../evidence/b', L + ' deps ../p', L + ' similar ../p --memory ../m', L + ' suggest ../p --memory ../m',
    L + ' memory verify --memory ../m', L + ' memory list --memory ../m', L + ' memory proposals --memory ../m',
    L + ' upgrade --project ../p', L + ' upgrade --project ../p --until detect --json --no-input', L + ' validate ../p --node 24', L + ' run ../p --plan-out ../evidence/plan.json',
    L + ' explain NX-R001', L + ' doctor', L + ' report ../p --out ../evidence/p',
    '.\\nexus.cmd inventory C:\\w\\projects\\payments-api', '.\\nexus.cmd leap check C:\\w\\projects\\payments-api --catalog C:\\w\\leap\\leap-catalog.json',
    'cat ../fleet/ledger.jsonl', 'nexus fleet verify --fleet ../fleet', 'cd nexus && npm test', 'echo $NEXUS_EVIDENCE_DIR',
  ];
  let failed = 0;
  mustBlock.forEach(function (c) {
    const r = check(c);
    if (r) console.log('PASS block: ' + c); else { failed++; console.log('FAIL (should block): ' + c); }
  });
  mustAllow.forEach(function (c) {
    const r = check(c);
    if (!r) console.log('PASS allow: ' + c); else { failed++; console.log('FAIL (should allow): ' + c + '  -> ' + r); }
  });
  process.exit(failed ? 1 : 0);
}

function block(why) {
  process.stderr.write(
    'BLOCKED by the NEXUS guard hook: ' + why + '. ' +
    'Do not retry with a variation. Describe what you wanted to do and why, then wait for the human.\n'
  );
  process.exit(2);
}

function main(raw) {
  let input;
  try {
    input = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
  } catch (e) {
    block('could not parse the hook input (fail closed). Tell the human');
    return;
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input) || typeof input.tool_name !== 'string') {
    block('the hook input has no tool name (fail closed). Tell the human');
    return;
  }
  if (!/^(bash|powershell|pwsh|shell)$/i.test(input.tool_name)) { process.exit(0); return; }
  const ti = input.tool_input;
  const cmd = ti !== null && typeof ti === 'object' ? ti.command : undefined;
  if (typeof cmd !== 'string') {
    block('shell tool call without a command string (fail closed)');
    return;
  }
  let reason = null;
  try {
    reason = check(cmd);
  } catch (e) {
    block('the guard could not evaluate the command (fail closed)');
    return;
  }
  if (reason) { block(reason); return; }
  process.exit(0);
}

if (process.argv.indexOf('--self-test') !== -1) {
  selfTest();
} else {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', function (c) { data += c; });
  process.stdin.on('end', function () { main(data); });
}
