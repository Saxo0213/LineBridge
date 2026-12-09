// F4〈系統元件〉dispatcher：處理 JSON-RPC 方法，依序組合速率限制、權限判斷（T3.2 接上）與工具。本身不做判斷。
// 傳輸（http-server.ts）只把解析後的 body 交給 `handleExternalJsonRpc`，不知道有哪些工具；工具清單由 src/main/index.ts 傳入。
//
// 照搬的部分：
// - `McpErrorCode`、`McpDomainError`：D:\LINEJS\packages\database\src\mcp-token-repository.ts（放在 contracts.ts，工具與 dispatcher 共用）。
// - `mapErrorToJsonRpc`：D:\LINEJS\apps\desktop\src\main\services\mcp-service.ts 的 `McpService.mapErrorToJsonRpc`。
//   對照表（代碼 → HTTP 狀態、JSON-RPC code）不變。刪除 `identity`（LINEJS 診斷用的 correlation id）；
//   `options.onDiagnostic` 的 LINEJS 診斷物件改成 LineBridge 的錯誤代碼 `mcp_internal_error`（log 只記代碼）。
// - 信封檢查、各方法的回應形狀、每個方法先過速率限制、tools/call 的結果形狀：
//   照 mcp-service.ts `handleExternalJsonRpc` 的外部路徑。LINEJS 的帳號範圍、token 稽核、工具 scope 不搬（LineBridge 沒有 token）。
// LineBridge 新寫：錯誤回應的 message 一律是代碼（ARCHITECTURE〈錯誤代碼〉），不回自由文字，也不帶回 client 傳入的內容。
// T8.1（F7〈範圍〉）：McpDomainError 的回應在 error.data.description 加上錯誤碼的說明文字（依介面語言）；message 與 data.code 不變。
import type { RateLimiter } from '../system/index.js';
import { McpDomainError, type McpCaller, type McpErrorCode, type McpRequestInfo, type McpTool, type McpToolDefinition } from './contracts.js';

/**
 * dispatcher 的錯誤代碼（JSON-RPC error 的 message）：
 * - `mcp_invalid_request`：body 不是 JSON 物件（400，-32600）。
 * - `mcp_invalid_envelope`：`jsonrpc` 不是 "2.0" 或沒有 `method`（400，-32600）。
 * - `mcp_method_not_found`：不支援的方法（404，-32601）。
 * - `mcp_unknown_tool`：tools/call 的工具不在清單中（400，-32602）。
 * - `mcp_internal_error`：工具或元件拋出非 McpDomainError 的錯誤（500；回應沿用 LINEJS 的固定文字，只用 onDiagnostic 回報代碼）。
 * 下層元件的代碼原樣放在 message：速率限制 `rate_limit_exceeded`（429，-32005）、權限判斷回傳的代碼（403，-32003）。
 */
export const MCP_DISPATCHER_ERROR_CODES = ['mcp_invalid_request', 'mcp_invalid_envelope', 'mcp_method_not_found', 'mcp_unknown_tool',
  'mcp_internal_error'] as const;
export type McpDispatcherErrorCode = typeof MCP_DISPATCHER_ERROR_CODES[number];

export interface McpDispatchResult {
  httpStatus: number;
  /** null 表示只回 HTTP 狀態（notification）。 */
  body: Record<string, unknown> | null;
}

/** 工具清單：由 src/main/index.ts 建立後傳入 dispatcher。 */
export interface McpToolRegistry {
  list(): McpToolDefinition[];
  get(name: string): McpTool | null;
}

export function createToolRegistry(tools: readonly McpTool[]): McpToolRegistry {
  const byName = new Map(tools.map((tool) => [tool.definition.name, tool] as const));
  return {
    list: () => tools.map((tool) => tool.definition),
    get: (name) => byName.get(name) ?? null,
  };
}

/** 權限判斷的結果；拒絕時 `code` 是權限元件自己的錯誤代碼。 */
export type McpToolCallDecision = { allowed: true } | { allowed: false; code: string };

/** 呼叫工具前的權限判斷（T3.2 由 F5 權限元件實作；沒有傳入時一律允許）。 */
export interface McpToolCallGuard {
  check(call: { toolName: string; arguments: Record<string, unknown> }, signal: AbortSignal): Promise<McpToolCallDecision>;
}

/**
 * confirm 等級的核准（T5.4／T5.5；由 F5 核准元件在 src/main/index.ts 組出）。權限判斷回 `approvalRequiredCode` 時，dispatcher 交給它等待：
 * 核准就呼叫工具，否則回 PERMISSION_DENIED 與它的代碼（approval_rejected、approval_expired、approval_cancelled…）。
 */
