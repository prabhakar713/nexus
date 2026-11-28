import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { newAnalysisProject } from '../src/core/project.js';
import { analyseExpress5 } from '../src/recipes/express-5.js';

const run = harness('nexus.express-5');

describe('nexus.express-5 (Phase 4)', () => {
  it('rewrites app.del and router.del to .delete for Express bindings', () => {
    const input = `const express = require('express');
const app = express();
const router = express.Router();
app.del('/items/:id', (req, res) => res.status(204).end());
router.del('/sub/:id', (req, res) => res.status(204).end());
`;
    const r = run('app.js', input);
    expect(r.edits).toBe(2);
    expect(r.text).toContain("app.delete('/items/:id'");
    expect(r.text).toContain("router.delete('/sub/:id'");
  });

  it('rewrites res.json(status, body) and res.send(status, body) inside Express route handlers', () => {
    const input = `const express = require('express');
const app = express();
app.get('/ok', (req, res) => {
  res.json(200, { ok: true });
});
app.post('/err', function (req, res) {
  res.send(400, 'bad');
});
`;
    const r = run('app.js', input);
    expect(r.edits).toBe(2);
    expect(r.text).toContain('res.status(200).json({ ok: true })');
    expect(r.text).toContain("res.status(400).send('bad')");
  });

  it('leaves non-Express objects untouched', () => {
    const input = `const cache = { del(k) { return k; } };
cache.del('a');
const fake = { get(_p, cb) { cb({}, { json(a, b) { return [a, b]; } }); } };
fake.get('/x', (req, res) => res.json(200, { ok: true }));
`;
    const r = run('app.js', input);
    expect(r.edits).toBe(0);
    expect(r.text).toBe(input);
  });

  it('rewrites res.sendfile to res.sendFile, rewrites safe "*" wildcards to "/*splat", and flags req.params[0] wildcards + res.redirect("back") as REVIEW', () => {
    const input = `const express = require('express');
const app = express();
app.get('/file', (req, res) => res.sendfile('/tmp/a.txt'));
app.post('/back', (req, res) => res.redirect('back'));
app.get('*', (req, res) => res.status(404).end());
app.get('*', (req, res) => res.send(req.params[0]));
`;
    const r = run('app.js', input);
    expect(r.edits).toBe(2);
    expect(r.text).toContain("res.sendFile('/tmp/a.txt')");
    expect(r.text).toContain("app.get('/*splat'");
    expect(r.text).toContain("res.redirect('back')");

    const project = newAnalysisProject();
    const sf = project.createSourceFile('app.js', input);
    const sites = analyseExpress5(sf);
    const reasons = sites.filter((s) => s.confidence === 'REVIEW').map((s) => s.reason);
    expect(reasons.some((x) => x.includes('express-redirect-back-removed'))).toBe(true);
    expect(reasons.some((x) => x.includes('express-wildcard-route'))).toBe(true);
  });
});
