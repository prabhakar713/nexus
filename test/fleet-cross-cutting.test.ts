import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll } from 'vitest';
import { registerFleet } from '../src/cli/register-fleet.js';
import { canonicalJson as canonical, sha256Hex } from '../src/core/canonical.js';
import type { CliContext } from '../src/core/cmd.js';
import { Driver, ENG1, NOW, SVC_OWNER, evidenceCopy, fixedDeps, ledgerText, makeFleet } from './fleet-helpers.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { LEDGER_HEADS } from './phase3-helpers.js';

/**
 * C-01..C-10 for every `nexus fleet` subcommand (T44). The generic harness hands each test a service copy; the fleet commands take a fleet folder instead, so
 * `args` ignores that copy and builds a fresh fleet folder (a temp copy of fixtures/phase3/fleet) for every run. The checks that read the service copy
 * (C-05, C-06: no read of .env/.npmrc; C-09, C-10: same result for odd directory names) still prove what they are for: nothing the command reads or prints
 * depends on those files, and the fleet folder with spaces and non-ASCII letters is tested separately in fleet-write.test.ts (F4-A51).
 */

const register = (ctx: CliContext): void => { registerFleet(ctx, fixedDeps()); };
const sourceFiles = [
  'src/fleet', 'src/commands/fleet-read.ts', 'src/commands/fleet-write.ts', 'src/commands/fleet-next.ts', 'src/cli/register-fleet.ts',
];
const ACT = ['--actor', ENG1, '--now', NOW];

let planned = '';   // sample L19 + a plan approval for cards-api
let rolledOut = ''; // sample L16 + cards-api through to rolled-out with the certification approval

beforeAll(async () => {
  const a = new Driver(makeFleet(19), 'cards-api');
  a.ok(await a.approve('service-owner', 'plan', SVC_OWNER), 'plan');
  planned = ledgerText(a.dir);
  const b = new Driver(makeFleet(16), 'cards-api');
  await b.readyToFinish();
  rolledOut = ledgerText(b.dir);
});

const withLedger = (n: number, text?: () => string): string => {
  const dir = makeFleet(n);
  if (text !== undefined) writeFileSync(path.join(dir, 'ledger.jsonl'), text());
  return dir;
};

describeCrossCutting({ name: 'fleet init', command: ['fleet', 'init'], register, takesDir: false, sourceFiles, args: () => ['--fleet', makeFleet(0), '--actor', 'synthetic.admin', '--now', NOW], okExits: [0] });
describeCrossCutting({ name: 'fleet status', command: ['fleet', 'status'], register, takesDir: false, sourceFiles, args: () => ['--fleet', makeFleet(19)], okExits: [0] });
describeCrossCutting({ name: 'fleet next', command: ['fleet', 'next'], register, takesDir: false, sourceFiles, args: () => ['--fleet', makeFleet(16)], okExits: [0] });
describeCrossCutting({ name: 'fleet start', command: ['fleet', 'start'], register, takesDir: true, sourceFiles, args: () => ['shared-lib-core', '--fleet', makeFleet(1), '--ticket', 'T1', ...ACT], okExits: [0] });
describeCrossCutting({
  name: 'fleet approve', command: ['fleet', 'approve'], register, takesDir: true, sourceFiles, okExits: [0],
  args: () => ['cards-api', '--fleet', makeFleet(19), '--role', 'service-owner', '--scope', 'plan', '--approver', SVC_OWNER, '--approval-ref', 'APR-1', ...ACT],
});
describeCrossCutting({
  name: 'fleet advance', command: ['fleet', 'advance'], register, takesDir: true, sourceFiles, okExits: [0],
  args: () => ['cards-api', '--fleet', withLedger(19, () => planned), '--to', 'changes', ...ACT],
});
describeCrossCutting({
  name: 'fleet gate', command: ['fleet', 'gate'], register, takesDir: true, sourceFiles, okExits: [0, 1],
  args: () => ['cards-api', '--fleet', makeFleet(19), '--to', 'changes'],
});
describeCrossCutting({
  name: 'fleet finish', command: ['fleet', 'finish'], register, takesDir: true, sourceFiles, okExits: [0],
  args: () => ['cards-api', '--fleet', withLedger(16, () => rolledOut), '--evidence', evidenceCopy(true), '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED', ...ACT],
});
describeCrossCutting({
  name: 'fleet block', command: ['fleet', 'block'], register, takesDir: true, sourceFiles, okExits: [0],
  args: () => ['cards-api', '--fleet', makeFleet(19), '--reason-code', 'SYN_TEST', ...ACT],
});
describeCrossCutting({
  name: 'fleet unblock', command: ['fleet', 'unblock'], register, takesDir: true, sourceFiles, okExits: [0],
  args: () => ['cards-api', '--fleet', blockedFleet(), '--approver', SVC_OWNER, '--approval-ref', 'APR-U', ...ACT],
});
describeCrossCutting({ name: 'fleet history', command: ['fleet', 'history'], register, takesDir: true, sourceFiles, okExits: [0], args: () => ['cards-api', '--fleet', makeFleet(19)] });
describeCrossCutting({ name: 'fleet verify', command: ['fleet', 'verify'], register, takesDir: false, sourceFiles, okExits: [0], args: () => ['--fleet', makeFleet(19), '--anchor', LEDGER_HEADS[19]] });

/** The sample L19 with cards-api blocked, built without the CLI (a library append) so that args stays synchronous. */
function blockedFleet(): string {
  const dir = makeFleet(19);
  const last = JSON.parse(ledgerText(dir).trim().split('\n').at(-1)!) as { hash: string };
  const entry: Record<string, unknown> = {
    v: 1, seq: 20, ts: '2026-11-20T00:00:00.000Z', actor: ENG1, event: 'service.block', service: 'cards-api', prev: last.hash,
    data: { fromState: 'baseline-ready', toState: 'blocked', reasonCode: 'SYN_TEST' },
  };
  entry.hash = sha256(entry);
  writeFileSync(path.join(dir, 'ledger.jsonl'), ledgerText(dir) + canonical(entry) + '\n');
  return dir;
}

function sha256(e: Record<string, unknown>): string { return sha256Hex(canonical(e)); }
