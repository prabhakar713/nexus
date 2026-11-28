import { describe, it, expect } from 'vitest';
import { attrsOf, expectItem, find, itemsOf, routes } from './inventory-helpers.js';

/**
 * HTTP route patterns (T41, SPEC 1.4 and 1.6): Express, Koa, Fastify, NestJS, Hapi; the receiver-proof ladder; F1-A45 and F1-A46's route half.
 * Each case is a generated service; the assertions are about semantics (method, path, scope, confidence, reason, line), never about hand-written JSON.
 */
const EXPRESS_HEAD = "const express = require('express');\nconst app = express();\n";

describe('express: receiver proof', () => {
  it.each([
    ['express() from require', "const express = require('express');\nconst app = express();\napp.get('/a', h);\n", 'GET /a', 'app'],
    ['express() from an ES import', "import express from 'express';\nconst app = express();\napp.post('/a', h);\n", 'POST /a', 'app'],
    ['express() without a variable', "const express = require('express');\nexpress().put('/a', h);\n", 'PUT /a', 'app'],
    ['require(...)() call', "const app = require('express')();\napp.delete('/a', h);\n", 'DELETE /a', 'app'],
    ['express.Router()', "const express = require('express');\nconst r = express.Router();\nr.patch('/a', h);\n", 'PATCH /a', 'router'],
    ['Router from a named import', "import { Router } from 'express';\nconst r = Router();\nr.options('/a', h);\n", 'OPTIONS /a', 'router'],
    ['Router from destructured require', "const { Router } = require('express');\nconst r = Router();\nr.head('/a', h);\n", 'HEAD /a', 'router'],
    ['namespace import', "import * as e from 'express';\nconst app = e.default();\napp.all('/a', h);\n", 'ALL /a', 'app'],
    ['an alias of the app', "const express = require('express');\nconst app = express();\nconst alias = app;\nalias.get('/a', h);\n", 'GET /a', 'app'],
    ['a typed parameter (TypeScript)', "import { Application } from 'express';\nexport function mount(app: Application) { app.get('/a', h); }\n", 'GET /a', 'app'],
  ])('%s is SAFE', (_title, source, route, scope) => {
    const items = itemsOf({ 'src/a.ts': source });
    expect(routes(items)).toEqual([route]);
    expectItem(items, { category: 'http-route', confidence: 'SAFE', reason: null, attrs: { scope } });
  });

  it('F1-A45 an unproven receiver with a literal path and a handler is UNPROVEN unproven-receiver; map.get is nothing', () => {
    const items = itemsOf({
      'src/a.js': "function mount(app) { app.get('/x', h); }\nconst map = new Map();\nmap.get('k');\nmap.get('/looks-like-a-path');\ncache.get('/also', 1);\nconst o = {};\no.set('a', 1);\n",
    });
    const r = find(items, { category: 'http-route' });
    expect(r.map((i) => [i.confidence, i.reason, i.line, attrsOf(i).path, attrsOf(i).method])).toEqual([
      ['UNPROVEN', 'unproven-receiver', 1, '/x', 'GET'],
      ['UNPROVEN', 'unproven-receiver', 5, '/also', 'GET'],
    ]);
  });

  it('a local function named express does not prove anything', () => {
    const items = itemsOf({ 'src/a.js': "function express() { return { get() {} }; }\nconst app = express();\napp.get('/x', h);\n" });
    expectItem(items, { category: 'http-route', confidence: 'UNPROVEN', reason: 'unproven-receiver' });
    expect(find(items, { category: 'http-route', confidence: 'SAFE' })).toEqual([]);
  });

  it('a receiver proven to be another package is not reported at all', () => {
    const items = itemsOf({ 'src/a.js': "const axios = require('axios');\nconst c = axios.create();\nc.get('/x', cfg);\n" });
    expect(find(items, { category: 'http-route' })).toEqual([]);
  });

  it('a call without a handler or with a path that is not literal is not an unproven route', () => {
    const items = itemsOf({ 'src/a.js': "function f(a, b) { a.get('/x'); b.get(name, h); b.post('x', h); }\n" });
    expect(find(items, { category: 'http-route' })).toEqual([]);
  });
});

