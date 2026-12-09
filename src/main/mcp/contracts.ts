// MCP 工具與 dispatcher 共用的介面（ARCHITECTURE〈模組化介面〉：使用的一方只依賴介面，不 import 對方的實作檔）。
// 工具（mcp/tools/）與 dispatcher（mcp/dispatcher.ts）都從這裡取得工具契約與錯誤契約，彼此不 import。
//
// 照搬的部分：`McpErrorCode`、`McpDomainError`：D:\LINEJS\packages\database\src\mcp-token-repository.ts（原本在 dispatcher.ts，M3 里程碑審查移到這裡）。

export type McpErrorCode =
  | 'MCP_INVALID_ACCOUNT_SCOPE'
  | 'AUTH_INVALID'
  | 'REVOKED'
  | 'EXPIRED'
  | 'SCOPE_DENIED'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMITED'
  | 'CONTROL_CHANGED'
  | 'APPROVAL_REQUIRED'
  | 'INVALID_INPUT';

export class McpDomainError extends Error {
  constructor(
    public readonly code: McpErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'McpDomainError';
  }
}

/** tools/list 回傳的工具定義（MCP tool 的 name、description、inputSchema）。 */
export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** dispatcher 傳給工具的呼叫資訊。 */
export interface McpToolCallContext {
  /** 這次呼叫經過 confirm 等級的核准。 */
  approved: boolean;
  /** F9：呼叫的是哪個登記的 agent（Authorization 標頭）；dispatcher 沒有 identify 時是 none。 */
  caller?: McpCaller;
}

/** 〔補強〕（F9 agent 登記）：傳輸交給 dispatcher 的 request 資訊；Authorization 標頭原樣傳遞，傳輸本身不檢查。 */
export interface McpRequestInfo {
  authorization?: string;
}

export type McpCaller =
  | { status: 'registered'; agentId: string; name: string }
  | { status: 'none' | 'invalid' | 'other_account' };

/** 一個工具：只做自己的事（ARCHITECTURE〈元件獨立原則〉），不做權限檢查。 */
export interface McpTool {
  definition: McpToolDefinition;
  /** 參數檢查（T5.5）：dispatcher 在權限判斷與核准之前呼叫；不合法時拋出 McpDomainError('INVALID_INPUT', 代碼)。 */
  precheck?(args: Record<string, unknown>): void;
  /**
   * 權限判斷拒絕時（不含交給核准的情況），dispatcher 在回傳錯誤前呼叫（T5.5：送出工具用來替每一項寫 send_log 的 denied）。
   * 不可拋出；拋出時 dispatcher 忽略。
   */
  onDenied?(args: Record<string, unknown>, code: string): void;
  /** context.approved：這次呼叫在 dispatcher 經過核准（confirm 等級）。 */
  call(args: Record<string, unknown>, signal: AbortSignal, context?: McpToolCallContext): Promise<unknown>;
}
