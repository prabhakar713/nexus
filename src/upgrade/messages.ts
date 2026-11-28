/**
 * Messages of `nexus upgrade` (T51, UX design 03 section 6). Every refusal is ONE sentence plus a `Next:` line.
 * The shared catalogue (src/core/error-catalogue.ts) is the single source when it has the code; this file holds the PRIVATE fallback text for
 * the codes upgrade prints, taken from the design (03 section 6 and the mock sessions in 07). No text here ever holds source code,
 * an environment value, a registry URL or a token: callers pass only names, counts and file:line.
 */
import { entryFor, NexusRefusal, type CatalogueEntry, type ExitClass } from '../core/error-catalogue.js';

const e = (code: string, title: string, why: string, fix: string, exit: ExitClass = 2): CatalogueEntry => ({ code, title, why, fix, exit, commands: ['upgrade'] });

/** Fallback texts. `fix` is the `Next:` line; it holds at most one command. */
export const FALLBACK: CatalogueEntry[] = [
  e('NX-E101', 'That folder does not exist', 'NEXUS cannot read a folder that is not there, and will not report a clean result for it.', 'Check the path you gave to --project.'),
  e('NX-E102', 'No package.json in that folder', 'An upgrade works on one service, and a service has its own package.json.', "Point --project at the service's own folder."),
  e('NX-E106', 'Evidence must live outside the project', 'Evidence inside the project would make the git tree dirty.', 'Use --out with a folder outside the project.'),
  e('NX-E107', 'Say where to keep the evidence', 'NEXUS found no evidence folder in the flags, the environment or the workspace file.', 'Add --out with a folder outside the project, for example C:\\w\\evidence\\<service>.'),
  e('NX-E108', 'Projects on network shares are not supported', 'Git and file locking behave differently on a network share.', 'Clone the service to a local folder such as C:\\w\\projects.'),
  e('NX-E109', 'The project path is too long for Windows', 'A very long path breaks npm and git on Windows.', 'Move the service closer to the drive root.'),
  e('NX-E110', 'A flag value is not allowed', 'The command line asks for something NEXUS does not know or that cannot be combined.', 'Run nexus upgrade --help and fix the flags.'),
  e('NX-E111', 'These options cannot be used together', 'One option needs another, or two options exclude each other.', 'Drop one of the two options.'),
  e('NX-E120', 'Overrides are disabled in this session', 'This session forbids the flags that override a safety gate.', 'Ask the engineer to run this step in their own terminal.'),
  e('NX-E201', 'This folder is not a git repository', 'A plan is tied to one git commit, so NEXUS needs the service as a git clone.', 'Clone the service with git and run this again.'),
  e('NX-E202', 'The repository has no commit yet', 'A plan describes a commit, and there is none.', 'Commit the current state first.'),
  e('NX-E204', 'You have uncommitted changes', 'NEXUS edits only a clean tree, so all of its changes are one diff.', 'git status   (then commit or stash your work and run this again)'),
  e('NX-E205', 'Git does not know who you are', 'A commit needs a name and an e-mail address.', 'git config user.name "Your Name"   (and user.email)'),
  e('NX-E301', 'NEXUS cannot tell which Node this service uses', 'No Node version is declared anywhere NEXUS reads, and NEXUS does not guess.', 'Run again with --from <major>, for example --from 18.'),
  e('NX-E302', 'The Node version is declared in a way NEXUS cannot read', 'A value such as lts/* or a CI variable does not name a major.', 'Run again with --from <major>, or pin a major in the project.'),
  e('NX-E303', 'That Node version is not supported', 'NEXUS supports upgrades from Node 14 to 23 to Node 24.', 'Check the declared Node version, or use --from <major> for 14 to 23.'),
  e('NX-I301', 'Nothing to do', 'Every declared Node version is already 24.', 'Nothing to do.', 0),
  e('NX-E401', 'There is no package-lock.json', 'Tests run with npm ci, which needs a lockfile, and NEXUS never creates one.', 'Run npm install --package-lock-only with your own Node and commit it.'),
  e('NX-E402', 'The lockfile cannot be read', 'NEXUS reads lockfile versions 1, 2 and 3 only and never regenerates one.', 'Restore package-lock.json from git.'),
  e('NX-E405', 'A dependency does not allow the target Node', 'A package that says it does not support the target Node may break at run time.', "Read the dependency's release notes, then upgrade it with your own tools.", 1),
  e('NX-E406', 'A native module cannot be built for the target Node', 'A native module needs a build or a download for the new Node.', 'Ask whether the bank registry has the module built for the target Node.', 1),
  e('NX-E408', 'A dependency is known not to work on Node 24', 'The dependency database marks it as a blocker.', "Read the database note with nexus deps, then upgrade or replace it with your own tools.", 1),
  e('NX-E409', 'The lockfile does not match package.json', 'npm ci stopped because package.json and the lockfile disagree. This is not a native-module failure.', 'Regenerate the lockfile with your own npm and commit it.', 1),
  e('NX-E503', 'The repository moved since the plan was made', 'A plan describes one git commit and HEAD is somewhere else now.', 'Run the same command again: NEXUS makes a new plan.'),
  e('NX-E504', 'A file changed since the plan', 'A file the plan names was edited after the plan was made.', 'Run the same command again: NEXUS makes a new plan.'),
  e('NX-E505', 'The plan no longer matches the code', 'The edits NEXUS computes now differ from the approved plan.', 'Read the new plan, then run the command again.'),
  e('NX-E512', 'NEXUS could not read a file it must edit', 'The analysis failed for a file the recipes need to read.', 'Run nexus detect and read the errors list.'),
  e('NX-E603', 'A written file failed its check; all files were restored', 'NEXUS checks every file after writing it and puts the old bytes back on any failure.', 'Nothing was changed; run nexus detect and send the report to the NEXUS owner.'),
  e('NX-E605', 'NEXUS could not put some files back', 'A restore failed after a failed write.', 'git status, then git checkout -- <files> (you run it; the tree was clean before).'),
  e('NX-E701', 'Tests already fail on the old Node', 'A failure after the upgrade could not be blamed on it.', 'Fix the failing tests on the old Node, commit, and run this again.', 1),
  e('NX-E702', 'Tests fail on the new Node', 'The tests passed on the old Node and fail on the hop target.', 'Open the log named above, fix the cause, commit, and run this again.', 1),
  e('NX-E706', 'A test stage failed', 'A stage of the validate run exited with a non-zero code, and the log does not show a native build or a lockfile mismatch.', 'Read the stage log in the evidence folder.', 1),
  e('NX-E801', 'The saved progress does not match this folder', 'The git history, the service or the NEXUS version changed since the last run.', 'nexus upgrade --restart'),
  e('NX-E802', 'Saved progress cannot be read', 'The state file is damaged or was written by a newer NEXUS.', 'nexus upgrade --restart   (moves the old file aside)'),
  e('NX-E803', 'Another upgrade is running on this service', 'A run lock exists in the evidence folder.', 'Wait for it, or delete upgrade/run.lock if you are sure nothing is running.'),
  e('NX-E804', 'NEXUS cannot write the evidence', 'The evidence folder is not writable or the disk is full.', 'Free space or choose another folder with --out.'),
  e('NX-E900', 'NEXUS has an internal problem', 'A check inside NEXUS failed that should never fail.', 'Send the evidence folder and the command to the NEXUS owner.'),
  e('NX-W112', 'A project .npmrc names a registry or a token', 'A project .npmrc that names a registry or a token is refused until that host is allow-listed. The value is never shown.', 'Add the host to the LEAP allow-list, or remove the registry line.', 0),
  e('NX-W204', 'Uncommitted changes (read-only run)', 'This run changes nothing, but --apply would refuse.', 'git status   (commit or stash before you use --apply)', 0),
  e('NX-W306', 'Declared Node versions disagree', 'Files of the project name different Node versions; NEXUS starts from the lowest one.', 'Make the files agree, or give --from.', 0),
  e('NX-W402', 'yarn and pnpm projects are tested with npm ci only', 'validate runs npm ci; a yarn or pnpm project has no package-lock.json.', 'Test this service with its own tools.', 0),
  e('NX-W410', 'The dependency database is out of date', 'The built-in dependency database is older than 180 days.', 'Ask the NEXUS owner for a current dependency-compat.json.', 0),
  e('NX-W312', 'Runtime declarations still name an older Node', 'engines, .nvmrc, Dockerfile or CI still name the old Node.', 'nexus bump-runtime . --write', 0),
  e('NX-W401', 'Lockfile v1: engines are unknown', 'A version 1 lockfile holds no engines data, so nothing is proven.', 'Regenerate the lockfile with your own npm.', 0),
  e('NX-W404', 'A certificate has a weak key', 'A key under 2048 bits (RSA) is weak.', 'Ask the certificate owner.', 0),
  e('NX-W405', 'A private key file is in the project', 'A private key does not belong in source control.', 'Remove it from the project with your own tools.', 0),
  e('NX-W411', 'A dependency should be upgraded or replaced for Node 24', 'The dependency database marks it as replace or upgrade.', 'Read nexus deps and decide with the dependency owner.', 0),
  e('NX-W702', 'No runtime for an intermediate Node', 'The hop could not be tested on its own end version.', 'Provide docker or --node-bin for that major to test it.', 0),
  e('NX-W703', 'Tests were not run', 'Tests run only with --execute and a runtime provider.', 'Add --execute (and docker or --node-bin).', 0),
];

