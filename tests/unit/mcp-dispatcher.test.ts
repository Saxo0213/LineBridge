// T3.1 dispatcher：給定 JSON-RPC request（假資料），斷言回傳的 HTTP 狀態與 JSON-RPC body。
import { describe, expect, it } from 'vitest';
import { createToolRegistry, McpDispatcher, mapErrorToJsonRpc, type McpDispatcherErrorCode, type McpTool,
  type McpToolCallGuard } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_DESCRIPTIONS_BY_CODE, FAKE_DOMAIN_ERROR_TOOL, FAKE_ECHO_TOOL, FAKE_ERROR_DESCRIPTION, FAKE_MCP_CONFIG, FAKE_REFUSING_TOOL,
  FAKE_SILENT_DESCRIBERS, FAKE_THROWING_TOOL, RPC_BAD_ENVELOPE, RPC_INITIALIZE, RPC_INITIALIZED, RPC_PING, RPC_TOOLS_LIST,
  RPC_UNKNOWN_METHOD, expectedDescribedInvalidInput, expectedInternalError, expectedUndescribedInvalidInput, fakeInvalidInputError,
  rpcToolsCall } from '../fixtures/mcp.ts';
import {
  EXPECTED_BAD_ENVELOPE_RESPONSE, EXPECTED_CONTROL_CHANGED_RESPONSE, EXPECTED_ECHO_RESPONSE, EXPECTED_EMPTY_ECHO,
  EXPECTED_EMPTY_TOOLS_LIST_RESPONSE, EXPECTED_GUARD_DENIED_RESPONSE, EXPECTED_GUARDED_ECHO_RESPONSE, EXPECTED_INITIALIZE_RESPONSE,
  EXPECTED_INITIALIZED_RESPONSE, EXPECTED_INVALID_REQUEST_RESPONSE, EXPECTED_METHOD_NOT_FOUND_RESPONSE, EXPECTED_NO_METHOD_RESPONSE,
  EXPECTED_PING_RESPONSE, EXPECTED_RATE_LIMIT_STATUSES, EXPECTED_RATE_LIMITED_PING_RESPONSE, EXPECTED_REFUSING_RESULT,
  EXPECTED_THROWING_DIAGNOSTICS, EXPECTED_THROWING_RESPONSE, EXPECTED_TWO_TOOLS_LIST_RESPONSE, EXPECTED_UNKNOWN_TOOL_RESPONSE,
  FAKE_DEFAULT_RATE_LIMIT, FAKE_DENYING_GUARD, FAKE_DESCRIBED_REQUEST_ID, FAKE_DOMAIN_ERROR_CASES, FAKE_ECHO_ARGS, FAKE_EMPTY_ARGS,
  FAKE_EXACT_CALL_GUARD, FAKE_GUARDED_ARGS, FAKE_INTERNAL_REQUEST_ID, FAKE_LISTED_TOOLS, FAKE_MAPPED_REQUEST_ID, FAKE_NON_OBJECT_ARGS,
  FAKE_NON_OBJECT_BODIES, FAKE_NULL_REQUEST_ID, FAKE_RATE_LIMIT_ONE, FAKE_RATE_LIMIT_SEQUENCE, FAKE_RATE_LIMIT_THREE,
  FAKE_UNKNOWN_TOOL_NAMES, RPC_NO_METHOD, TOOL_NAMES, expectedDomainErrorResponse, fakeControlChangedError, fakeDomainError,
  fakeSecretError, FAKE_NO_TOOLS,
} from '../fixtures/mcp-dispatcher-data.ts';
import { fakeCodedError } from '../fixtures/errors.ts';

function dispatcher(options: { tools?: McpTool[]; rateLimit?: { limit: number; windowMs: number }; guard?: McpToolCallGuard;
  diagnostics?: McpDispatcherErrorCode[] } = {}): McpDispatcher {
  const diagnostics = options.diagnostics;
  return new McpDispatcher({
    config: FAKE_MCP_CONFIG,
    tools: createToolRegistry(options.tools ?? FAKE_NO_TOOLS),
    rateLimiter: new SlidingWindowRateLimiter(options.rateLimit ?? FAKE_DEFAULT_RATE_LIMIT),
    ...(options.guard ? { guard: options.guard } : {}),
    ...(diagnostics ? { onDiagnostic: (code: McpDispatcherErrorCode) => { diagnostics.push(code); } } : {}),
  });
}

