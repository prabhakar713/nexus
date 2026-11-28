import type { CliContext } from '../core/cmd.js';
import { runSuggest } from '../commands/suggest.js';

/**
 * T37: wires `nexus suggest` to commander (the CLI seam of T48). All logic lives in the pure handler runSuggest.
 * Registration in src/cli/index.ts is done once by the integrator: `registerSuggest(ctx);`.
 */
export function registerSuggest(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program.command('suggest').description('REVIEW proposals for the changes NEXUS never makes by itself (createCipher helper, url.parse, new Buffer, util.isError, process.assert, fs.rmdir, node: prefix, res._headers, localhost DNS order, @types/node and legacy-OpenSSL flag advice). Prints proposals and writes nothing; --accept <id> applies exactly one. Never commits.'),
  )
    .requiredOption('--project <dir>', 'the project to analyse')
    .option('--accept <site-id>', 'apply exactly one proposal (clean git tree required; exit 2 on any refusal; never commits)')
    .option('--expect-sha256 <hex>', 'with --accept: refuse unless the file still has this SHA-256 (shown as fileSha256 in the listing)')
    .option('--diff', 'add the unified diff of each proposal to the JSON (the diff contains source lines: operator terminal only)')
    .option('--node-protocol', 'opt in to the node: prefix proposals (also nexus.config.yaml style.nodeProtocol: true)')
    .action(async (opts: { project: string; accept?: string; expectSha256?: string; diff?: boolean; nodeProtocol?: boolean }) => {
      await ctx.run(() => runSuggest({
        project: opts.project,
        ...(opts.accept !== undefined ? { accept: opts.accept } : {}),
        ...(opts.expectSha256 !== undefined ? { expectSha256: opts.expectSha256 } : {}),
        diff: opts.diff === true,
        nodeProtocol: opts.nodeProtocol === true,
      }));
    });
}
