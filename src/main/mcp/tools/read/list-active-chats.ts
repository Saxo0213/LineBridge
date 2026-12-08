// list_active_chats（F4〈工具〉）。
// 來源：D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\archive.ts（定義）、
//   D:\LINEJS\apps\desktop\src\main\services\mcp\tools\archive-read.ts executeArchiveTool 的 list_active_chats 分支（執行）、
//   D:\LINEJS\packages\database\src\message-repository.ts listActiveChats 的 limit + 1 → truncated。
// 刪除：accountId（參數與說明）、token 範圍、ownLineNamesOnly。
// LineBridge：結果只留注入的 isVisible 回 true 的聊天室（系統用來拿掉 F5 的 hidden），過濾後補足 limit + 1 列再判斷 truncated。
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { MCP_ACTIVE_CHATS_DEFAULT_LIMIT, McpListActiveChatsInputSchema, normalizeMcpTimeBound,
  type McpReadToolOutputUnion } from '../../../../shared/mcp-schemas.js';
import type { McpTool } from '../../contracts.js';
import { collectVisible, invalidInput, MESSAGE_FILTER_JSON_PROPERTIES, messageFilterArgs, parseArguments,
  type ReadToolQueryDeps } from './shared.js';

export const LIST_ACTIVE_CHATS_DEFINITION = {
  name: 'list_active_chats',
  description:
    'Lists the chats that have messages in the time window [`from`, `to`]. Each chat has the message count, the number of different senders and the time of the newest message. Call this tool first to see which chats have new messages and how many. Then read only the chats that you need with `query_target_messages_by_time` (give `chatId`). `to` is optional. Format of `from` and `to`: ISO-8601 datetime with offset, or `YYYY-MM-DD` (a full day in Taiwan time, Asia/Taipei, UTC+08:00). The counts are the messages that `query_target_messages_by_time` returns for the same window and filters. `excludeChatIds`, `direction`, `kinds` and `excludeKinds` work as in that tool. Give `kinds` or `excludeKinds`, not both. The newest chat is first. `limit` defaults to 200. A value above 500 becomes 500. When `truncated` is true, more chats exist: use a smaller window or add a filter.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      from: { type: 'string', description: 'Start of the window. ISO-8601 with offset, or `YYYY-MM-DD` (starts at 00:00:00.000 Taiwan time, Asia/Taipei).' },
      to: { type: 'string', description: 'End of the window. ISO-8601 with offset, or `YYYY-MM-DD` (ends at 23:59:59.999 Taiwan time, Asia/Taipei).' },
      chatType: { type: 'string', enum: ChatTypeSchema.options },
      ...MESSAGE_FILTER_JSON_PROPERTIES,
      limit: { type: 'integer', minimum: 1, default: MCP_ACTIVE_CHATS_DEFAULT_LIMIT, description: 'Maximum chats returned. A value above 500 becomes 500.' },
    },
    required: ['from'],
  },
};

export function createListActiveChatsTool(deps: ReadToolQueryDeps): McpTool {
  return {
    definition: LIST_ACTIVE_CHATS_DEFINITION,
    call: async (args) => {
      const input = parseArguments(McpListActiveChatsInputSchema, args);
      const from = normalizeMcpTimeBound(input.from, 'from');
      const to = input.to ? normalizeMcpTimeBound(input.to, 'to') : null;
      if (!from) throw invalidInput('read_invalid_time');
      // LINEJS listActiveChats 的 limit 夾限；多取一列判斷 truncated。
      const limit = Math.max(1, Math.min(500, Math.trunc(input.limit ?? MCP_ACTIVE_CHATS_DEFAULT_LIMIT)));
      const rows = collectVisible((offset, count) => deps.queries.listActiveChats({
        ...(input.chatType ? { chatType: input.chatType } : {}),
        ...messageFilterArgs(input),
        from,
        ...(to ? { to } : {}),
        limit: count,
        offset,
      }), limit + 1, limit + 1, deps.isVisible);
      const output: McpReadToolOutputUnion = { toolName: 'list_active_chats', from, to, chats: rows.slice(0, limit), truncated: rows.length > limit };
      return output;
    },
  };
}