export interface McpApprovalGate {
  approvalRequiredCode: string;
  request(call: { toolName: string; arguments: Record<string, unknown> }, signal: AbortSignal):
    Promise<{ approved: true } | { approved: false; code: string; cause?: string }>;
}

export interface McpDispatcherConfig {
  /** initialize 回傳的 MCP protocol 版本。 */
  protocolVersion: string;
  serverInfo: { name: string; version: string };
}

export interface McpDispatcherDeps {
  config: McpDispatcherConfig;
  tools: McpToolRegistry;
  rateLimiter: RateLimiter;
  guard?: McpToolCallGuard;
  /** 沒有傳入時，需要核准的呼叫一律拒絕（PERMISSION_DENIED + 權限判斷的代碼）。 */
  approval?: McpApprovalGate;
  /** 只收到代碼，不含 request 內容。 */
  onDiagnostic?: (code: McpDispatcherErrorCode) => void;
  /** T8.1：錯誤碼的說明文字（依介面語言，由 src/main/index.ts 傳入）；沒有傳入時不加 description。 */
  describeError?: McpErrorDescriber;
  /** F9：Authorization 標頭 → 呼叫的 agent（工具 context.caller）；沒有傳入時一律是 none。 */
  identify?: (authorization: string | undefined) => McpCaller;
}

export function mapErrorToJsonRpc(
  id: string | number | null,
  error: unknown,
  onDiagnostic?: (code: McpDispatcherErrorCode) => void,
  describe?: McpErrorDescriber,
): { httpStatus: number; body: Record<string, unknown> } {
  const mapped = error instanceof McpDomainError ? mapDomainError(id, error) : null;
  if (mapped && error instanceof McpDomainError) return describe ? withDescription(mapped, error.code, describe) : mapped;
  try { onDiagnostic?.('mcp_internal_error'); }
  catch { /* Diagnostics cannot affect the response or disclose the exception. */ }
  return {
    httpStatus: 500,
    body: {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: 'Internal MCP server error.',
      },
    },
  };
}

/** F7〈範圍〉：錯誤碼的說明文字（依介面語言），放在 error.data.description；沒有說明或拋出時不加（T8.1，LineBridge 新增）。 */
export type McpErrorDescriber = (code: McpErrorCode) => string | null;

function withDescription(result: { httpStatus: number; body: Record<string, unknown> }, code: McpErrorCode,
  describe: McpErrorDescriber): { httpStatus: number; body: Record<string, unknown> } {
  let description: string | null;
  try { description = describe(code); } catch { description = null; }
  if (!description) return result;
  const error = result.body['error'] as { data?: Record<string, unknown> } & Record<string, unknown>;
  return { ...result, body: { ...result.body, error: { ...error, data: { ...error.data, description } } } };
}

