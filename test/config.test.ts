import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { orderServices, validateConfigText } from '../src/core/config.js';

const base = `version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: payments-api, path: ../payments-api, dependsOn: [shared-lib] }
  - { name: shared-lib, path: ../shared-lib }
`;

function fail(text: string): string[] {
  const r = validateConfigText(text);
  expect(r.ok).toBe(false);
  if (r.ok) return [];
  return r.errors.map((e) => `${e.path}: ${e.message}`);
}

describe('config', () => {
  it('accepts the example and orders dependencies first', () => {
    const r = validateConfigText(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.version).toBe(1);
    expect(r.config.order.indexOf('shared-lib')).toBeLessThan(r.config.order.indexOf('payments-api'));
    expect(r.config.services.every((s) => s.supportedUpgrade)).toBe(true);
    expect(r.config.services.find((s) => s.name === 'payments-api')?.from).toBe(18);
  });

  it('orders independent services by name', () => {
    expect(orderServices({ services: [{ name: 'zebra' }, { name: 'alpha' }, { name: 'mid' }] })).toEqual(['alpha', 'mid', 'zebra']);
  });

  it('accepts per-service from so Node 14 and Node 22 can both target 24', () => {
    const r = validateConfigText(`version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: legacy, path: ../legacy, from: 14, to: 24 }
  - { name: current, path: ../current, from: 22 }
  - { name: outside, path: ../outside, from: 12, to: 24 }
`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const by = Object.fromEntries(r.config.services.map((s) => [s.name, s]));
    expect(by.legacy).toMatchObject({ from: 14, to: 24, supportedUpgrade: true });
    expect(by.current).toMatchObject({ from: 22, to: 24, supportedUpgrade: true });
    expect(by.outside).toMatchObject({ from: 12, to: 24, supportedUpgrade: false });
  });

  it('NEGATIVE: version must be 1', () => {
    expect(fail(base.replace('version: 1', 'version: 2')).join('\n')).toMatch(/version/);
  });
  it('NEGATIVE: service names must be unique', () => {
    const text = base + '  - { name: shared-lib, path: ../other }\n';
    expect(fail(text).join('\n')).toMatch(/duplicate service name/);
  });
  it('NEGATIVE: dependsOn must name a service', () => {
    expect(fail(base.replace('shared-lib', 'missing-lib')).join('\n')).toMatch(/unknown service/);
  });
  it('NEGATIVE: cycles are rejected', () => {
    const text = `version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: a, path: ../a, dependsOn: [b] }
  - { name: b, path: ../b, dependsOn: [a] }
`;
    expect(fail(text).join('\n')).toMatch(/dependency cycle/);
  });
  it('NEGATIVE: to must be greater than from', () => {
    expect(fail(base.replace('to: 24', 'to: 18')).join('\n')).toMatch(/greater than from/);
  });
  it('NEGATIVE: recipe ids must exist', () => {
    expect(fail(base.replace('nexus.util-is-array', 'no.such')).join('\n')).toMatch(/unknown recipe/);
  });
  it('NEGATIVE: paths must be relative to the config file', () => {
    const abs = path.resolve('/var', 'svc');
    expect(fail(base.replace('../payments-api', abs.replace(/\\/g, '/'))).join('\n')).toMatch(/relative/);
  });
});
