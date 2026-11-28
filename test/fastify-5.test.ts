import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { analyseFastify5, runOnText } from '../src/recipes/fastify-5.js';

describe('nexus.fastify-5', () => {
  it('rewrites positional fastify.listen(port, host) and req.connection idempotently', () => {
    const input = `const fastify = require('fastify')();
fastify.get('/ip', (req, reply) => {
  return { ip: req.connection.remoteAddress };
});
fastify.listen(3000, '0.0.0.0');
`;
    const first = runOnText('server.js', input);
    expect(first.edits).toBe(2);
    expect(first.text).toContain('req.socket.remoteAddress');
    expect(first.text).toContain("fastify.listen({ port: 3000, host: '0.0.0.0' })");

    const second = runOnText('server.js', first.text);
    expect(second.edits).toBe(0);
    expect(second.text).toBe(first.text);
  });

  it('flags reply.sent = true as REVIEW', () => {
    const input = `const fastify = require('fastify')();
fastify.get('/raw', (req, reply) => {
  reply.sent = true;
  reply.raw.end('ok');
});
`;
    const project = newAnalysisProject();
    const sf = project.createSourceFile('raw.js', input);
    const sites = analyseFastify5(sf);
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason.includes('fastify-reply-sent-removed'))).toBe(true);
  });

  it('leaves non-Fastify objects untouched', () => {
    const input = `const fake = { listen(p) { return p; }, get(_u, cb) { cb({ connection: {} }, { sent: false }); } };
fake.listen(8080);
fake.get('/x', (req, reply) => { reply.sent = true; return req.connection; });
`;
    const r = runOnText('fake.js', input);
    expect(r.edits).toBe(0);
    expect(r.text).toBe(input);
  });
});
