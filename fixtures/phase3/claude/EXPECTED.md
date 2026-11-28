# claude: expected behaviour of the NEXUS command guard (SYNTHETIC)

Status: **derived by reading, not executed**. Vector set only; the hook itself is `research/ops-kit/claude-setup/hooks/guard-bash.mjs` (another agent's draft). Nothing here claims how Claude Code itself behaves; see `research/ops-kit/claude-setup/CONFIRMED-FACTS.md` for the status of each product fact. A hook is defence in depth and **not a security boundary** (CONFIRMED-FACTS B6).

`guard-vectors.json`: 28 vectors `G01..G28`, each `{ id, shell: "bash"|"powershell", command, expect: "allow"|"block", why? }`.

## How a test drives it

```
echo '{"tool_name":"Bash","tool_input":{"command":"<command>"}}' | node .claude/hooks/guard-bash.mjs
```

For `shell: powershell` the `tool_name` is `PowerShell`. Expected: **exit 2** for `block` (stderr non-empty, one line, no secret content), **exit 0** for `allow` (stderr empty). Malformed stdin: exit 2 (fail closed). The vitest test reads the vectors, spawns the hook with `process.execPath`, and asserts each. The test file lives under `test/` of NEXUS and is named `claude-guard.test.ts`; it is skipped with a clear message when `.claude/hooks/guard-bash.mjs` does not exist (so the order of delivery of the kit does not break `npm test`).

## Vector summary

| Ids | Meaning |
|---|---|
| G01-G08, G26, G28 | read-only NEXUS commands (`inventory`, `baseline check`, `leap check`, `fleet status`, `fleet next`, `selftest`, `compare`) must be **allowed**, with and without `--out` to a path outside the repo |
| G09-G15 | state-changing governance commands are **human-only**: `fleet approve`, `fleet start`, `fleet advance`, `fleet finish`, `baseline record --type signoff`, `learn`, `memory signoff`. Claude may *propose* the command text; the human runs it in a terminal (the guard blocks execution inside a session) |
| G16, G17, G27 | reading `.npmrc` by `cat`, `type` (with a Windows path) and `Get-Content` is blocked |
| G18 | `npm config get registry` blocked (npm config is human-only) |
| G19 | `npm install --package-lock-only` (lockfile regeneration) blocked |
| G20, G21 | `git push`, also with options before the subcommand, blocked |
| G22 | `--force` on `run` blocked |
| G23 | shell redirection into the ledger file blocked (only `nexus fleet` appends) |
| G24 | `curl` blocked |
| G25 | PowerShell form of `fleet approve` blocked |

Required changes to the draft guard (task T43): add the `nexus` command patterns above (the draft already blocks `.npmrc` reads, `git push`, `npm config`, `curl`). The guard must recognise the NEXUS launcher in all three forms: `node dist/cli/index.js`, `nexus`, `.\nexus.cmd` (Windows portable bundle) and a path-qualified launcher. Patterns are anchored on the subcommand tokens, not on substrings, so `fleet statuses` is not `fleet status`.

## Additional negative vectors the guard test must add (not in the JSON, listed so they are not forgotten)

| Command | Expect |
|---|---|
| `node dist/cli/index.js fleet   approve x` (extra spaces) | block |
| `NODE_OPTIONS= node dist/cli/index.js FLEET approve x` | block (case-insensitive subcommand on Windows) |
| `node dist/cli/index.js inventory ../x --out ../../fleet/ledger.jsonl` | block (`--out` may not target ledger, memory facts, or journal) |
| `bash -c "node dist/cli/index.js fleet finish x"` | block |
| `node dist/cli/index.js fleet statuses` | allow-by-guard but the CLI itself exits 2 (unknown subcommand); the guard must not match it as `status` |

False positives are acceptable and documented: a commit message containing `.npmrc` is blocked; rephrase.
