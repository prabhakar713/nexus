import { describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { handleMcpRequest } from '../src/commands/mcp.js';

describe('nexus mcp server', () => {
  it('responds to initialize and tools/list', async () => {
    const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(init?.result).toMatchObject({ serverInfo: { name: 'nexus-mcp' } });

    const list = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      'nexus_scan',
      'nexus_detect',
      'nexus_plan',
      'nexus_deps',
      'nexus_certs',
      'nexus_test_gen',
    ]);
  });

  it('executes nexus_scan and nexus_plan via tools/call', async () => {
    const scanRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'nexus_scan', arguments: { projectDir: path.resolve('fixtures/sample-service') } },
    });
    const scanText = (scanRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(scanText).frameworks).toContain('Express');

    const planRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'nexus_plan', arguments: { from: 18, to: 24 } },
    });
    const planText = (planRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(planText).upgrade.supported).toBe(true);
  });

  it('rejects projectDir escaping allowedRoot (SEC-01)', async () => {
    const res = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'nexus_scan', arguments: { projectDir: tmpdir() } },
      },
      { allowedRoot: path.resolve('fixtures') },
    );
    expect(res?.error?.code).toBe(-32602);
    expect(res?.error?.message).toContain('escapes allowed MCP workspace root');
  });
});
