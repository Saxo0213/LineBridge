// list_targets（F4〈工具〉）。
// 來源：D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\archive.ts（定義）、
//   D:\LINEJS\apps\desktop\src\main\services\mcp\tools\archive-read.ts executeArchiveTool 的 list_targets 分支（執行）。
// 刪除：accountId（參數與說明）、role: 'primary_admin'（findSharedAdminChat；LineBridge 沒有 Primary Admin 綁定）、token 範圍。
// LineBridge：結果只留注入的 isVisible 回 true 的聊天室（系統用來拿掉 F5 的 hidden），過濾後補足 limit 列。
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { McpListTargetsInputSchema, type McpReadToolOutputUnion } from '../../../../shared/mcp-schemas.js';
import type { McpTool } from '../../contracts.js';
import { collectVisible, numberMcpTargets, parseArguments, type ReadToolQueryDeps } from './shared.js';

export const LIST_TARGETS_DEFINITION = {
  name: 'list_targets',
  description:
    'Lists the authorized LINE conversations and participants, one row for each `chatType` and `chatId`. Number the list with `no`. Show the list for the user to choose a chat. When the user replies with a number, take `chatType` and `chatId` of that `no` from the most recent `list_targets` result and pass them to the query tool.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      chatType: { type: 'string', enum: ChatTypeSchema.options },
      query: { type: 'string', description: 'Keeps only the rows whose conversation title, `chatId`, member name, nickname or member ID contains `query` (case-insensitive).' },
      limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    },
  },
};

export function createListTargetsTool(deps: ReadToolQueryDeps): McpTool {
  return {
    definition: LIST_TARGETS_DEFINITION,
    call: async (args) => {
      const input = parseArguments(McpListTargetsInputSchema, args);
      // LINEJS listConversationTargets 的 limit 夾限。
      const limit = Math.max(1, Math.min(200, Math.trunc(input.limit ?? 50)));
      const listedTargets = collectVisible((offset, count) => deps.queries.listConversationTargets({
        ...(input.chatType ? { chatType: input.chatType } : {}),
        ...(input.query ? { query: input.query } : {}),
        limit: count,
        offset,
      }), limit, limit, deps.isVisible);
      const output: McpReadToolOutputUnion = { toolName: 'list_targets', targets: numberMcpTargets(listedTargets) };
      return output;
    },
  };
}
