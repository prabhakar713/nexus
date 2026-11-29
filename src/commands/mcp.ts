import { createInterface } from 'node:readline';
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { isInsideReal } from '../core/inside.js';
import { scanProject } from '../scanner/index.js';
import { detectInDir } from '../detect/index.js';
import { planMigration } from '../kb/index.js';
import { analyseLockfile } from '../commands/deps.js';
import { inventoryCerts } from '../commands/certs.js';
import { runTestGen } from '../commands/test-gen.js';
import { redactSecrets } from '../core/egress.js';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: 'nexus_scan',
    description: 'Read-only scan of Node.js version pins, frameworks, CI, Docker, and native module hints.',
    inputSchema: {
      type: 'object',
      properties: { projectDir: { type: 'string', description: 'Absolute path to the Node.js project directory' } },
      required: ['projectDir'],
    },
  },
  {
    name: 'nexus_detect',
    description: 'Find deprecated or removed Node.js APIs (file and line only, zero source snippets).',
    inputSchema: {
      type: 'object',
      properties: { projectDir: { type: 'string', description: 'Absolute path to the Node.js project directory' } },
      required: ['projectDir'],
    },
  },
  {
    name: 'nexus_plan',
    description: 'Return verified Node.js migration knowledge-base entries between two majors.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'number', description: 'Source Node.js major (e.g. 14, 16, 18)' },
        to: { type: 'number', description: 'Target Node.js major (e.g. 24)' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'nexus_deps',
    description: 'Analyse package-lock.json compatibility against a target Node.js major.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string' },
        target: { type: 'number', description: 'Target Node.js major (default 24)' },
      },
      required: ['projectDir'],
    },
  },
  {
    name: 'nexus_certs',
    description: 'Inventory certificates for OpenSSL 3.5 security level 2 compliance (no PEM or private key output).',
    inputSchema: {
      type: 'object',
      properties: { projectDir: { type: 'string' } },
      required: ['projectDir'],
    },
  },
  {
    name: 'nexus_test_gen',
    description: 'Generate runnable Node.js characterization tests for discovered HTTP routes and exports outside the project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string' },
        outDir: { type: 'string', description: 'Output folder outside the project directory' },
      },
      required: ['projectDir', 'outDir'],
    },
  },
] as const;

export interface McpServerOptions {
  /** Workspace root directory that all MCP projectDir arguments must stay inside. Defaults to NEXUS_MCP_ROOT or process.cwd(). */
  allowedRoot?: string;
}

class McpInvalidParamsError extends Error {}

function resolveAllowedRoot(opts?: McpServerOptions): string {
  const raw = opts?.allowedRoot ?? (process.env.NEXUS_MCP_ROOT || process.cwd());
  return path.resolve(raw);
}

function asDir(v: unknown, allowedRoot: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new McpInvalidParamsError('projectDir must be a non-empty string');
  const abs = path.resolve(v);
  if (!existsSync(abs)) throw new McpInvalidParamsError(`projectDir does not exist: ${abs}`);
  if (!isInsideReal(allowedRoot, abs)) {
    throw new McpInvalidParamsError(`projectDir escapes allowed MCP workspace root (${allowedRoot})`);
  }
  return abs;
}

export async function handleMcpRequest(req: JsonRpcRequest, opts?: McpServerOptions): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  const allowedRoot = resolveAllowedRoot(opts);

  if (req.method === 'notifications/initialized') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'nexus-mcp', version: '0.1.0' },
      },
    };
  }

  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const name = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    try {
      let payload: unknown;
      if (name === 'nexus_scan') {
        payload = await scanProject(asDir(args.projectDir, allowedRoot));
      } else if (name === 'nexus_detect') {
        payload = await detectInDir(asDir(args.projectDir, allowedRoot));
      } else if (name === 'nexus_plan') {
        payload = planMigration(Number(args.from), Number(args.to));
      } else if (name === 'nexus_deps') {
        payload = analyseLockfile(asDir(args.projectDir, allowedRoot), Number(args.target ?? 24));
      } else if (name === 'nexus_certs') {
        payload = inventoryCerts(asDir(args.projectDir, allowedRoot));
      } else if (name === 'nexus_test_gen') {
        const dir = asDir(args.projectDir, allowedRoot);
        if (typeof args.outDir !== 'string' || args.outDir.trim() === '') {
          throw new McpInvalidParamsError('outDir must be a non-empty string');
        }
        const outAbs = path.resolve(args.outDir);
        if (existsSync(outAbs) && lstatSync(outAbs).isSymbolicLink()) {
          throw new McpInvalidParamsError('outDir must not be a symbolic link');
        }
        const res = runTestGen({ dir, out: outAbs });
        if (res.exitCode !== 0) throw new Error(res.stderr?.join('; ') || 'test-gen failed');
        payload = res.stdout;
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: redactSecrets(JSON.stringify(payload, null, 2)) }],
        },
      };
    } catch (e) {
      const code = e instanceof McpInvalidParamsError ? -32602 : -32000;
      return {
        jsonrpc: '2.0',
        id,
        error: { code, message: redactSecrets(e instanceof Error ? e.message : String(e)) },
      };
    }
  }

  if (req.id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } };
}

/**
 * Start the stdio JSON-RPC 2.0 MCP server (`nexus mcp`).
 */
export async function startMcpServer(opts?: McpServerOptions): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const res = await handleMcpRequest(req, opts);
      if (res) process.stdout.write(JSON.stringify(res) + '\n');
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    }
  }
}