describe('express: paths and the confidence ladder', () => {
  it('static, const-joined and template paths are SAFE', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}const BASE = '/v1';\napp.get(BASE + '/x', h);\napp.get(\`\${BASE}/y\`, h);\napp.get('/' + 'z', h);\n` });
    expect(routes(items)).toEqual(['GET /v1/x', 'GET /v1/y', 'GET /z']);
    expect(find(items, { category: 'http-route', confidence: 'SAFE' })).toHaveLength(3);
  });

  it('a static head with a dynamic tail is REVIEW partial-path with the head and /{dynamic}', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get('/v1/' + id, h);\napp.get(\`/items/\${id}\`, h);\n` });
    expect(routes(items)).toEqual(['GET /v1/{dynamic}', 'GET /items/{dynamic}']);
    expect(find(items, { category: 'http-route', confidence: 'REVIEW', reason: 'partial-path' })).toHaveLength(2);
  });

  it('a dynamic head, a call or an unknown variable is UNPROVEN dynamic-path with a null path', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get(base + '/x', h);\napp.get(build(), h);\napp.get(p, h);\n` });
    expect(find(items, { category: 'http-route', confidence: 'UNPROVEN', reason: 'dynamic-path' })).toHaveLength(3);
    for (const i of find(items, { category: 'http-route' })) expect(attrsOf(i).path).toBeNull();
  });

  it('a path array gives one item per element', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get(['/a', '/b'], h);\n` });
    expect(routes(items)).toEqual(['GET /a', 'GET /b']);
  });

  it('a computed method is UNPROVEN computed-method with method null; spread arguments are UNPROVEN spread-arguments', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}const m = pick();\napp[m]('/dyn', h);\napp.get(...args);\napp['post']('/lit', h);\n` });
    expectItem(items, { confidence: 'UNPROVEN', reason: 'computed-method', attrs: { method: null, path: '/dyn' } });
    expectItem(items, { confidence: 'UNPROVEN', reason: 'spread-arguments', line: 5 });
    expectItem(items, { confidence: 'SAFE', attrs: { method: 'POST', path: '/lit' } });
  });

  it('the query string of a path is cut off silently; a one-argument get is the settings getter', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get('/q?x=1', h);\nconst v = app.get('view engine');\n` });
    expect(routes(items)).toEqual(['GET /q']);
  });

  it('the same route twice gives two items; a route inside a condition is reported', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get('/twice', h);\napp.get('/twice', h);\nif (process.env.FLAG) { app.get('/maybe', h); }\n` });
    expect(routes(items)).toEqual(['GET /twice', 'GET /twice', 'GET /maybe']);
    expect(find(items, { category: 'http-route', confidence: 'SAFE' })).toHaveLength(3);
  });

  it('a path with a secret-like segment is redacted and REVIEW', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.post('/hook/Ab12Cd34Ef56Gh78Ij90Kl12Mn34', h);\n` });
    expectItem(items, { category: 'http-route', confidence: 'REVIEW', reason: 'redacted-literal', attrs: { path: '/hook/{redacted}', pathRedacted: true } });
  });

  it('health is computed from the last segment: health, healthz, live, livez, liveness, ping, alive, ready, readyz, readiness; status is not health', () => {
    const paths: Array<[string, string | null]> = [
      ['/health', 'liveness'], ['/Healthz', 'liveness'], ['/live', 'liveness'], ['/livez', 'liveness'], ['/liveness', 'liveness'], ['/ping', 'liveness'], ['/alive', 'liveness'],
      ['/ready', 'readiness'], ['/readyz', 'readiness'], ['/readiness', 'readiness'], ['/actuator/health', 'liveness'], ['/api/health/:probe', 'liveness'],
      ['/status', null], ['/healthy', null], ['/health/check', null],
    ];
    const src = EXPRESS_HEAD + paths.map(([p]) => `app.get('${p}', h);`).join('\n') + '\n';
    const items = itemsOf({ 'src/a.js': src });
    expect(find(items, { category: 'http-route' }).map((i) => [attrsOf(i).path, attrsOf(i).health])).toEqual(paths);
  });
});

