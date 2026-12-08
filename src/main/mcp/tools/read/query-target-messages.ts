// query_target_messages（F4〈工具〉）。
// 來源：D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\archive.ts（定義）、
//   D:\LINEJS\apps\desktop\src\main\services\mcp\tools\archive-read.ts executeArchiveTool 的 query_target_messages 分支（執行）。
// 刪除：accountId（參數）、token 範圍、ownLineNamesOnly。
// LineBridge：結果只留注入的 isVisible 回 true 的聊天室的訊息（shared.ts queryMessagePage）。
import { ChatTypeSchema } from '../../../../shared/contracts/account.js';
import { McpQueryTargetMessagesInputSchema, type McpReadToolOutputUnion } from '../../../../shared/mcp-schemas.js';
import type { McpTool } from '../../contracts.js';
import { EVENT_ROW_GUIDANCE, parseArguments, pickMessageShape, queryMessagePage, type ReadToolQueryDeps } from './shared.js';

export const QUERY_TARGET_MESSAGES_DEFINITION = {
  name: 'query_target_messages',
  description:
    'Searches the archived LINE messages of one target. The newest message is first. A page has 200 messages at most. When `hasMore` is true, call again with the same filters and `cursor` = `nextCursor`. Repeat until `hasMore` is false. Process the messages page by page. Say that a time window is empty or complete only when the last page has `hasMore=false`.' + EVENT_ROW_GUIDANCE,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      target: { type: 'string', description: 'Conversation title, `chatId`, speaker `displayName` or `senderId`. A number is the `no` in the most recent `list_targets` result.' },
      chatType: { type: 'string', enum: ChatTypeSchema.options },
      chatId: { type: 'string' },
      conversationTitle: { type: 'string' },
      senderId: { type: 'string' },
      senderName: { type: 'string' },
      text: { type: 'string' },
      limit: { type: 'integer', minimum: 1, default: 50, description: 'Page size. A value above 200 becomes 200.' },
      cursor: { type: 'string', maxLength: 512, description: 'Take the `nextCursor` of the previous page of the same query.' },
    },
  },
};

export function createQueryTargetMessagesTool(deps: ReadToolQueryDeps): McpTool {
  return {
    definition: QUERY_TARGET_MESSAGES_DEFINITION,
    call: async (args) => {
      const input = parseArguments(McpQueryTargetMessagesInputSchema, args);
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
        },
        input,
        { tool: 'query_target_messages', ...pickMessageShape(input) },
        'desc',
      );
      const output: McpReadToolOutputUnion = { toolName: 'query_target_messages', ...paged };
      return output;
    },
  };
}
