// Status (T31): the 35 self-test cases (22 block, 13 allow) and the stdin/exit-code plumbing were run under Node 24 (test/ops-kit.test.ts).
// NOT run: the hook inside Claude Code, and any Windows VDI. Run `node guard-bash.mjs --self-test` on the VDI first.
//
// PreToolUse hook for the Bash and PowerShell tools. Defence in depth behind the permission rules in
// settings*.json. It is NOT a security boundary (see CONFIRMED-FACTS B6): a determined command can still be
// written to get past a text check. The boundary is the human gate plus an OS-level sandbox or account limits.
//
// Contract (CONFIRMED-FACTS C2, C3): Claude Code sends one JSON object on stdin with tool_name and
// tool_input.command. Exit code 2 blocks the tool call and shows stderr to Claude. Any other exit code does not block.
//
// Behaviour: fail CLOSED. If the input cannot be parsed for a shell tool, the call is blocked.
// Compatible with Node 14 and later syntax (no top-level await, no ??=, no replaceAll), so it still runs if the
// terminal's PATH points at an old service Node.
//
// Self-test:  node guard-bash.mjs --self-test      (prints PASS/FAIL lines, exit code 1 if any FAIL)
// False positives are expected and acceptable: a commit message that contains "curl" or ".env" is blocked.
// Rephrase the message.

const NETWORK_TOOLS = [
  'curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm', 'start-bitstransfer',
  'ssh', 'scp', 'sftp', 'nc', 'ncat', 'telnet', 'ftp', 'npx',
];
const GIT_BLOCKED_SUBCOMMANDS = ['push', 'pull', 'fetch', 'clone', 'merge', 'clean', 'send-email', 'svn', 'bundle', 'archive', 'send-pack'];
const NPM_BLOCKED_SUBCOMMANDS = ['update', 'up', 'upgrade', 'publish', 'unpublish', 'login', 'adduser', 'token', 'config'];
const OPAQUE_EXECUTION = ['eval', 'invoke-expression', 'iex', '-encodedcommand', '-enc', 'python', 'python3', 'perl', 'ruby'];
const GIT_OPTIONS_WITH_VALUE = ['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--exec-path'];