describe('express: mounts and chains', () => {
  it('app.use(path, router) is an express-mount item with method null; app.use(fn) and app.use(router) are not items', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}const r = express.Router();\napp.use(express.json());\napp.use(r);\napp.use('/api', r);\napp.use(cors);\n` });
    expectItem(items, { category: 'http-route', kind: 'express-mount', line: 6, attrs: { method: null, path: '/api', scope: 'app' } });
    expect(find(items, { category: 'http-route' })).toHaveLength(1);
  });

  it('router paths are not joined with mount paths (limitation L-1): two items', () => {
    const items = itemsOf({
      'src/r.js': "const { Router } = require('express');\nconst r = Router();\nr.get('/:id', h);\nmodule.exports = r;\n",
      'src/app.js': `${EXPRESS_HEAD}app.use('/accounts', require('./r'));\n`,
    });
    expect(routes(items)).toEqual(['* /accounts', 'GET /:id']);
    expect(find(items, { category: 'http-route' })).toHaveLength(2);
  });

  it('route() chains give one item per verb at the line of the verb token', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.route('/limits')\n  .get(h)\n  .put(h)\n  .post(h);\n` });
    expect(find(items, { category: 'http-route' }).map((i) => [attrsOf(i).method, attrsOf(i).path, i.line])).toEqual([['GET', '/limits', 4], ['PUT', '/limits', 5], ['POST', '/limits', 6]]);
  });

  it('multi-line calls use the line of the method token', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app\n  .get(\n    '/x',\n    h,\n  );\n` });
    expectItem(items, { category: 'http-route', line: 4 });
  });
});

describe('koa', () => {
  const HEAD = "const Router = require('@koa/router');\n";
  it('constructor prefix, later prefix(), named routes, del', () => {
    const items = itemsOf({
      'src/a.js': `${HEAD}const r = new Router({ prefix: '/v1' });\nr.get('/a', h);\nr.get('named', '/b', h);\nr.del('/c', h);\nr.post('/d/:id', h);\nconst q = new Router();\nq.prefix('/v2');\nq.get('/e', h);\nconst s = new Router();\ns.get('/f', h);\n`,
    });
    expect(find(items, { category: 'http-route' }).map((i) => [i.kind, attrsOf(i).method, attrsOf(i).path, attrsOf(i).prefix])).toEqual([
      ['koa', 'GET', '/v1/a', '/v1'], ['koa', 'GET', '/v1/b', '/v1'], ['koa', 'DELETE', '/v1/c', '/v1'], ['koa', 'POST', '/v1/d/:id', '/v1'],
      ['koa', 'GET', '/v2/e', '/v2'], ['koa', 'GET', '/f', null],
    ]);
    expect(find(items, { category: 'http-route' }).every((i) => attrsOf(i).scope === 'router' && i.confidence === 'SAFE')).toBe(true);
  });

  it('koa-router (the old package name) and an ES import work; a dynamic prefix makes the path unknown', () => {
    const items = itemsOf({
      'src/a.js': "import Router from 'koa-router';\nconst r = new Router();\nr.get('/old', h);\nconst d = new Router({ prefix: pre });\nd.get('/x', h);\n",
    });
    expectItem(items, { category: 'http-route', kind: 'koa', attrs: { path: '/old' }, confidence: 'SAFE' });
    expectItem(items, { category: 'http-route', kind: 'koa', confidence: 'UNPROVEN' });
  });

  it('a koa app without a router gives no route', () => {
    const items = itemsOf({ 'src/a.js': "const Koa = require('koa');\nconst app = new Koa();\napp.use(async (ctx, next) => next());\napp.listen(3000);\n" });
    expect(find(items, { category: 'http-route' })).toEqual([]);
  });
});

describe('fastify', () => {
  const HEAD = "const fastify = require('fastify')();\n";
  it('shorthand verbs, route(), method arrays', () => {
    const items = itemsOf({
      'src/a.js': `${HEAD}fastify.get('/a', opts, h);\nfastify.post('/b', h);\nfastify.route({ method: 'DELETE', url: '/c', handler: h });\nfastify.route({ method: ['GET', 'HEAD'], url: '/d', handler: h });\nfastify.all('/e', h);\n`,
    });
    expect(find(items, { category: 'http-route' }).map((i) => [i.line, attrsOf(i).method, attrsOf(i).path])).toEqual([
      [2, 'GET', '/a'], [3, 'POST', '/b'], [4, 'DELETE', '/c'], [5, 'GET', '/d'], [5, 'HEAD', '/d'], [6, 'ALL', '/e'],
    ]);
  });

  it('register with an inline plugin and a prefix; nested prefixes are joined; the plugin parameter is the instance', () => {
    const items = itemsOf({
      'src/a.js': `${HEAD}fastify.register(async (instance) => {\n  instance.get('/ping', h);\n  instance.register(async (inner) => { inner.get('/deep', h); }, { prefix: '/inner' });\n}, { prefix: '/outer' });\nfastify.register(plugin, { prefix: '/p' });\nasync function plugin(app) { app.get('/named', h); }\n`,
    });
    expect(find(items, { category: 'http-route' }).map((i) => [attrsOf(i).path, attrsOf(i).prefix, attrsOf(i).scope])).toEqual([
      ['/outer/ping', '/outer', 'plugin'], ['/outer/inner/deep', '/outer/inner', 'plugin'], ['/p/named', '/p', 'plugin'],
    ]);
  });

  it('a plugin registered with a dynamic prefix: unknown path', () => {
    const items = itemsOf({ 'src/a.js': `${HEAD}fastify.register(async (i) => { i.get('/x', h); }, { prefix: pre });\n` });
    expectItem(items, { category: 'http-route', confidence: 'UNPROVEN' });
  });

  it('Fastify() factory call, ES default import, and typed parameter', () => {
    const items = itemsOf({ 'src/a.ts': "import Fastify from 'fastify';\nconst f = Fastify({ logger: true });\nf.get('/x', h);\n" });
    expectItem(items, { category: 'http-route', kind: 'fastify', attrs: { path: '/x', scope: 'app' } });
  });

  it('a route() call with a dynamic url or method is UNPROVEN', () => {
    const items = itemsOf({ 'src/a.js': `${HEAD}fastify.route({ method: 'GET', url: u, handler: h });\nfastify.route({ method: m, url: '/z', handler: h });\n` });
    expectItem(items, { category: 'http-route', confidence: 'UNPROVEN', reason: 'dynamic-path' });
    expectItem(items, { category: 'http-route', confidence: 'UNPROVEN', reason: 'computed-method' });
  });
});

describe('nestjs', () => {
  const HEAD = "import { Controller, Get, Post, Put, Delete, Patch, Options, Head, All } from '@nestjs/common';\n";
  it('controller prefix joined; every verb decorator; the line is the decorator line', () => {
    const items = itemsOf({
      'src/a.controller.ts': `${HEAD}\n@Controller('pay')\nexport class A {\n  @Get()\n  list() {}\n\n  @Get(':id')\n  one() {}\n\n  @Post('x/y')\n  make() {}\n\n  @Put(':id') put() {}\n  @Delete(':id') del() {}\n  @Patch(':id') patch() {}\n  @Options('o') options() {}\n  @Head('h') head() {}\n  @All('a') all() {}\n}\n`,
    });
    expect(find(items, { category: 'http-route' }).map((i) => [i.line, attrsOf(i).method, attrsOf(i).path])).toEqual([
      [5, 'GET', '/pay'], [8, 'GET', '/pay/:id'], [11, 'POST', '/pay/x/y'], [14, 'PUT', '/pay/:id'], [15, 'DELETE', '/pay/:id'], [16, 'PATCH', '/pay/:id'],
      [17, 'OPTIONS', '/pay/o'], [18, 'HEAD', '/pay/h'], [19, 'ALL', '/pay/a'],
    ]);
  });

  it('a controller without a prefix, with slashes, with an array and with an object argument', () => {
    const items = itemsOf({
      'src/a.ts': `${HEAD}@Controller()\nclass A { @Get('/x/') x() {} }\n@Controller({ path: 'obj' })\nclass B { @Get('y') y() {} }\n@Controller(['m', 'n'])\nclass C { @Get('z') z() {} }\n`,
    });
    expect(routes(items).sort()).toEqual(['GET /m/z', 'GET /n/z', 'GET /obj/y', 'GET /x']);
  });

  it('decorators not imported from @nestjs/common prove nothing', () => {
    const items = itemsOf({ 'src/a.ts': "import { Get } from './my-decorators';\nclass A { @Get('x') x() {} }\n" });
    expect(find(items, { category: 'http-route' })).toEqual([]);
  });

  it('NestFactory.create gives a nest-bootstrap entry point; other decorators give nothing', () => {
    const items = itemsOf({
      'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { Module, Param, Body } from '@nestjs/common';\n@Module({})\nclass M {}\nasync function main() {\n  const app = await NestFactory.create(M);\n  await app.listen(3000);\n}\nmain();\n",
    });
    expectItem(items, { category: 'entry-point', kind: 'nest-bootstrap', file: 'src/main.ts', line: 6 });
    expect(find(items, { category: 'http-route' })).toEqual([]);
  });

  it('a dynamic controller prefix gives UNPROVEN dynamic-path', () => {
    const items = itemsOf({ 'src/a.ts': `${HEAD}@Controller(PREFIX)\nclass A { @Get('x') x() {} }\n` });
    expectItem(items, { category: 'http-route', confidence: 'UNPROVEN' });
  });
});

describe('hapi', () => {
  it('server.route with an object, an array and method arrays; Hapi path syntax kept', () => {
    const items = itemsOf({
      'src/a.js': "const Hapi = require('@hapi/hapi');\nconst server = Hapi.server({ port: 5000 });\nserver.route({ method: 'GET', path: '/a/{id}', handler: h });\nserver.route([\n  { method: 'POST', path: '/b', handler: h },\n  { method: ['PUT', 'PATCH'], path: '/c', handler: h },\n  { method: '*', path: '/d', handler: h },\n]);\n",
    });
    expect(find(items, { category: 'http-route' }).map((i) => [i.line, attrsOf(i).method, attrsOf(i).path, attrsOf(i).scope])).toEqual([
      [3, 'GET', '/a/{id}', 'server'], [5, 'POST', '/b', 'server'], [6, 'PATCH', '/c', 'server'], [6, 'PUT', '/c', 'server'], [7, 'ALL', '/d', 'server'],
    ]);
    expect(JSON.stringify(items)).not.toContain('5000');
  });

  it('new Hapi.Server(), the old package name, and a dynamic path', () => {
    const items = itemsOf({ 'src/a.js': "const Hapi = require('hapi');\nconst s = new Hapi.Server();\ns.route({ method: 'GET', path: p, handler: h });\ns.route({ method: 'GET', path: '/ok', handler: h });\n" });
    expectItem(items, { category: 'http-route', kind: 'hapi', confidence: 'UNPROVEN', reason: 'dynamic-path' });
    expectItem(items, { category: 'http-route', kind: 'hapi', confidence: 'SAFE', attrs: { path: '/ok' } });
  });
});

describe('route item shape', () => {
  it('every route item has exactly the whitelisted keys in the documented order', () => {
    const items = itemsOf({ 'src/a.js': `${EXPRESS_HEAD}app.get('/x', h);\n` });
    expect(Object.keys(items[0]!)).toEqual(['id', 'category', 'kind', 'confidence', 'reason', 'file', 'line', 'attrs']);
    expect(Object.keys(attrsOf(items[0]!))).toEqual(['method', 'path', 'scope', 'prefix', 'health', 'pathRedacted']);
  });
});
