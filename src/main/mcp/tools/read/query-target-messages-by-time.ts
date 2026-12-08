// query_target_messages_by_time（F4〈工具〉：時間以 +08:00 解讀）。
// 來源：D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\archive.ts（定義）、
//   D:\LINEJS\apps\desktop\src\main\services\mcp\tools\archive-read.ts executeArchiveTool 最後的 by-time 分支（執行）。
// 刪除：accountId（參數與說明）、token 範圍、ownLineNamesOnly。
// LineBridge：結果只留注入的 isVisible 回 true 的聊天室的訊息（shared.ts queryMessagePage）。
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { McpQueryTargetMessagesByTimeInputSchema, normalizeMcpTimeBound, type McpReadToolOutputUnion } from '../../../../shared/mcp-schemas.js';
import type { McpTool } from '../../contracts.js';
import { EVENT_ROW_GUIDANCE, MESSAGE_FILTER_JSON_PROPERTIES, messageFilterArgs, parseArguments, pickMessageFilterShape, pickMessageShape,
  queryMessagePage, type ReadToolQueryDeps } from './shared.js';

export const QUERY_TARGET_MESSAGES_BY_TIME_DEFINITION = {
  name: 'query_target_messages_by_time',
  description:
    'Searches the archived LINE messages in the time window [`from`, `to`]. Format of `from` and `to`: ISO-8601 datetime with offset, or `YYYY-MM-DD`. A `YYYY-MM-DD` value is a full day in Taiwan time (Asia/Taipei, UTC+08:00): `from` starts at 00:00:00.000 and `to` ends at 23:59:59.999. With a time condition, use the smallest time range. To read all chats: omit every target field and give `from`. One call returns the messages of all readable chats. Each message has `chatType`, `chatId` and `conversationTitle`. To read one chat: give a target field. A number is the `no` in the most recent `list_targets` result. `from` is required when no target field is given. Call `list_active_chats` first to see which chats have new messages and how many. Then read only the chats that you need with `chatId`. Filters: `excludeChatIds` skips chats. `kinds` keeps and `excludeKinds` drops message kinds: give `kinds` or `excludeKinds`, not both. `direction` keeps only inbound or only outbound messages. The four filters apply to every page. Send the same values with `cursor`. The oldest message is first. A page has 200 messages at most. When `hasMore` is true, call again with the same filters and `cursor` = `nextCursor`. Repeat until `hasMore` is false. Process the messages page by page. Say that a time window is empty or complete only when the last page has `hasMore=false`.' + EVENT_ROW_GUIDANCE,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      target: { type: 'string', description: 'Conversation title, `chatId`, speaker `displayName` or `senderId`. Omit to read all chats.' },
      chatType: { type: 'string', enum: ChatTypeSchema.options },
      chatId: { type: 'string' },
      conversationTitle: { type: 'string' },
      senderId: { type: 'string' },
      senderName: { type: 'string' },
      text: { type: 'string' },
      from: { type: 'string', description: 'Start of the window. ISO-8601 with offset, or `YYYY-MM-DD` (starts at 00:00:00.000 Taiwan time, Asia/Taipei).' },
      to: { type: 'string', description: 'End of the window. ISO-8601 with offset, or `YYYY-MM-DD` (ends at 23:59:59.999 Taiwan time, Asia/Taipei).' },
      ...MESSAGE_FILTER_JSON_PROPERTIES,
      limit: { type: 'integer', minimum: 1, default: 50, description: 'Page size. A value above 200 becomes 200.' },
      cursor: { type: 'string', maxLength: 512, description: 'Take the `nextCursor` of the previous page of the same query.' },
    },
  },
};

export function createQueryTargetMessagesByTimeTool(deps: ReadToolQueryDeps): McpTool {
  return {
    definition: QUERY_TARGET_MESSAGES_BY_TIME_DEFINITION,
    call: async (args) => {
      const input = parseArguments(McpQueryTargetMessagesByTimeInputSchema, args);
      const normalizedFrom = input.from ? normalizeMcpTimeBound(input.from, 'from') : null;
      const normalizedTo = input.to ? normalizeMcpTimeBound(input.to, 'to') : null;
      const paged = queryMessagePage(
        deps,
        {
          ...(input.target ? { target: input.target } : {}),
          ...(input.chatType ? { chatType: input.chatType } : {}),
          ...(input.chatId ? { chatId: input.chatId } : {}),
          ...(input.conversationTitle ? { conversationTitle: input.conversationTitle } : {}),
          ...(input.senderId ? { senderId: input.senderId } : {}),
          ...(input.senderName ? { senderName: input.senderName } : {}),
          ...(input.text ? { text: input.text } : {}),
          ...(normalizedFrom ? { from: normalizedFrom } : {}),
          ...(normalizedTo ? { to: normalizedTo } : {}),
          ...messageFilterArgs(input),
        },
        input,
        { tool: 'query_target_messages_by_time', ...pickMessageShape(input), from: normalizedFrom, to: normalizedTo, ...pickMessageFilterShape(input) },
        'asc',
      );
      const output: McpReadToolOutputUnion = {
        toolName: 'query_target_messages_by_time',
        ...paged,
        from: normalizedFrom,
        to: normalizedTo,
      };
      return output;
    },
  };
}
