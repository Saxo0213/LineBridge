// 純函式：同步新寫入的訊息列 → message_received 事件（F9〈觸發條件〉）。
// 同一聊天室的訊息併成一個事件（依第一次出現的順序）；hidden 聊天室與不認得的 chatType 不觸發。
import { ChatTypeSchema } from '../../shared/contracts/account.js';
import type { AgentEvent } from './index.js';

export interface IncomingMessage {
  messageId: string;
  chatType: string;
  chatId: string;
  title: string;
}

export function messageEventsFrom(rows: readonly IncomingMessage[], isHidden: (chatType: string, chatId: string) => boolean): AgentEvent[] {
  const events: Extract<AgentEvent, { event: 'message_received' }>[] = [];
  const byChat = new Map<string, Extract<AgentEvent, { event: 'message_received' }>>();
  for (const row of rows) {
    const chatType = ChatTypeSchema.safeParse(row.chatType);
    if (!chatType.success || isHidden(row.chatType, row.chatId)) continue;
    const key = `${row.chatType}\u0000${row.chatId}`;
    const existing = byChat.get(key);
    if (existing) {
      if (!existing.messageIds.includes(row.messageId)) existing.messageIds.push(row.messageId);
      existing.title = row.title;
      continue;
    }
    const event = { event: 'message_received' as const, chatId: row.chatId, title: row.title, chatType: chatType.data, messageIds: [row.messageId] };
    byChat.set(key, event);
    events.push(event);
  }
  return events;
}
