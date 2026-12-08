// T3.1 dispatcher：給定 JSON-RPC request（假資料），斷言回傳的 HTTP 狀態與 JSON-RPC body。
import { describe, expect, it } from 'vitest';
import { createToolRegistry, McpDispatcher, McpDomainError, mapErrorToJsonRpc, type McpDispatcherErrorCode, type McpErrorDescriber, type McpTool,
  type McpToolCallGuard } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_DOMAIN_ERROR_TOOL, FAKE_ECHO_TOOL, FAKE_ERROR_DESCRIPTION, FAKE_MCP_CONFIG, FAKE_REFUSING_TOOL, FAKE_THROWING_TOOL,
  RPC_BAD_ENVELOPE, RPC_INITIALIZE, RPC_INITIALIZED, RPC_PING, RPC_TOOLS_LIST, RPC_UNKNOWN_METHOD, expectedDescribedInvalidInput,
  expectedInternalError, expectedUndescribedInvalidInput, rpcToolsCall } from '../fixtures/mcp.ts';
import { fakeCodedError } from '../fixtures/errors.ts';

function dispatcher(options: { tools?: McpTool[]; limit?: number; guard?: McpToolCallGuard;
  diagnostics?: McpDispatcherErrorCode[] } = {}): McpDispatcher {
  const diagnostics = options.diagnostics;
  return new McpDispatcher({
    config: FAKE_MCP_CONFIG,
    tools: createToolRegistry(options.tools ?? []),
    rateLimiter: new SlidingWindowRateLimiter({ limit: options.limit ?? 60, windowMs: 60_000 }),
    ...(options.guard ? { guard: options.guard } : {}),
    ...(diagnostics ? { onDiagnostic: (code: McpDispatcherErrorCode) => { diagnostics.push(code); } } : {}),
  });
}

describe('McpDispatcher methods', () => {
  it('answers initialize with the configured protocol version, tools capability, and server info', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_INITIALIZE)).toEqual({ httpStatus: 200, body: { jsonrpc: '2.0', id: 1, result: {
      protocolVersion: '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'linebridge-test', version: '0.0.0-test' },
    } } });
  });

  it('accepts notifications/initialized with 202 and no body', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_INITIALIZED)).toEqual({ httpStatus: 202, body: null });
  });

  it('answers ping with an empty result and the same id', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_PING)).toEqual({ httpStatus: 200, body: { jsonrpc: '2.0', id: 'ping-1', result: {} } });
  });

  it('lists the tools of the registry it was given', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_TOOLS_LIST)).toEqual({ httpStatus: 200, body: { jsonrpc: '2.0', id: 2, result: { tools: [] } } });
    expect(await dispatcher({ tools: [FAKE_ECHO_TOOL, FAKE_REFUSING_TOOL] }).handleExternalJsonRpc(RPC_TOOLS_LIST)).toEqual({
      httpStatus: 200, body: { jsonrpc: '2.0', id: 2, result: { tools: [FAKE_ECHO_TOOL.definition, FAKE_REFUSING_TOOL.definition] } } });
  });

  it('calls a registered tool and wraps its output as MCP content', async () => {
    expect(await dispatcher({ tools: [FAKE_ECHO_TOOL] }).handleExternalJsonRpc(rpcToolsCall('fake_echo', { value: 'v1' }))).toEqual({
      httpStatus: 200, body: { jsonrpc: '2.0', id: 5, result: {
        content: [{ type: 'text', text: '{"echo":{"value":"v1"}}' }], structuredContent: { echo: { value: 'v1' } }, isError: false } } });
  });

  it('passes an empty object when arguments are missing or not an object', async () => {
    const d = dispatcher({ tools: [FAKE_ECHO_TOOL] });
    for (const args of [undefined, null, ['a'], 'text']) {
      const result = await d.handleExternalJsonRpc(rpcToolsCall('fake_echo', args));
      expect((result.body?.['result'] as { structuredContent: unknown }).structuredContent).toEqual({ echo: {} });
    }
  });

  it('marks a tool output that carries `error` as isError', async () => {
    const result = await dispatcher({ tools: [FAKE_REFUSING_TOOL] }).handleExternalJsonRpc(rpcToolsCall('fake_refusing', {}));
    expect(result.body?.['result']).toEqual({ content: [{ type: 'text', text: '{"error":"fake_refused"}' }],
      structuredContent: { error: 'fake_refused' }, isError: true });
  });
});