describe('McpDispatcher methods', () => {
  it('answers initialize with the configured protocol version, tools capability, and server info', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_INITIALIZE)).toEqual(EXPECTED_INITIALIZE_RESPONSE);
  });

  it('accepts notifications/initialized with 202 and no body', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_INITIALIZED)).toEqual(EXPECTED_INITIALIZED_RESPONSE);
  });

  it('answers ping with an empty result and the same id', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_PING)).toEqual(EXPECTED_PING_RESPONSE);
  });

  it('lists the tools of the registry it was given', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_TOOLS_LIST)).toEqual(EXPECTED_EMPTY_TOOLS_LIST_RESPONSE);
    expect(await dispatcher({ tools: FAKE_LISTED_TOOLS }).handleExternalJsonRpc(RPC_TOOLS_LIST)).toEqual(EXPECTED_TWO_TOOLS_LIST_RESPONSE);
  });

  it('calls a registered tool and wraps its output as MCP content', async () => {
    expect(await dispatcher({ tools: [FAKE_ECHO_TOOL] }).handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.echo, FAKE_ECHO_ARGS)))
      .toEqual(EXPECTED_ECHO_RESPONSE);
  });

  it('passes an empty object when arguments are missing or not an object', async () => {
    const d = dispatcher({ tools: [FAKE_ECHO_TOOL] });
    for (const args of FAKE_NON_OBJECT_ARGS) {
      const result = await d.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.echo, args));
      expect((result.body?.['result'] as { structuredContent: unknown }).structuredContent).toEqual(EXPECTED_EMPTY_ECHO);
    }
  });

  it('marks a tool output that carries `error` as isError', async () => {
    const result = await dispatcher({ tools: [FAKE_REFUSING_TOOL] }).handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.refusing, FAKE_EMPTY_ARGS));
    expect(result.body?.['result']).toEqual(EXPECTED_REFUSING_RESULT);
  });
});

describe('McpDispatcher errors', () => {
  it('rejects a body that is not a JSON object', async () => {
    for (const payload of FAKE_NON_OBJECT_BODIES) {
      expect(await dispatcher().handleExternalJsonRpc(payload)).toEqual(EXPECTED_INVALID_REQUEST_RESPONSE);
    }
  });

  it('rejects an envelope without jsonrpc 2.0 or a method', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_BAD_ENVELOPE)).toEqual(EXPECTED_BAD_ENVELOPE_RESPONSE);
    expect(await dispatcher().handleExternalJsonRpc(RPC_NO_METHOD)).toEqual(EXPECTED_NO_METHOD_RESPONSE);
  });

  it('answers an unsupported method with 404 and -32601', async () => {
    expect(await dispatcher().handleExternalJsonRpc(RPC_UNKNOWN_METHOD)).toEqual(EXPECTED_METHOD_NOT_FOUND_RESPONSE);
  });

  it('answers an unknown tool with a code and does not echo the requested name', async () => {
    for (const name of FAKE_UNKNOWN_TOOL_NAMES) {
      expect(await dispatcher({ tools: [FAKE_ECHO_TOOL] }).handleExternalJsonRpc(rpcToolsCall(name))).toEqual(EXPECTED_UNKNOWN_TOOL_RESPONSE);
    }
  });

  it('returns the fixed internal error and reports only mcp_internal_error when a tool throws', async () => {
    const diagnostics: McpDispatcherErrorCode[] = [];
    const result = await dispatcher({ tools: [FAKE_THROWING_TOOL], diagnostics })
      .handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.throwing, FAKE_EMPTY_ARGS));
    expect(result).toEqual(EXPECTED_THROWING_RESPONSE);
    expect(diagnostics).toEqual(EXPECTED_THROWING_DIAGNOSTICS);
  });

  it('returns the guard code as a 403 permission denial and does not call the tool', async () => {
    expect(await dispatcher({ tools: [FAKE_THROWING_TOOL], guard: FAKE_DENYING_GUARD })
      .handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.throwing, FAKE_EMPTY_ARGS))).toEqual(EXPECTED_GUARD_DENIED_RESPONSE);
  });

  it('passes the tool name and arguments to the guard and runs the tool when allowed', async () => {
    // 假 guard 只允許工具名稱與參數完全相同的呼叫：回應是工具的輸出，表示 guard 收到的就是這個呼叫。
    const result = await dispatcher({ tools: [FAKE_ECHO_TOOL], guard: FAKE_EXACT_CALL_GUARD })
      .handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.echo, FAKE_GUARDED_ARGS));
    expect(result).toEqual(EXPECTED_GUARDED_ECHO_RESPONSE);
  });
});

