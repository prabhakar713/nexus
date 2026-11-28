import { describe, it, expect } from 'vitest';
import { renderExecutiveHtml, renderFleetHtml, type FleetHtmlStatus } from '../src/core/fleet-html.js';

const SAMPLE_STATUS: FleetHtmlStatus = {
  head: 'abc123',
  activeService: 'payments-api',
  services: [
    { name: 'shared-lib', from: 16, state: 'done', nextGate: null, approvals: [{ gate: 'sign-off', actor: 'alice', at: '2026-11-28T00:00:00Z' }], blocker: null },
    { name: 'payments-api', from: 14, state: 'blocked', nextGate: 'tests-green-new', approvals: [], blocker: 'crypto.createCipher review' },
    { name: 'ledger-batch', from: 18, state: 'pending', nextGate: 'start', approvals: [], blocker: null },
  ],
};

describe('fleet & executive HTML reports (IMP-07)', () => {
  it('renders fleet.html with zero-network CSP and all services', () => {
    const html = renderFleetHtml(SAMPLE_STATUS);
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain('shared-lib');
    expect(html).toContain('payments-api');
    expect(html).toContain('ledger-batch');
  });

  it('renders executive.html with no JavaScript and A4 print rules', () => {
    const html = renderExecutiveHtml(SAMPLE_STATUS);
    expect(html).not.toContain('<script');
    expect(html).toContain('@page { size: A4;');
    expect(html).toContain('1 of 3 services (33%)');
    expect(html).toContain('crypto.createCipher review');
  });
});