describe('McpDispatcher errors', () => {
  it('rejects a body that is not a JSON object', async () => {
    for (const payload of [null, [], 'ping', 1]) {
      expect(await dispatcher().handleExternalJsonRpc(payload)).toEqual({ httpStatus: 400,
        body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'mcp_invalid_request' } } });
    }
  });

  it('rejects an envelope without jsonrpc 2.0 or a method', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_BAD_ENVELOPE)).toEqual({ httpStatus: 400,
      body: { jsonrpc: '2.0', id: 4, error: { code: -32600, message: 'mcp_invalid_envelope' } } });
    expect(await dispatcher().handleExternalJsonRpc({ jsonrpc: '2.0', id: 7 })).toEqual({ httpStatus: 400,
      body: { jsonrpc: '2.0', id: 7, error: { code: -32600, message: 'mcp_invalid_envelope' } } });
  });

  it('answers an unsupported method with 404 and -32601', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_UNKNOWN_METHOD)).toEqual({ httpStatus: 404,
      body: { jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'mcp_method_not_found' } } });
  });

  it('answers an unknown tool with a code and does not echo the requested name', async () => {
    for (const name of ['no_such_tool', 42, undefined]) {
      expect(await dispatcher({ tools: [FAKE_ECHO_TOOL] }).handleExternalJsonRpc(rpcToolsCall(name))).toEqual({ httpStatus: 400,
        body: { jsonrpc: '2.0', id: 5, error: { code: -32602, message: 'mcp_unknown_tool' } } });
    }
  });

  it('returns the fixed internal error and reports only mcp_internal_error when a tool throws', async () => {
    const diagnostics: McpDispatcherErrorCode[] = [];
    const result = await dispatcher({ tools: [FAKE_THROWING_TOOL], diagnostics }).handleExternalJsonRpc(rpcToolsCall('fake_throwing', {}));
    expect(result).toEqual({ httpStatus: 500, body: { jsonrpc: '2.0', id: 5, error: { code: -32603, message: 'Internal MCP server error.' } } });
    expect(diagnostics).toEqual(['mcp_internal_error']);
  });

  it('returns the guard code as a 403 permission denial and does not call the tool', async () => {
    const denied: McpToolCallGuard = { check: () => Promise.resolve({ allowed: false, code: 'permission_fake_denied' }) };
    expect(await dispatcher({ tools: [FAKE_THROWING_TOOL], guard: denied }).handleExternalJsonRpc(rpcToolsCall('fake_throwing', {})))
      .toEqual({ httpStatus: 403, body: { jsonrpc: '2.0', id: 5,
        error: { code: -32003, message: 'permission_fake_denied', data: { code: 'PERMISSION_DENIED' } } } });
  });

  it('passes the tool name and arguments to the guard and runs the tool when allowed', async () => {
    const seen: unknown[] = [];
    const allow: McpToolCallGuard = { check: (call) => { seen.push(call); return Promise.resolve({ allowed: true }); } };
    const result = await dispatcher({ tools: [FAKE_ECHO_TOOL], guard: allow }).handleExternalJsonRpc(rpcToolsCall('fake_echo', { value: 'v2' }));
    expect(seen).toEqual([{ toolName: 'fake_echo', arguments: { value: 'v2' } }]);
    expect(result.httpStatus).toBe(200);
  });
});

