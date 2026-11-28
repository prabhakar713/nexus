import { Node, SyntaxKind, type CallExpression, type NewExpression } from 'ts-morph';
import { makeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Scheduled jobs (T41, SPEC phase 3 section 1.4 and 1.6): node-cron, agenda, bull, and `setInterval` timers.
 * Second-hand call shapes (SPEC 0.8): `cron.schedule(expression, fn)`; `new Agenda(...)` with `agenda.define(name, ...)`, `agenda.every(interval, name)`,
 * `agenda.schedule(when, name)`; `new Queue(name)` (`bull`, default import) with `queue.process(...)` and `queue.add(data, { repeat: { cron | every } })`;
 * `setInterval(fn, ms)` (global or `timers`). A timer is REVIEW `timer-based-job` (it can be a heartbeat or a job; `setTimeout` is not reported). Cron expressions,
 * agenda interval phrases, queue and job names are structural literals; a non-literal one is UNPROVEN `dynamic-path`. Confirmed against nothing (offline).
 */
const BULL_MODULES = ['bull'];

function job(ctx: FileCtx, out: RawItem[], kind: string, line: number, attrs: { schedule?: string | null; intervalMs?: number | null; name?: string | null }, unproven = false, review = false): void {
  const opts = unproven ? ({ confidence: 'UNPROVEN', reason: 'dynamic-path' } as const) : review ? ({ confidence: 'REVIEW', reason: 'timer-based-job' } as const) : {};
  out.push(makeItem('scheduled-job', kind, ctx.file, line, attrs, opts));
}

export const jobs: PatternModule = {
  id: 'jobs',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['node-cron', 'agenda', ...BULL_MODULES],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    // Bull queues seen in this file: declaration -> whether a process / repeat item already represents it.
    const queues = new Map<Node, { line: number; name: string | null; represented: boolean }>();
    const queueOf = (recv: Node): { decl: Node | undefined; info: { line: number; name: string | null; represented: boolean } | undefined } => {
      const e = unwrapExpression(recv);
      const decl = Node.isIdentifier(e) ? e.getSymbol()?.getDeclarations()[0] : undefined;
      return { decl, info: decl === undefined ? undefined : queues.get(decl) };
    };
    // 1. instances first (new Queue(...)), so that calls on them can be matched in document order below.
    for (const n of ctx.all<NewExpression>(SyntaxKind.NewExpression)) {
      const sym = ctx.symbolOf(n);
      if (sym === null || !BULL_MODULES.includes(sym.module)) continue;
      const shape = shapeOf(sym);
      if (shape !== '!' && shape !== '.default!' && shape !== '.Queue!') continue;
      const parent = n.getParent();
      const decl = parent !== undefined && Node.isVariableDeclaration(parent) ? parent : undefined;
      const name = ctx.strOf(n.getArguments()[0]);
      if (decl !== undefined) queues.set(decl, { line: n.getStartLineNumber(), name, represented: false });
      else job(ctx, out, 'bull', n.getStartLineNumber(), { name }, name === null);
    }
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = unwrapExpression(call.getExpression());
      const args = call.getArguments();
      // timers
      if (Node.isIdentifier(callee) && callee.getText() === 'setInterval') {
        const sym = ctx.isGlobal(callee, 'setInterval') ? { module: 'global' } : ctx.symbolOf(callee);
        const fromTimers = sym !== null && (sym.module === 'global' || sym.module === 'timers' || sym.module === 'timers/promises');
        if (fromTimers) job(ctx, out, 'timer-interval', call.getStartLineNumber(), { intervalMs: ctx.numOf(args[1]) }, false, true);
        continue;
      }
      // import { schedule } from 'node-cron'
      if (Node.isIdentifier(callee)) {
        const s = ctx.symbolOf(callee);
        if (s !== null && s.module === 'node-cron' && shapeOf(s) === '.schedule') {
          const expr = ctx.strOf(args[0]);
          job(ctx, out, 'node-cron', call.getStartLineNumber(), { schedule: expr }, expr === null);
        }
        continue;
      }
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const line = ctx.nameLine(callee);
      const sym = ctx.symbolOf(callee.getExpression());
      // timers.setInterval
      if (name === 'setInterval' && sym !== null && (sym.module === 'timers' || sym.module === 'timers/promises') && sym.steps.length === 0) {
        job(ctx, out, 'timer-interval', line, { intervalMs: ctx.numOf(args[1]) }, false, true);
        continue;
      }
      // node-cron
      if (name === 'schedule' && sym !== null && sym.module === 'node-cron' && (sym.steps.length === 0 || shapeOf(sym) === '.default')) {
        const expr = ctx.strOf(args[0]);
        const opts = ctx.objectOf(args[2]);
        const jobName = opts === undefined ? null : ctx.strOf(ctx.prop(opts, 'name')?.value);
        job(ctx, out, 'node-cron', line, { schedule: expr, name: jobName }, expr === null);
        continue;
      }
      // agenda
      if (sym !== null && sym.module === 'agenda' && ['!', '.Agenda!', '.default!'].includes(shapeOf(sym))) {
        if (name === 'define') { const n = ctx.strOf(args[0]); job(ctx, out, 'agenda', line, { name: n }, n === null); }
        else if (name === 'every' || name === 'schedule') {
          const when = ctx.strOf(args[0]);
          const n = ctx.strOf(args[1]);
          job(ctx, out, 'agenda', line, { schedule: when, name: n }, when === null || (args[1] !== undefined && n === null && Node.isIdentifier(unwrapExpression(args[1]))));
        }
        continue;
      }
      // bull
      const q = queueOf(callee.getExpression());
      if (q.info !== undefined) {
        if (name === 'process') {
          q.info.represented = true;
          job(ctx, out, 'bull', line, { name: q.info.name }, q.info.name === null);
        } else if (name === 'add') {
          // queue.add(data, { repeat: { cron } }) or queue.add(jobName, data, opts)
          for (const a of args) {
            const o = ctx.objectOf(a);
            const repeat = o === undefined ? undefined : ctx.prop(o, 'repeat')?.value;
            const r = repeat === undefined ? undefined : ctx.objectOf(repeat);
            if (r === undefined) continue;
            const cron = ctx.strOf(ctx.prop(r, 'cron')?.value);
            const every = ctx.numOf(ctx.prop(r, 'every')?.value);
            if (ctx.prop(r, 'cron') !== undefined || ctx.prop(r, 'every') !== undefined) {
              q.info.represented = true;
              job(ctx, out, 'bull', line, { schedule: cron, intervalMs: every, name: q.info.name }, ctx.prop(r, 'cron') !== undefined && cron === null);
            }
          }
        }
      }
    }
    for (const q of queues.values()) if (!q.represented) job(ctx, out, 'bull', q.line, { name: q.name }, q.name === null);
    return out;
  },
};