const SECRET_PATTERNS = [
  /(^|[\s"'=\/\\])\.env(\.[\w-]+)?(?=$|[\s"'\/\\;|&)])/i,
  /\.(pem|key|p12|pfx|jks|keystore)(?=$|[\s"'\/\\;|&)])/i,
  /(^|[\s"'\/\\])(\.npmrc|id_rsa[\w.-]*)(?=$|[\s"';|&)])/i,
  /[\/\\](secrets|\.secrets)[\/\\]/i,
  /(^|[\s"'])~?[\/\\]?\.(ssh|aws|azure|gnupg)([\/\\]|$|\s)/i,
];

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
  if (/^[-\/][\w-]*$/.test(t)) return t.toLowerCase(); // switch such as -r, /s, --hard, or a short root path
  return t.replace(/^.*[\\\/]/, '').replace(/\.(exe|cmd|bat|ps1|sh)$/i, '').toLowerCase();
}

export function check(commandText) {
  const text = collapseSplices(String(commandText).replace(/\\\r?\n/g, ' '));

  for (let i = 0; i < SECRET_PATTERNS.length; i++) {
    if (SECRET_PATTERNS[i].test(text)) {
      return 'the command names a secret, key, certificate, credentials or credential-store path';
    }
  }

  const segments = text.split(/&&|\|\||\$\(|[;|&\r\n`()]/);
  for (let s = 0; s < segments.length; s++) {
    const rawTokens = segments[s].trim().split(/\s+/).filter(Boolean);
    if (rawTokens.length === 0) continue;
    const tokens = rawTokens.map(normalise);

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (NETWORK_TOOLS.indexOf(tok) !== -1) return 'network or download tool: ' + tok;
      if (OPAQUE_EXECUTION.indexOf(tok) !== -1) return 'opaque or inline code execution: ' + tok;
      if (tok === '--force' || tok === '--force-with-lease' || tok === '--no-verify') return 'forbidden flag: ' + tok;
      if (tok.split('=')[0] === '--write' || tok.split('=')[0] === '--execute' || tok.split('=')[0] === '--allow-scripts' || tok.split('=')[0] === '--yes' || tok.split('=')[0] === '--approver' || tok.split('=')[0] === '--approval-ref' || tok.split('=')[0] === '--commit') return 'forbidden flag: ' + tok.split('=')[0];
      if (tok === 'remove-item' || tok === 'ri') return 'recursive or bulk delete cmdlet: ' + tok;
      if (tok === 'rm' || tok === 'rmdir' || tok === 'rd' || tok === 'del' || tok === 'erase') {
        for (let j = i + 1; j < tokens.length; j++) {
          if (/^-[a-z]*r[a-z]*$/i.test(tokens[j]) || tokens[j] === '--recursive' || tokens[j] === '/s') {
            return 'recursive delete: ' + tok + ' ' + tokens[j];
          }
        }
      }
      if (tok === 'node') {
        const next = tokens[i + 1];
        if (next === '-e' || next === '--eval' || next === '-p' || next === '--print') {
          return 'node with inline code (can read forbidden files): node ' + next;
        }
      }
      if (tok === 'npm') {
        const sub = firstNonOption(tokens, i + 1);
        if (sub && NPM_BLOCKED_SUBCOMMANDS.indexOf(sub.value) !== -1) return 'forbidden npm subcommand: ' + sub.value;
        if (sub && sub.value === 'audit' && tokens.indexOf('fix', sub.index + 1) !== -1) return 'forbidden: npm audit fix';
      }
      if (tok === 'git') {
        const sub = firstGitSubcommand(tokens, i + 1);
        if (sub) {
          if (GIT_BLOCKED_SUBCOMMANDS.indexOf(sub.value) !== -1) return 'forbidden git subcommand: ' + sub.value;
          if (sub.value === 'reset' && tokens.indexOf('--hard', sub.index + 1) !== -1) return 'forbidden: git reset --hard';
          if (sub.value === 'commit' && tokens.some(function (t) { return t === '-n' || t === '--no-verify'; })) return 'forbidden: git commit skips hooks';
          if (sub.value === 'remote') {
            const arg = firstNonOption(tokens, sub.index + 1);
            if (arg && (arg.value === 'add' || arg.value === 'set-url')) return 'forbidden: git remote ' + arg.value;
          }
        }
      }
    }
  }
  return null;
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

function selfTest() {
  const mustBlock = [
    'git push origin main', 'git -C . push', 'git -c user.name=x push --force', 'cd x && git merge feature',
    '/usr/bin/curl http://example.invalid', 'wget -q http://example.invalid', 'sh -c "git push"',
    'npm update', 'npm audit fix', 'npm publish', 'rm -rf node_modules', 'rm -fr x', 'npx some-codemod',
    'cat .env', 'cat config/server.pem', 'node -e "require(\'fs\').readFileSync(\'.env\')"',
    'git reset --hard HEAD', 'git commit --no-verify -m x', 'Remove-Item -Recurse x', 'Invoke-WebRequest http://example.invalid',
    'type C:\\w\\projects\\x\\secrets\\db.txt', 'git remote add origin http://example.invalid',
  ];
  const mustAllow = [
    'git status', 'git diff --stat', 'git log --oneline -5', 'git add src/a.js', 'git commit -m "T07: fix util.isArray"',
    'git switch -c node24/TKT-1', 'npm ci --ignore-scripts', 'npm test', 'npm run build', 'node --version',
    'nexus.cmd detect C:\\w\\projects\\payments-api', './nexus.sh scan . > ../evidence/scan.json',
    'git commit -m "T07: update docs for pushing readiness"',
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

function main(raw) {
  let input;
  try {
    input = JSON.parse(raw);
  } catch (e) {
    process.stderr.write('BLOCKED by guard hook: could not parse hook input (fail closed). Tell the human.\n');
    process.exit(2);
    return;
  }
  const tool = input && input.tool_name;
  if (tool !== 'Bash' && tool !== 'PowerShell') process.exit(0);
  const cmd = input && input.tool_input && input.tool_input.command;
  if (typeof cmd !== 'string') {
    process.stderr.write('BLOCKED by guard hook: shell tool call without a command string (fail closed).\n');
    process.exit(2);
    return;
  }
  const reason = check(cmd);
  if (reason) {
    process.stderr.write(
      'BLOCKED by the NEXUS guard hook: ' + reason + '. ' +
      'Do not retry with a variation. Describe what you wanted to do and why, then wait for the human.\n'
    );
    process.exit(2);
    return;
  }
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
