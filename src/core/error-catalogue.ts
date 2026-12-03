/**
 * Error catalogue (T49, UX design 03-error-messages.md). Every refusal NEXUS prints has a stable code, one plain sentence and a `Next:` line.
 * This file is the single source: `nexus explain <code>` and the refusal text of `upgrade`, `doctor`, `init` read it.
 *
 * Stability rules (03 section 3): a code is never renumbered and never reused; new codes are only appended; the text may be improved, the
 * meaning may not; a code never changes an exit code (the `exit` field is the exit code the same situation has today).
 * `match` is a pattern for a LEGACY message (the text a command throws today, without the `Refusing to apply: ` style prefix), so describe()
 * can find the entry and a test can prove that no thrown literal in the existing command files lacks a code.
 * Texts are ASCII, hold no URL, no token, no environment value and no source text.
 * Pure data and pure functions: no file system, no environment, no clock.
 */
export type ExitClass = 0 | 1 | 2;

export interface CatalogueEntry {
  /** NX-E### (error), NX-W### (warning), NX-I### (information). */
  code: string;
  title: string;
  /** Why it happens, one or two sentences, plain language. */
  why: string;
  /** What to do next, one sentence. Printed as the `Next:` line. */
  fix: string;
  /** The exit code the command ends with when this is the reason. */
  exit: ExitClass;
  /** Commands that can print it. */
  commands: string[];
  /** Pattern for the legacy message text this code stands for (optional; only for situations that exist today). */
  match?: RegExp[];
  /** Longer paragraph for `nexus explain` (optional). */
  more?: string;
}

export const CODE_PATTERN = /^NX-[EWI]\d{3}$/;

function e(code: string, title: string, why: string, fix: string, exit: ExitClass, commands: string[], match?: RegExp[], more?: string): CatalogueEntry {
  return { code, title, why, fix, exit, commands, ...(match ? { match } : {}), ...(more ? { more } : {}) };
}

const ALL = ['upgrade', 'doctor', 'detect', 'run'];