describe('McpDispatcher rate limit', () => {
  it('counts every method against the configured limit and returns 429 with rate_limit_exceeded', async () => {
    const d = dispatcher({ limit: 3, tools: [FAKE_ECHO_TOOL] });
    const statuses = [];
    for (const rpc of [RPC_INITIALIZE, RPC_PING, rpcToolsCall('fake_echo', {}), RPC_TOOLS_LIST, RPC_INITIALIZED]) {
      statuses.push((await d.handleExternalJsonRpc(rpc)).httpStatus);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(await d.handleExternalJsonRpc(RPC_PING)).toEqual({ httpStatus: 429, body: { jsonrpc: '2.0', id: 'ping-1',
      error: { code: -32005, message: 'rate_limit_exceeded', data: { code: 'RATE_LIMITED' } } } });
  });

  it('does not count an invalid envelope or an unsupported method', async () => {
    const d = dispatcher({ limit: 1 });
    await d.handleExternalJsonRpc(RPC_BAD_ENVELOPE);
    await d.handleExternalJsonRpc(RPC_UNKNOWN_METHOD);
    expect((await d.handleExternalJsonRpc(RPC_PING)).httpStatus).toBe(200);
  });
});

describe('mapErrorToJsonRpc (LINEJS mapping)', () => {
  const cases: [McpDomainError['code'], number, number][] = [
    ['AUTH_INVALID', 401, -32001], ['REVOKED', 401, -32001], ['EXPIRED', 401, -32001],
    ['SCOPE_DENIED', 403, -32003], ['PERMISSION_DENIED', 403, -32003], ['APPROVAL_REQUIRED', 403, -32003],
    ['RATE_LIMITED', 429, -32005], ['INVALID_INPUT', 400, -32602], ['MCP_INVALID_ACCOUNT_SCOPE', 400, -32602],
  ];
  it.each(cases)('maps %s to HTTP %i and JSON-RPC %i with the code as data', (code, httpStatus, rpcCode) => {
    expect(mapErrorToJsonRpc(8, new McpDomainError(code, 'fake_code'))).toEqual({ httpStatus,
      body: { jsonrpc: '2.0', id: 8, error: { code: rpcCode, message: 'fake_code', data: { code } } } });
  });

  it('maps CONTROL_CHANGED to 409 with the fixed LINEJS message', () => {
    expect(mapErrorToJsonRpc(null, new McpDomainError('CONTROL_CHANGED', 'x'))).toEqual({ httpStatus: 409, body: { jsonrpc: '2.0', id: null,
      error: { code: -32009, message: 'Account control changed during the request; the client may retry.', data: { code: 'CONTROL_CHANGED' } } } });
  });

  it('maps any other error to 500 without the error text', () => {
    expect(mapErrorToJsonRpc(1, new Error('secret detail'))).toEqual({ httpStatus: 500,
      body: { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal MCP server error.' } } });
  });
});

// T8.1：錯誤回應的 message 仍是代碼；有 describeError 時 data 多一個依介面語言產生的 description。
describe('mapErrorToJsonRpc description (T8.1)', () => {
  const domainError = (): McpDomainError => new McpDomainError('INVALID_INPUT', 'fake_code');

  it('adds the description for a domain error', () => {
    expect(mapErrorToJsonRpc(7, domainError(), undefined, () => FAKE_ERROR_DESCRIPTION))
      .toEqual({ httpStatus: 400, body: expectedDescribedInvalidInput(7) });
  });

  const silentDescribers: [string, McpErrorDescriber][] = [
    ['returns null', () => null],
    ['returns an empty text', () => ''],
    ['throws', () => { throw fakeCodedError(); }],
  ];
  it.each(silentDescribers)('keeps the response without a description when the describer %s', (_name, describer) => {
    expect(mapErrorToJsonRpc(7, domainError(), undefined, describer)).toEqual({ httpStatus: 400, body: expectedUndescribedInvalidInput(7) });
  });

  it('does not describe an internal error', () => {
    expect(mapErrorToJsonRpc(7, new Error('secret detail'), undefined, () => FAKE_ERROR_DESCRIPTION))
      .toEqual({ httpStatus: 500, body: expectedInternalError(7) });
  });

  it('passes the error code to the describer through the dispatcher', async () => {
    const asked: string[] = [];
    const d = new McpDispatcher({
      config: FAKE_MCP_CONFIG,
      tools: createToolRegistry([FAKE_DOMAIN_ERROR_TOOL]),
      rateLimiter: new SlidingWindowRateLimiter({ limit: 60, windowMs: 60_000 }),
      describeError: (code) => { asked.push(code); return FAKE_ERROR_DESCRIPTION; },
    });
    await d.handleExternalJsonRpc(RPC_INITIALIZE);
    expect(await d.handleExternalJsonRpc(rpcToolsCall('fake_domain_error', {}, 7)))
      .toEqual({ httpStatus: 400, body: expectedDescribedInvalidInput(7) });
    expect(asked).toEqual(['INVALID_INPUT']);
  });
});