export type Lookup = (code: string) => CatalogueEntry | undefined;

/** Shared catalogue first, then the private fallback. */
export const defaultLookup: Lookup = (code) => entryFor(code) ?? FALLBACK.find((x) => x.code === code);
/** The private table only. Used by golden tests so the wording of the sessions never depends on the shared catalogue. */
export const fallbackOnly: Lookup = (code) => FALLBACK.find((x) => x.code === code);

/** What `upgrade` knows about a code, with safe defaults when nobody does. */
export function describeCode(code: string, lookup: Lookup = defaultLookup): CatalogueEntry {
  return lookup(code) ?? { code, title: 'NEXUS stopped', why: 'No further explanation is available for this code.', fix: 'Run nexus explain ' + code, exit: 2, commands: ['upgrade'] };
}

/**
 * A refusal or a block of `upgrade`. It extends the shared NexusRefusal, so callers elsewhere can catch either.
 * `detail` is the one plain sentence (names, counts, file:line only); `next` overrides the catalogue's `Next:` line.
 */
export class UpgradeRefusal extends NexusRefusal {
  readonly detail: string | undefined;
  /** The stage the problem was found in, for the stage line of the screen. */
  stage: string | undefined;
  /** 1 for a red gate (the service blocks the upgrade), 2 for a refusal or an error. */
  readonly exitCode: 1 | 2;
  constructor(code: string, detail?: string, next?: string, o: { exitCode?: 1 | 2; stage?: string } = {}) {
    super(code, detail, next);
    this.detail = detail;
    this.exitCode = o.exitCode ?? (describeCode(code).exit === 1 ? 1 : 2);
    this.stage = o.stage;
  }
}

/** First sentence rule: end with a full stop. */
export function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return /[.!?]$/.test(t) ? t : t + '.';
}