export const CATALOGUE: CatalogueEntry[] = [
  // ---- 1xx this machine and the command line (03 section 4.1, 6.1; doctor 02) ----
  e('NX-E101', 'That folder does not exist', 'A command was pointed at a folder that is not there, so there is nothing to read. Saying CLEAN for it would be a false record.', 'Check the path you typed after --project or <projectDir>.', 2, ['upgrade', 'doctor', 'detect', 'scan', 'report', 'run', 'validate', 'init']),
  e('NX-E102', 'No package.json in that folder', 'NEXUS expects the folder of one service, the one that holds its own package.json.', 'Point --project at the service folder that holds package.json.', 2, ['upgrade', 'doctor', 'validate'], [/ENOENT: no such file or directory, open .*package\.json/]),
  e('NX-E103', 'This Node is too old to run NEXUS', 'NEXUS itself needs Node 22.12 or newer. The service it upgrades is a separate matter.', 'Use nexus.cmd from the portable bundle, which carries its own Node.', 2, ['upgrade', 'doctor']),
  e('NX-E104', 'This computer cannot write where NEXUS must', 'NEXUS needs a writable temp folder and enough free disk space to copy a project and run npm ci.', 'Set TEMP to a folder you can write and free some disk space.', 2, ['doctor', 'upgrade']),
  e('NX-E105', 'NEXUS is not installed completely', 'A part NEXUS needs (the knowledge base or the parser) cannot start, so the installation is damaged.', 'Reinstall NEXUS from the portable bundle.', 2, ['doctor']),
  e('NX-E106', 'Evidence must live outside the project', 'Files written inside the project would make the git tree dirty and mix evidence with source.', 'Use --out with a folder outside the project, for example C:\\w\\evidence.', 2, ['upgrade', 'validate', 'report', 'migrate-all'], [/Refusing to write evidence inside the project/, /write evidence inside the project/, /Refusing to place the test copy inside the project/]),
  e('NX-E107', 'Say where to keep the evidence', 'NEXUS found no evidence folder in the flag, the environment, the workspace file or next to the projects folder.', 'Add --out C:\\w\\evidence\\<service>.', 2, ['upgrade']),
  e('NX-E108', 'Projects on network shares are not supported', 'Git often refuses a share without extra trust settings, and file locking behaves differently there.', 'Clone the service to a local folder such as C:\\w\\projects.', 2, ['upgrade', 'doctor']),
  e('NX-E109', 'The project path is too long for Windows', 'The path plus the longest evidence path would pass the Windows limit while long paths are off.', 'Move the project closer to the drive root, for example C:\\w\\projects.', 2, ['upgrade', 'doctor']),
  e('NX-E110', 'A value, option or topic is not allowed', 'The command line or a settings file asks for something NEXUS does not know or that cannot be used as given.', 'Run the command with --help and fix the option named in the message.', 2, ['upgrade', 'explain', 'doctor', 'init', 'detect', 'plan', 'report', 'deps', 'validate', 'migrate-all', 'bump-runtime'], [
    /--fail-on must be one of:/, /--format must be json, vscode, sarif or pretty/, /--format must be json, jsonl, csv, sarif, junit, full-html, all or vscode/, /--format must be json, jsonl, csv or vscode/, /--format must be json, jsonl or csv/, /--format must be json or pretty/, /--format must be json or text/, /--format must be one of/, /--type must be one of/, /--status must be candidate, trusted or expired/, /--target must be an integer/, /--node must be an integer/, /--from must be an integer/, /--to must be an integer/, /anchor must be a sha256/, /--expires must be YYYY-MM-DD/, /--now must be an ISO-8601/,
    /--provider must be docker, path or none/, /Unsupported CI\/CD provider/, /Unsupported shell/, /Unsupported diagram kind/, /--concurrency must be a positive integer/, /--today must be a date/, /--pin must be an exact/, /Refusing: the pin must be an exact/, /Refusing: the stage must be/, /Refusing: the runtime must be/,
    /compat file not found/, /compat file is not readable valid JSON/, /compat file failed validation/, /from and to must be integers with to greater than from/,
    /Auth token is missing jti/, /Auth token has been revoked/, /Refused AI endpoint/, /manifest projectDir does not match/,
    /Could not acquire file lock/, /Revocation list is not a regular file/, /Revocation list cannot be read/, /Refused plugin/, /probe path cannot be passed in NODE_OPTIONS/,
  ]),
  e('NX-E111', 'These options cannot be used together', 'Two options ask for opposite things, for example a dry run and a write.', 'Drop one of the two options named in the message.', 2, ['upgrade', 'run', 'bump-runtime', 'plan'], [
    /--project cannot be combined with --from or --to/, /--run cannot be combined with/, /plan needs --project <dir>/, /--branch and --commit require --write/,
    /--check is a dry run and cannot be combined with --write/, /--plan-out writes a plan from a dry run/,
  ]),
  e('NX-E112', 'A required value is missing', 'The command needs an argument or option that was not given.', 'Run nexus <command> --help and add the missing value.', 2, ['all'], [/missing required argument/, /required option .* not specified/, /run needs --recipe/, /the fleet folder is required/, /the memory folder is required/, /--org <dir> is required/]),
  e('NX-E113', 'NEXUS does not know that option or command', 'The word is not a command or option of this NEXUS version.', 'Run nexus --help to see the commands.', 2, ['all'], [/unknown option/, /unknown command/]),
  e('NX-E114', 'The audit log cannot be written', 'The file given with --audit-log (or NEXUS_AUDIT_LOG) cannot be opened for appending.', 'Choose a writable folder with --audit-log.', 2, ['all'], [/audit log is not writable/, /audit log is not a regular file/, /audit log tail is corrupted/, /audit log tail is missing valid chain fields/]),
  e('NX-E115', 'nexus.config.yaml has errors', 'The configuration file does not follow the schema, so no service can be run from it.', 'Run nexus config validate <file> and fix the listed paths.', 2, ['migrate-all', 'config']),
  e('NX-E116', 'Services depend on each other in a circle', 'migrate-all needs an order. A circle of dependsOn entries has none.', 'Remove one dependsOn entry from the circle.', 2, ['migrate-all', 'config'], [/dependency cycle:/]),
  e('NX-E117', 'The config has no service with that name', 'A dependsOn entry or a name given on the command line is not in the services list.', 'Check the spelling in the config file.', 2, ['migrate-all', 'config'], [/unknown service /]),
  e('NX-E120', 'Overrides are disabled in this session', 'NEXUS_FORBID_OVERRIDES=1 is set, so --yes, --accept-dep, --accept-baseline-failure and --restart are refused. They are decisions for a person.', 'Ask the engineer to run this step in their own terminal.', 2, ['upgrade']),
  // ---- 2xx git ----
  e('NX-E201', 'This folder is not a git repository', 'NEXUS writes only into a git repository so every change can be reviewed and undone.', 'Clone the service with git (do not run git init here).', 2, ['upgrade', 'run', 'apply', 'doctor', 'bump-runtime'], [/not a git repository/]),
  e('NX-E202', 'The repository has no commit yet', 'A plan and a rollback are tied to a git commit, and there is none.', 'Commit the current state with git commit, then run again.', 2, ['upgrade', 'run', 'apply', 'doctor'], [/the repository has no commit/]),
  e('NX-E203', 'Git does not trust this folder\'s owner', 'Git refuses a folder owned by another user ("dubious ownership"), which looks like "not a repository".', 'Run git config --global --add safe.directory <folder> yourself.', 2, ['upgrade', 'doctor']),
  e('NX-E204', 'You have uncommitted changes', 'NEXUS edits only a clean tree, so its changes are one clean diff.', 'Run git status, then commit or stash, and run again.', 2, ['upgrade', 'run', 'apply', 'doctor', 'bump-runtime'], [/the git working tree has uncommitted changes/]),
  e('NX-E205', 'Git does not know who you are', 'A commit needs a name and an e-mail address, and git has none set.', 'Run git config user.name and git config user.email.', 2, ['upgrade', 'run'], [/git user\.name and user\.email are not configured/], 'Example: git config user.name "Your Name" and git config user.email you@bank.example. NEXUS never prints the values.'),
  e('NX-E206', 'That branch already exists', 'NEXUS will not reuse or overwrite a branch name.', 'Choose another name for --branch.', 2, ['run'], [/already exists/]),
  e('NX-E207', 'Git could not make the diff', 'The git diff command failed, so no patch can be shown.', 'Run git status and read its message.', 2, ['run'], [/git diff failed/]),
  // ---- 3xx Node version and project shape ----
  e('NX-E301', 'NEXUS cannot tell which Node this service uses', 'No Node version is declared in a file NEXUS reads, and NEXUS does not guess.', 'Run nexus upgrade --from <major>, for example --from 18.', 2, ['upgrade', 'plan', 'doctor']),
  e('NX-E302', 'The Node version is declared in a way NEXUS cannot read', 'A value such as lts/* or a build-matrix variable names no single major.', 'Pin a major, or run nexus upgrade --from <major>.', 2, ['upgrade', 'plan', 'doctor']),
  e('NX-E303', 'NEXUS supports upgrades from 14 to 23 to Node 24', 'The lowest declared major is below 14 or above 24, which NEXUS has no knowledge for.', 'Use another tool for that version, or correct the declared version.', 2, ['upgrade', 'plan', 'doctor']),
  e('NX-E304', 'NEXUS found no source files to read', 'The folder has no .js, .ts or similar file, so a CLEAN answer would mean nothing.', 'Check that --project is the folder that holds the service code.', 2, ['upgrade', 'detect']),
  e('NX-I301', 'Nothing to do: every declared version is already Node 24', 'All Node versions NEXUS reads in this project already name Node 24.', 'Nothing to do.', 0, ['upgrade', 'plan']),
  // ---- 4xx dependencies and certificates ----
  e('NX-E401', 'There is no package-lock.json', 'NEXUS reads the lockfile and never regenerates it.', 'Run npm install --package-lock-only with your own Node and commit it.', 2, ['deps', 'sbom', 'upgrade', 'doctor'], [/package-lock\.json was not found/]),
  e('NX-E402', 'The lockfile cannot be read', 'package-lock.json is not valid JSON, not an object, a symbolic link, or has a lockfileVersion NEXUS does not read.', 'Restore it from git. A version 0 or 4 or newer needs a NEXUS update.', 2, ['deps', 'sbom', 'upgrade', 'doctor'], [/package-lock\.json is not valid JSON/, /package-lock\.json is not an object/, /package-lock\.json lockfileVersion/, /is a symbolic link\. NEXUS does not follow links/, /package-lock\.json is nested too deeply/, /yarn\.lock is not valid YAML/, /yarn\.lock could not be read/, /pnpm-lock\.yaml is not valid YAML/]),
  e('NX-E405', 'A dependency does not allow the target Node', 'A package engines range excludes the Node this hop moves to, so install or start-up would fail.', 'Read its notes and upgrade it yourself, or use --accept-dep <name>.', 1, ['upgrade']),
  e('NX-E406', 'A native module cannot be built for the target Node', 'A package with native code failed to install on the new Node, and downloads from the internet are blocked.', 'Ask whether LEAP has a build for that Node version.', 1, ['upgrade']),
  e('NX-E407', 'NEXUS cannot prove a dependency works', 'There is no engines range and no database entry, and the install failed.', 'Check the package yourself and use --accept-dep <name> only if you decide so.', 1, ['upgrade']),
  e('NX-E408', 'A dependency is known not to work on Node 24', 'The dependency database marks this package version as a blocker for Node 24.', 'Read the note in nexus deps, then upgrade or replace the package.', 1, ['upgrade', 'deps']),
  e('NX-E409', 'The lockfile does not match package.json', 'npm ci stopped because package.json and the lockfile disagree. This is not a native-module failure.', 'Regenerate the lockfile with your own npm and commit it.', 1, ['upgrade'], [/does not satisfy/, /package-lock\.json or npm-shrinkwrap\.json are in sync/, /Invalid: lock file/]),
  e('NX-W401', 'Lockfile v1: engines are unknown, nothing is proven', 'A lockfileVersion 1 file has no engines, install-script or peer data, so the inventory is partial.', 'Regenerate the lockfile with your own Node and commit it.', 0, ['deps', 'sbom', 'upgrade', 'doctor']),
  e('NX-W402', 'Yarn or pnpm project: validate supports npm only', 'The test stage runs npm ci, which a yarn or pnpm project does not use.', 'Run the tests yourself with your package manager.', 0, ['upgrade', 'doctor']),
  e('NX-W403', 'The native build tools are missing', 'Native modules may need Python and C++ build tools to install.', 'Ask IT for Python and the C++ build tools.', 0, ['upgrade', 'doctor']),
  e('NX-W404', 'A certificate has a weak key', 'A certificate in the project uses an RSA key under 2048 bits.', 'Ask the security team to replace it.', 0, ['upgrade', 'certs']),
  e('NX-W405', 'A private key file is in the project', 'A private key stored in a repository can leak with it. Only the path is reported.', 'Remove it from the repository and rotate the key.', 0, ['upgrade', 'certs']),
  e('NX-W410', 'The dependency database is old', 'The dependency database is older than 30, 90 or 180 days. At 180 days --strict exits 1.', 'Ask the NEXUS owner for a current dependency-compat.json.', 0, ['deps', 'upgrade']),
  e('NX-W412', 'There is no package-lock.json (dry run only)', 'Without a lockfile the dependency check cannot run. A dry run goes on; a run with --execute is refused (NX-E401).', 'Run npm install --package-lock-only with your own Node and commit it.', 0, ['doctor', 'upgrade']),
  e('NX-W411', 'A dependency needs replacing or upgrading for Node 24', 'The dependency database marks a package as replace or upgrade for Node 24.', 'Read the note in nexus deps and plan the dependency change.', 0, ['deps', 'upgrade']),
  // ---- 5xx plan, apply, recipes ----
  e('NX-E501', 'The plan file cannot be used', 'The plan is missing, unreadable, not valid JSON or not a NEXUS plan. A BOM or UTF-16 text (for example from the > operator) breaks it.', 'Make a new plan with nexus run --plan-out <file>.', 2, ['apply', 'init'], [/plan file is not valid JSON/, /plan file is not a NEXUS plan/, /the plan file cannot be read/], 'On Windows let NEXUS write the plan; do not save it with the > operator or Tee-Object, which add a BOM or UTF-16.'),
  e('NX-E502', 'The plan is from another NEXUS version', 'A plan is only valid for the NEXUS version that made it.', 'Make a new plan.', 2, ['apply'], [/the plan was made by NEXUS/]),
  e('NX-E503', 'The repository moved since the plan was made', 'Git HEAD is not the commit the plan describes.', 'Make a new plan.', 2, ['apply'], [/git HEAD is .* but the plan was made at/]),
  e('NX-E504', 'A file changed since the plan', 'A planned file no longer has the bytes it had when the plan was made.', 'Make a new plan.', 2, ['apply', 'fix'], [/a planned file changed since the plan was made/, /A file changed before the fix was written/]),
  e('NX-E505', 'The plan no longer matches the code', 'The edits NEXUS computes now differ from the planned edits.', 'Make a new plan.', 2, ['apply'], [/the edits NEXUS computes now differ from the plan/]),
  e('NX-E506', 'The plan file was edited', 'The plan digest does not match its content, so someone changed it after NEXUS wrote it.', 'Discard it and make a new plan.', 2, ['apply'], [/the plan file was modified after it was written/]),
  e('NX-E507', 'NEXUS has no recipe with that id', 'The recipe id is not in the list of this NEXUS version.', 'Run nexus recipes to list the ids.', 2, ['run', 'apply'], [/Unknown recipe:/]),
  e('NX-E508', 'The plan\'s recipe list is inconsistent', 'The recipe set hash does not match the recipe ids named in the plan.', 'Make a new plan.', 2, ['apply'], [/the recipe set hash does not match/]),
  e('NX-E509', 'Plan files must live outside the project', 'A plan inside the project would make the git tree dirty.', 'Write the plan into the evidence folder.', 2, ['run', 'apply'], [/the plan file is inside the project/, /write the plan inside the project/]),
  e('NX-E510', 'The plan points outside the project', 'A file named in the plan resolves to a place outside the project folder.', 'Discard it and make a new plan.', 2, ['apply'], [/the plan names a path outside the project/]),
  e('NX-E511', 'A planned file is gone', 'A file named in the plan no longer exists.', 'Make a new plan.', 2, ['apply'], [/a planned file is missing/]),
  e('NX-E512', 'NEXUS could not read a file it must edit', 'The parser failed on a file the plan edits.', 'Run nexus detect and read the errors list.', 2, ['apply'], [/analysis failed for \d+ file/]),
  e('NX-E520', 'A service failed during the recipe run', 'One or more files failed while recipes ran for a service in migrate-all; the files were rolled back.', 'Run nexus run on that service alone and read the errors.', 2, ['migrate-all'], [/file\(s\) failed in the recipe run/]),
  e('NX-E521', 'A service failed during detect', 'One or more files could not be read by detect for a service in migrate-all.', 'Run nexus detect on that service alone and read the errors.', 2, ['migrate-all'], [/file\(s\) failed in detect/]),
  e('NX-W520', 'Skipped because a service it depends on did not finish', 'migrate-all does not run a service whose dependency failed or was skipped.', 'Fix the service it depends on first.', 2, ['migrate-all'], [/dependency .* (failed|skipped)/]),
  e('NX-W501', 'Open items need a person', 'Some sites cannot be changed safely by NEXUS and are left for a human decision.', 'Open the open-items list in the report and decide each.', 0, ['upgrade']),
  e('NX-W502', 'A REVIEW or UNPROVEN site remains in an edited file', 'NEXUS changed other lines of this file but left this one unchanged.', 'Read the site in the report and change it by hand if needed.', 0, ['upgrade']),
  // ---- 6xx writing files ----
  e('NX-E601', 'A file to edit is a symbolic link', 'NEXUS never writes through a link, because the real target may be outside the project.', 'Edit that file by hand, or point NEXUS at the real file.', 2, ['run', 'apply', 'bump-runtime'], [/refusing to write through a symbolic link/]),
  e('NX-E602', 'A file is locked by another program', 'A rename failed, often because an editor or a virus scanner holds the file. NEXUS restored every file it had changed.', 'Close editors on that file and run again.', 2, ['run', 'apply', 'upgrade'], undefined, 'On a managed PC ask IT to exclude the folder from scanning. NEXUS restored every file it had changed.'),
  e('NX-E603', 'A written file failed its check; all files were restored', 'After writing, the bytes on disk were not the planned bytes, so every file written in the run was put back.', 'Nothing was changed. Run nexus detect and send the report to the NEXUS owner.', 2, ['run', 'apply', 'bump-runtime', 'upgrade'], [/post-write verification failed/]),
  e('NX-E604', 'A file changed while NEXUS was working', 'Another program changed the file between reading it and writing it.', 'Close editors on that file and run again.', 2, ['run', 'apply', 'bump-runtime'], [/the file changed after it was analysed/]),
  e('NX-E605', 'NEXUS could not put some files back', 'A rollback failed for one or more files. The tree was clean before, so git has every original.', 'Run git status, then git checkout -- <file> for each changed file.', 2, ['run', 'apply', 'upgrade'], [/COULD NOT RESTORE/]),
  e('NX-E606', 'An interrupted write could not be restored', 'A previous run was killed after it started writing. The recovery record is unreadable, or a temporary file could not be removed.', 'Run git status and restore each changed file from git.', 2, ['run', 'apply', 'upgrade'], [/an interrupted write left temporary files/]),
  e('NX-E608', 'NEXUS could not read this file', 'The parser failed on this file, so NEXUS cannot say what it contains.', 'Check the file for syntax errors, then run again.', 2, ['detect', 'run', 'upgrade']),
  e('NX-E609', 'A file could not be read', 'A file in the project could not be opened or decoded.', 'Check the file permissions and encoding.', 2, ['detect', 'upgrade']),
  e('NX-E610', 'NEXUS cannot create that file', 'The folder is read-only, the disk is full or another program blocks the file. Nothing that already existed was changed.', 'Check the folder permissions, then run the command again.', 2, ['init'], undefined, 'Files created before the failure stay (they are new, untracked files). Delete them by hand if you do not want them.'),
  e('NX-E613', 'The built-in dependency database failed its check', 'The database file or its hash file is missing, or the bytes do not match the hash built into this copy of NEXUS. Rewriting the hash file to match the bytes does not pass.', 'Restore the database and its hash file from the release.', 2, ['deps', 'selftest'], [/built-in dependency database is missing/, /built-in dependency database hash file is missing/, /built-in dependency database hash does not match the program pin/]),
  e('NX-E614', 'A file to edit is read-only', 'NEXUS refuses to overwrite a read-only file.', 'Make the file writable (chmod u+w) or edit it by hand.', 2, ['run', 'apply', 'bump-runtime'], [/refusing to overwrite read-only file/]),
  // ---- 7xx tests and validate ----
  e('NX-E701', 'Tests already fail on the old Node', 'The baseline run failed before any change, so NEXUS cannot tell what its edits did.', 'Fix the failing tests first, then run again.', 1, ['upgrade'], undefined, 'Or use --accept-baseline-failure "<reason>" (ten characters or more). That is a decision for a person, never for an AI assistant.'),
  e('NX-E702', 'Tests passed on the old Node and fail on the new one', 'The target run failed where the baseline passed, so the hop or its edits likely broke something.', 'Open the test.log of that hop in the evidence folder.', 1, ['upgrade']),
  e('NX-E706', 'A test stage failed', 'A stage of the validate run (install, lint, test or build) exited with a non-zero code.', 'Read the stage log in the evidence folder.', 1, ['validate', 'upgrade']),
  e('NX-W701', 'The service has no test script', 'Without a test script a run can never prove the service still works, so it cannot be GREEN.', 'Add a test script, or review the service by hand.', 0, ['upgrade', 'doctor']),
  e('NX-W702', 'No way to run one of the Node versions', 'No provider can supply Node for this hop, so that hop is not validated.', 'Give a Node with --node-bin, or use docker.', 0, ['upgrade', 'doctor']),
  e('NX-W703', 'Tests were not run', 'A validate stage was not run: no provider, no --execute or no such script.', 'Run with --execute and a provider, or accept the AMBER verdict.', 0, ['validate', 'upgrade'], [/no runtime provider available/, /execute not requested/]),
  // ---- 8xx state and evidence ----
  e('NX-E801', 'The saved progress does not match this folder', 'The state file belongs to another commit, service or NEXUS version.', 'Run nexus upgrade --restart (a person decides this).', 2, ['upgrade']),
  e('NX-E802', 'Saved progress cannot be read', 'The state file is damaged, unreadable or from a newer schema.', 'Run nexus upgrade --restart, which moves the file aside.', 2, ['upgrade']),
  e('NX-E803', 'Another upgrade is running on this service', 'A lock file shows that a run is active (or died without cleaning up).', 'Wait, or delete upgrade\\run.lock if you are sure nothing runs.', 2, ['upgrade']),
  e('NX-E804', 'NEXUS cannot write the evidence', 'The evidence folder is not writable or the disk is full.', 'Free space, or choose another folder with --out.', 2, ['upgrade']),
  e('NX-E805', 'That evidence folder does not exist', 'The study command needs an existing folder of reports.', 'Check the path of the evidence folder.', 2, ['study'], [/evidence root is not a directory/]),
  e('NX-E806', 'A report.json is not a NEXUS report', 'The file does not follow the report schema, so its counts cannot be trusted.', 'Make the report again with nexus report.', 2, ['study'], [/report\.json does not have the report schema/]),
  e('NX-E807', 'A findings.jsonl line is malformed', 'A line does not follow the fixed schema of the findings file.', 'Make the file again with nexus report --format jsonl.', 2, ['study'], [/findings\.jsonl line \d+ does not have the fixed schema/]),
  e('NX-E808', 'The evidence changed after it was signed off', 'A file in the evidence folder no longer matches upgrade\\manifest.json, so the report would describe something else.', 'Restore the folder from backup. Do not re-render.', 2, ['report']),
  // ---- 9xx internal ----
  e('NX-E810', 'Compat range or input is invalid', 'The --from or --to Node major is invalid.', 'Pass --from <n> and --to <m> with integer majors where to > from.', 2, ['compat'], [/--from must be a positive integer/, /--to must be an integer greater than --from/, /Unknown suggestion:/]),
  e('NX-E811', 'Open target is invalid or escapes the project', 'nexus open only opens regular files inside the project directory.', 'Pass a relative <file>[:<line>] inside the project.', 2, ['open'], [/open: project folder does not exist/, /open: target must be/, /open: refusing target/, /open: refusing symbolic link target/, /open: target file does not exist/, /open: target is not a regular file/]),
  e('NX-E812', 'Guard baseline file is missing or invalid', 'The baseline file was missing, a symlink, or failed schema validation.', 'Re-create the baseline with nexus guard.', 2, ['guard'], [/guard: refusing to overwrite symbolic link baseline/, /guard: baseline file does not exist/, /guard: refusing symbolic link baseline/, /guard: invalid baseline schema/]),
  e('NX-E813', 'MCP or probe input is invalid', 'A tool argument or probe path failed validation.', 'Check projectDir and Node binary paths.', 2, ['mcp', 'probe'], [/projectDir must be a non-empty string/, /projectDir does not exist:/, /envPath does not answer for/]),
  e('NX-E814', 'Unsafe shell argument or oversized YAML refused', 'NEXUS refused a shell metacharacter, oversized YAML, or unsafe output path.', 'Remove shell metacharacters or shrink the YAML document under 1 MiB.', 2, ['all'], [/refusing to start a batch file whose path/, /refusing to pass an argument with shell metacharacters/, /YAML document is larger than 1 MiB/, /refusing to write output \(the document would contain/, /could not write --out \(the file may have appeared/, /a file name with a line break cannot be listed/, /no temp folder/, /evidence path escapes the evidence folder/, /cannot build hops from Node/]),
  e('NX-E815', 'Post-edit verification failed in nexus fix', 'An edited file failed syntax or outside-range verification and was rolled back.', 'Inspect the file and retry manually.', 2, ['fix'], [/Post-edit outside-range verification failed/, /Post-edit syntax verification failed/]),
  e('NX-E816', 'Org catalog or dependency graph check failed', 'The org catalog, chain ledger, or dependency graph is missing, invalid, or cyclic.', 'Check nexus.org.yaml, catalog.yaml, and run nexus org scan.', 2, ['org'], [/ORG_NO_ROOT:/, /ORG_INIT_EXISTS:/, /ORG_OUT_INSIDE_REPO:/, /ORG_CATALOG_INVALID:/, /ORG_UNKNOWN_SERVICE:/, /ORG_FACTS_MISSING:/, /ORG_CYCLE:/, /ORG_CHAIN_BROKEN:/]),
  e('NX-E817', 'Input must be a directory or JSON object', 'A scanner or suggest input did not have the expected type.', 'Pass a valid project directory and JSON object.', 2, ['scan', 'suggest'], [/not a directory/, /not an object/]),

  e('NX-E900', 'NEXUS has an internal problem', 'A rule inside NEXUS was broken (overlapping edits, an unknown rule id). This is a bug in NEXUS, not in your project.', 'Send nexus doctor output and the command to the NEXUS owner.', 2, ['all'], [/edit ranges overlap/, /edit range is outside the file/, /unknown rule /, /internal error: a command result has both stdout and stdoutText/, /internal: the envelope does not match its schema/]),
  // ---- warnings (03 section 6.2 and doctor 02 section 5) ----
  e('NX-W101', 'Windows long paths are off', 'With long paths off, a path over 259 characters fails, and npm ci builds deep node_modules folders.', 'Ask IT to enable long paths, or keep projects under C:\\w.', 0, ['doctor']),
  e('NX-W102', 'The NEXUS folder path is long', 'NEXUS is installed under a deep folder, which adds to every path it uses.', 'Move the NEXUS folder closer to the drive root, for example C:\\w\\nexus.', 0, ['doctor']),
  e('NX-W103', 'Git long paths are not enabled', 'Git for Windows needs core.longpaths for deep trees.', 'Run git config --global core.longpaths true.', 0, ['doctor']),
  e('NX-W104', 'Git name or e-mail is not set', 'A commit made with --commit needs both. The values are never printed.', 'Set your git name and e-mail with git config.', 0, ['doctor']),
  e('NX-W105', 'Line-ending policy is unknown', 'core.autocrlf is not set. NEXUS keeps each file\'s own endings, but your editor may convert them.', 'Ask your team which core.autocrlf value to use.', 0, ['doctor']),
  e('NX-W106', 'PowerShell may block npm scripts', 'The PowerShell execution policy blocks .ps1 scripts, which npm uses.', 'Use nexus.cmd, or run from cmd.', 0, ['doctor']),
  e('NX-W107', 'No way found to run old Node versions', 'No nvm, fnm, volta, portable Node folder or docker was found.', 'Add nodeBins to nexus.workspace.json or install docker.', 0, ['doctor']),
  e('NX-W108', 'Docker is not available', 'Docker gives the most reliable runs of an old Node.', 'Without docker, give --node-bin for each Node version.', 0, ['doctor']),
  e('NX-W109', 'Little disk space is left', 'The test run copies the project and installs dependencies there.', 'Free some disk space.', 0, ['doctor']),
  e('NX-W110', 'Something locks files in this folder', 'A rename over an existing file failed during the probe, which a virus scanner or sync tool can cause.', 'Ask IT to exclude the folder from scanning.', 0, ['doctor']),
  e('NX-W111', 'No registry setting found', 'No .npmrc with a registry line was found, so npm ci may fail much later in a long run.', 'Ask your team for the standard LEAP .npmrc. NEXUS never creates it.', 0, ['doctor']),
  e('NX-W112', 'A project .npmrc names a registry or a token', 'A project .npmrc that names a registry or a token is refused until that host is allow-listed. The value is never shown.', 'Add the host to the LEAP allow-list, or remove the registry line.', 0, ['doctor', 'validate', 'upgrade'], [/project \.npmrc sets a registry or an auth token/, /project \.npmrc contains an auth line/]),
  e('NX-W113', 'The registry host is not the LEAP host', 'The host in the registry line differs from leapHost in the workspace file.', 'Check the registry setting with your team.', 0, ['doctor']),
  e('NX-W114', 'The temp folder path is long', 'The test run copies the project under the temp folder, where node_modules nests deeply.', 'Set tempRoot in nexus.workspace.json to a short folder such as C:\\w\\tmp.', 0, ['doctor']),
  e('NX-W204', 'You have uncommitted changes (dry run only)', 'A dry run goes on read-only. A write run would be refused.', 'Commit or stash before you apply.', 0, ['upgrade', 'doctor']),
  e('NX-W304', 'The project is on a mapped network drive', 'Locking and speed differ on a network drive, and git may distrust it.', 'Copy the service to a local folder such as C:\\w\\projects.', 0, ['doctor', 'upgrade']),
  e('NX-W305', 'The project path is long', 'Evidence paths under it may pass the Windows limit.', 'Move the project closer to the drive root.', 0, ['doctor', 'upgrade']),
  e('NX-W306', 'Declared Node versions disagree', 'Files name different Node majors. NEXUS plans from the lowest so the older one is covered.', 'Run nexus upgrade --from <lowest>, or align the files later.', 0, ['upgrade', 'doctor', 'plan']),
  e('NX-W307', 'This folder looks like a monorepo root', 'A workspaces field, lerna.json or pnpm-workspace.yaml names several packages.', 'Point --project at one package folder.', 0, ['upgrade', 'doctor']),
  e('NX-W308', 'The Dockerfile Node tag is not a plain major', 'A tag such as lts or latest names no single Node major.', 'Pin a major in the Dockerfile by hand after the report.', 0, ['upgrade', 'doctor']),
  e('NX-W309', 'No source files were found', 'The folder exists but holds no source file, so a CLEAN answer would mean nothing.', 'Point at the service folder that holds package.json.', 0, ['detect', 'upgrade']),
  e('NX-W310', 'A diagnostic line was skipped', 'A file name contains text that would split a Problems-panel line wrongly, so it is reported here instead.', 'Rename the file or read the report directly.', 0, ['detect', 'report']),
  e('NX-W312', 'Runtime declarations still name an older Node', 'engines, .nvmrc, the Dockerfile or CI still name an old Node, so the service runs on it.', 'Run nexus bump-runtime, or change them by hand in a separate commit.', 0, ['upgrade', 'bump-runtime']),
];

/** The unproven-site reason table (03 section 6.3 and 4.6): codes for the places NEXUS cannot see through. */
export interface UnprovenEntry {
  code: string;
  /** UnprovenReason (core/binding.ts) or the file skip reason text. */
  reason: string;
  title: string;
  why: string;
  fix: string;
}

export const UNPROVEN_REASONS: UnprovenEntry[] = [
  { code: 'NX-U001', reason: 'dynamic-require', title: 'Dynamic require', why: 'require() is called with a value that is not a fixed string, so NEXUS cannot tell what it loads.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U002', reason: 'dynamic-import', title: 'Dynamic import', why: 'import() is called with a value that is not a fixed string, so NEXUS cannot tell what it loads.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U003', reason: 'computed-property', title: 'Computed property access', why: 'A member of a Node module is read with a computed name, so NEXUS cannot tell which one.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U004', reason: 'spread', title: 'Spread of a Node module', why: 'A Node module is spread into another object, so NEXUS cannot follow which members are used.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U005', reason: 'unresolved-binding', title: 'Unresolved binding', why: 'A name that may be a Node module is used but its origin cannot be proven.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U006', reason: 'reassignable-alias', title: 'Reassignable alias', why: 'A Node module is stored in a variable that can be reassigned, so NEXUS cannot trust it.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U007', reason: 'unknown-arguments', title: 'Arguments cannot be determined', why: 'A call has arguments NEXUS cannot read (for example a spread), so it cannot decide whether the call is affected.', fix: 'Read the line and decide by hand.' },
  { code: 'NX-U010', reason: 'symbolic link', title: 'File skipped: symbolic link', why: 'NEXUS does not follow links, so the file was not read and the verdict cannot be CLEAN.', fix: 'Scan the real file, or review it by hand.' },
  { code: 'NX-U011', reason: 'larger than 2 MiB', title: 'File skipped: larger than 2 MiB', why: 'Files over 2 MiB are not read, so the verdict cannot be CLEAN.', fix: 'Review that file by hand.' },
  { code: 'NX-U012', reason: 'not valid UTF-8', title: 'File skipped: not valid UTF-8', why: 'NEXUS reads UTF-8 text only, so the file was not read and the verdict cannot be CLEAN.', fix: 'Convert the file to UTF-8 or review it by hand.' },
];

export function entryFor(code: string): CatalogueEntry | undefined {
  return CATALOGUE.find((x) => x.code === code);
}

export function unprovenFor(code: string): UnprovenEntry | undefined {
  return UNPROVEN_REASONS.find((x) => x.code === code);
}

/** The NX-U code of an UnprovenReason or a file skip reason, or undefined. */
export function unprovenCodeOf(reason: string): string | undefined {
  return UNPROVEN_REASONS.find((x) => x.reason === reason)?.code;
}

/** The entry whose `match` pattern fits a legacy message (text as thrown today), else undefined. */
export function describe(message: string): CatalogueEntry | undefined {
  return CATALOGUE.find((x) => x.match?.some((re) => re.test(message)));
}

/** A refusal: the command stops, nothing was written, the exit code is 2 unless the entry says otherwise. */
export class NexusRefusal extends Error {
  readonly code: string;
  readonly next: string | undefined;
  constructor(code: string, detail?: string, next?: string) {
    const en = entryFor(code);
    super(formatRefusal(code, detail, next));
    this.code = code;
    this.next = next ?? en?.fix;
  }
}

/** One sentence, then the `Next:` line. Never contains source text, tokens or environment values (callers pass only names and counts). */
export function formatRefusal(code: string, detail?: string, next?: string): string {
  const en = entryFor(code);
  const sentence = detail ?? en?.title ?? 'NEXUS stopped.';
  const nextLine = next ?? en?.fix;
  return `${code}: ${sentence.replace(/\s+$/, '')}${/[.!?]$/.test(sentence) ? '' : '.'}${nextLine ? `\nNext: ${nextLine}` : ''}`;
}

/** The stderr block of 03 section 2 (the lines after the first one): code and title, Why, Fix, More. Each line starts with two spaces. */
export function formatErrorBlock(code: string): string[] {
  const en = entryFor(code);
  if (!en) return [];
  return [`  ${en.code}  ${en.title}`, `  Why:     ${en.why}`, `  Fix:     ${en.fix}`, `  More:    nexus explain ${en.code}`];
}
