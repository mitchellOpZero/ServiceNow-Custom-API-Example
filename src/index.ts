#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';

type JsonObject = Record<string, unknown>;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

const SN_API_URL = requireEnv('SN_API_URL').replace(/\/$/, '');
const SN_ENABLE_SCRIPT = !['false', '0', 'off', 'no'].includes(
  (process.env.SN_ENABLE_SCRIPT || '').toLowerCase(),
);
const SN_MAX_LIMIT = Number.parseInt(process.env.SN_MAX_LIMIT || '500', 10) || 500;

function authHeader(): string {
  if (process.env.SN_BEARER_TOKEN) {
    return `Bearer ${process.env.SN_BEARER_TOKEN}`;
  }

  const user = requireEnv('SN_USER');
  const pass = requireEnv('SN_PASS');
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

function limit(value: unknown): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value || SN_MAX_LIMIT), 10);
  if (!Number.isFinite(n)) return SN_MAX_LIMIT;
  return Math.max(1, Math.min(Math.floor(n), SN_MAX_LIMIT));
}

function objectArgs(args: unknown): JsonObject {
  return args && typeof args === 'object' ? (args as JsonObject) : {};
}

function stringArg(args: JsonObject, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || !value) {
    throw new Error(`Missing required argument: ${key}`);
  }
  return value;
}

function stringArrayArg(args: JsonObject, key: string): string[] | undefined {
  const value = args[key];
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

async function callServiceNow(payload: JsonObject): Promise<unknown> {
  const response = await fetch(SN_API_URL, {
    method: 'POST',
    headers: {
      Authorization: authHeader(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : {};

  if (!response.ok || body?.success === false || body?.result?.success === false) {
    const error = body?.error || body?.result?.error || text || `ServiceNow API error: ${response.status}`;
    throw new Error(error);
  }

  return body?.result ?? body;
}

function tools(): Tool[] {
  const base: Tool[] = [
    {
      name: 'sn_query',
      description: 'Query records through your custom ServiceNow API.',
      inputSchema: {
        type: 'object',
        properties: {
          table: { type: 'string' },
          query: { type: 'string', description: 'Encoded query, e.g. active=true^priority=1' },
          limit: { type: 'number' },
          fields: { type: 'array', items: { type: 'string' } },
        },
        required: ['table'],
      },
    },
    {
      name: 'sn_get',
      description: 'Get one record by sys_id through your custom ServiceNow API.',
      inputSchema: {
        type: 'object',
        properties: {
          table: { type: 'string' },
          sys_id: { type: 'string' },
          fields: { type: 'array', items: { type: 'string' } },
        },
        required: ['table', 'sys_id'],
      },
    },
    {
      name: 'sn_schema',
      description: 'Read a table schema through your custom ServiceNow API.',
      inputSchema: {
        type: 'object',
        properties: {
          table: { type: 'string' },
        },
        required: ['table'],
      },
    },
  ];

  if (SN_ENABLE_SCRIPT) {
    base.push({
      name: 'sn_script',
      description: 'Execute server-side JavaScript through your custom ServiceNow API. Dangerous: this can use GlideRecord.',
      inputSchema: {
        type: 'object',
        properties: {
          script: { type: 'string' },
        },
        required: ['script'],
      },
    });
  }

  return base;
}

function jsonText(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  };
}

const server = new Server(
  { name: 'servicenow-custom-api-example', version: '0.1.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools() }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = objectArgs(request.params.arguments);

  try {
    if (name === 'sn_query') {
      return jsonText(await callServiceNow({
        action: 'query',
        table: stringArg(args, 'table'),
        query: typeof args.query === 'string' ? args.query : '',
        limit: limit(args.limit),
        fields: stringArrayArg(args, 'fields'),
      }));
    }

    if (name === 'sn_get') {
      return jsonText(await callServiceNow({
        action: 'get',
        table: stringArg(args, 'table'),
        sys_id: stringArg(args, 'sys_id'),
        fields: stringArrayArg(args, 'fields'),
      }));
    }

    if (name === 'sn_schema') {
      return jsonText(await callServiceNow({
        action: 'schema',
        table: stringArg(args, 'table'),
      }));
    }

    if (name === 'sn_script') {
      if (!SN_ENABLE_SCRIPT) {
        return { ...jsonText({ blocked: true, error: 'sn_script is disabled' }), isError: true };
      }
      return jsonText(await callServiceNow({
        action: 'script',
        script: stringArg(args, 'script'),
      }));
    }

    return { ...jsonText({ error: `Unknown tool: ${name}` }), isError: true };
  } catch (error) {
    return {
      ...jsonText({ error: error instanceof Error ? error.message : String(error) }),
      isError: true,
    };
  }
});

async function main() {
  console.error('ServiceNow custom API MCP server running on stdio');
  console.error(`API URL: ${SN_API_URL}`);
  console.error(`Script tool: ${SN_ENABLE_SCRIPT ? 'enabled' : 'disabled'}`);
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