describe('McpDispatcher rate limit', () => {
  it('counts every method against the configured limit and returns 429 with rate_limit_exceeded', async () => {
    const d = dispatcher({ rateLimit: FAKE_RATE_LIMIT_THREE, tools: [FAKE_ECHO_TOOL] });
    const statuses = [];
    for (const rpc of FAKE_RATE_LIMIT_SEQUENCE) {
      statuses.push((await d.handleExternalJsonRpc(rpc)).httpStatus);
    }
    expect(statuses).toEqual(EXPECTED_RATE_LIMIT_STATUSES);
    expect(await d.handleExternalJsonRpc(RPC_PING)).toEqual(EXPECTED_RATE_LIMITED_PING_RESPONSE);
  });

  it('does not count an invalid envelope or an unsupported method', async () => {
    const d = dispatcher({ rateLimit: FAKE_RATE_LIMIT_ONE });
    await d.handleExternalJsonRpc(RPC_BAD_ENVELOPE);
    await d.handleExternalJsonRpc(RPC_UNKNOWN_METHOD);
    expect(await d.handleExternalJsonRpc(RPC_PING)).toEqual(EXPECTED_PING_RESPONSE);
  });
});

describe('mapErrorToJsonRpc (LINEJS mapping)', () => {
  it.each(FAKE_DOMAIN_ERROR_CASES)('maps %s to HTTP %i and JSON-RPC %i with the code as data', (code, httpStatus, rpcCode) => {
    expect(mapErrorToJsonRpc(FAKE_MAPPED_REQUEST_ID, fakeDomainError(code))).toEqual(expectedDomainErrorResponse(code, httpStatus, rpcCode));
  });

  it('maps CONTROL_CHANGED to 409 with the fixed LINEJS message', () => {
    expect(mapErrorToJsonRpc(FAKE_NULL_REQUEST_ID, fakeControlChangedError())).toEqual(EXPECTED_CONTROL_CHANGED_RESPONSE);
  });

  it('maps any other error to 500 without the error text', () => {
    expect(mapErrorToJsonRpc(FAKE_INTERNAL_REQUEST_ID, fakeSecretError())).toEqual(expectedInternalError(FAKE_INTERNAL_REQUEST_ID));
  });
});

// T8.1：錯誤回應的 message 仍是代碼；有 describeError 時 data 多一個依介面語言產生的 description。
describe('mapErrorToJsonRpc description (T8.1)', () => {
  it('adds the description for a domain error', () => {
    expect(mapErrorToJsonRpc(FAKE_DESCRIBED_REQUEST_ID, fakeInvalidInputError(), undefined, () => FAKE_ERROR_DESCRIPTION))
      .toEqual(expectedDescribedInvalidInput(FAKE_DESCRIBED_REQUEST_ID));
  });

  it.each(FAKE_SILENT_DESCRIBERS)('keeps the response without a description when the describer %s', (_name, describer) => {
    expect(mapErrorToJsonRpc(FAKE_DESCRIBED_REQUEST_ID, fakeInvalidInputError(), undefined, describer))
      .toEqual(expectedUndescribedInvalidInput(FAKE_DESCRIBED_REQUEST_ID));
  });

  it('does not describe an internal error', () => {
    expect(mapErrorToJsonRpc(FAKE_DESCRIBED_REQUEST_ID, fakeCodedError(), undefined, () => FAKE_ERROR_DESCRIPTION))
      .toEqual(expectedInternalError(FAKE_DESCRIBED_REQUEST_ID));
  });

  it('passes the error code to the describer through the dispatcher', async () => {
    // 說明表只有 INVALID_INPUT：回應帶說明，表示傳給 describer 的是這個代碼。
    const d = new McpDispatcher({
      config: FAKE_MCP_CONFIG,
      tools: createToolRegistry([FAKE_DOMAIN_ERROR_TOOL]),
      rateLimiter: new SlidingWindowRateLimiter(FAKE_DEFAULT_RATE_LIMIT),
      describeError: (code) => FAKE_DESCRIPTIONS_BY_CODE[code] ?? null,
    });
    await d.handleExternalJsonRpc(RPC_INITIALIZE);
    expect(await d.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.domainError, FAKE_EMPTY_ARGS, FAKE_DESCRIBED_REQUEST_ID)))
      .toEqual(expectedDescribedInvalidInput(FAKE_DESCRIBED_REQUEST_ID));
  });
});
