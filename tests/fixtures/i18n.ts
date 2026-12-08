// T8.1 i18n 測試的預期資料。
import type { McpErrorCode } from '../../src/main/mcp/contracts.ts';

/** 每個 MCP 錯誤代碼都要有 mcpError.<代碼> 的說明文字（用 Record 讓編譯器檢查沒有漏掉代碼）。 */
const MCP_ERROR_CODE_SET: Record<McpErrorCode, true> = {
  MCP_INVALID_ACCOUNT_SCOPE: true,
  AUTH_INVALID: true,
  REVOKED: true,
  EXPIRED: true,
  SCOPE_DENIED: true,
  PERMISSION_DENIED: true,
  RATE_LIMITED: true,
  CONTROL_CHANGED: true,
  APPROVAL_REQUIRED: true,
  INVALID_INPUT: true,
};
export const EXPECTED_MCP_ERROR_KEYS: readonly string[] = Object.keys(MCP_ERROR_CODE_SET).map((code) => `mcpError.${code}`);

/** 語言選單的顯示名稱（各語言用自己的文字）。 */
export const EXPECTED_LOCALE_NAMES = { 'zh-TW': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' } as const;