/** 照搬 LINEJS 的對照表（代碼 → HTTP 狀態、JSON-RPC code）；對照表以外的代碼回 null，和 LINEJS 一樣落到 500。 */
function mapDomainError(id: string | number | null, error: McpDomainError): { httpStatus: number; body: Record<string, unknown> } | null {
  {
    if (error.code === 'AUTH_INVALID' || error.code === 'REVOKED' || error.code === 'EXPIRED') {
      return {
        httpStatus: 401,
        body: {
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: error.message, data: { code: error.code } },
        },
      };
    }
    if (error.code === 'SCOPE_DENIED' || error.code === 'PERMISSION_DENIED' || error.code === 'APPROVAL_REQUIRED') {
      return {
        httpStatus: 403,
        body: {
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: error.message, data: { code: error.code } },
        },
      };
    }
    if (error.code === 'CONTROL_CHANGED') {
      return {
        httpStatus: 409,
        body: {
          jsonrpc: '2.0',
          id,
          error: { code: -32009, message: 'Account control changed during the request; the client may retry.', data: { code: error.code } },
        },
      };
    }
    if (error.code === 'RATE_LIMITED') {
      return {
        httpStatus: 429,
        body: {
          jsonrpc: '2.0',
          id,
          error: { code: -32005, message: error.message, data: { code: error.code } },
        },
      };
    }
    if (error.code === 'INVALID_INPUT' || error.code === 'MCP_INVALID_ACCOUNT_SCOPE') {
      return {
        httpStatus: 400,
        body: {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: error.message, data: { code: error.code } },
        },
      };
    }
  }
  return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export class McpDispatcher {
  constructor(private readonly deps: McpDispatcherDeps) {}

  /** 傳輸呼叫的入口（http-server.ts 的 McpJsonRpcHandler）。 */
  async handleExternalJsonRpc(rawPayload: unknown, parentSignal?: AbortSignal, request: McpRequestInfo = {}): Promise<McpDispatchResult> {
    if (!isPlainObject(rawPayload)) {
      return { httpStatus: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'mcp_invalid_request' } } };
    }
    const rpc = rawPayload as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    const id = typeof rpc.id === 'string' || typeof rpc.id === 'number' || rpc.id === null ? rpc.id : null;
    if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return { httpStatus: 400, body: { jsonrpc: '2.0', id, error: { code: -32600, message: 'mcp_invalid_envelope' } } };
    }
    const signal = parentSignal ?? new AbortController().signal;

    try {
      switch (rpc.method) {
        case 'initialize':
          this.admit();
          return { httpStatus: 200, body: { jsonrpc: '2.0', id, result: {
            protocolVersion: this.deps.config.protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { ...this.deps.config.serverInfo },
          } } };
        case 'notifications/initialized':
          this.admit();
          return { httpStatus: 202, body: null };
        case 'ping':
          this.admit();
          return { httpStatus: 200, body: { jsonrpc: '2.0', id, result: {} } };
        case 'tools/list':
          this.admit();
          return { httpStatus: 200, body: { jsonrpc: '2.0', id, result: { tools: this.deps.tools.list() } } };
        case 'tools/call':
          return await this.callTool(id, rpc.params, signal, this.deps.identify?.(request.authorization) ?? { status: 'none' });
        default:
          return { httpStatus: 404, body: { jsonrpc: '2.0', id, error: { code: -32601, message: 'mcp_method_not_found' } } };
      }
    } catch (error) {
      return mapErrorToJsonRpc(id, error, this.deps.onDiagnostic, this.deps.describeError);
    }
  }

  /** 速率限制（F4〈送出規則〉全域每分鐘次數）：每個方法都先過這一關（LINEJS executeLocalClientRead 的 rateLimiter）。 */
  private admit(): void {
    if (!this.deps.rateLimiter.tryAcquire()) throw new McpDomainError('RATE_LIMITED', 'rate_limit_exceeded');
  }

  /** tools/call：速率限制 → 找工具 → 參數檢查（precheck）→ 權限判斷 →（需要時）核准 → 工具。 */
  private async callTool(id: string | number | null, rawParams: unknown, signal: AbortSignal, caller: McpCaller): Promise<McpDispatchResult> {
    const params = isPlainObject(rawParams) ? (rawParams as { name?: unknown; arguments?: unknown }) : {};
    this.admit();
    const tool = typeof params.name === 'string' ? this.deps.tools.get(params.name) : null;
    if (!tool) {
      return { httpStatus: 400, body: { jsonrpc: '2.0', id, error: { code: -32602, message: 'mcp_unknown_tool' } } };
    }
    const args = isPlainObject(params.arguments) ? params.arguments : {};
    // 參數不對時不建立待核准項目，也不讓使用者核准一個不會送出的請求（例如超過 10 項）。
    tool.precheck?.(args);
    let approvedCall = false;
    if (this.deps.guard) {
      const call = { toolName: tool.definition.name, arguments: args };
      const decision = await this.deps.guard.check(call, signal);
      if (!decision.allowed) {
        const approval = this.deps.approval;
        if (!approval || decision.code !== approval.approvalRequiredCode) {
          // 拒絕也要留紀錄（送出工具每一項寫 denied）；核准的結果由核准閘門自己記。
          try { tool.onDenied?.(args, decision.code); } catch { /* 紀錄失敗不改變拒絕的回應。 */ }
          throw new McpDomainError('PERMISSION_DENIED', decision.code);
        }
        const approved = await approval.request(call, signal);
        // 有下層代碼時寫成「代碼:下層代碼」（同 send_log.error）。
        if (!approved.approved) throw new McpDomainError('PERMISSION_DENIED', approved.cause ? `${approved.code}:${approved.cause}` : approved.code);
        approvedCall = true;
      }
    }
    const output = await tool.call(args, signal, { approved: approvedCall, caller });
    const isError = !!output && typeof output === 'object' && 'error' in output;
    return { httpStatus: 200, body: { jsonrpc: '2.0', id, result: {
      content: [{ type: 'text', text: JSON.stringify(output) }],
      structuredContent: output,
      isError,
    } } };
  }
}
