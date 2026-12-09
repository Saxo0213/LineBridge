// F9〈agent 觸發器〉：事件 → session/prompt 的文字（M11）。只放事件 JSON，不放訊息內容；agent 要內容時自己呼叫讀取工具。
// 欄位順序固定，讓 agent 看到的格式一致。
import type { AgentEvent } from './index.js';

export function eventPrompt(event: AgentEvent): string {
  if (event.event === 'call_incoming') {
    return JSON.stringify({ event: event.event, callId: event.callId, chatId: event.chatId, title: event.title, chatType: event.chatType,
      media: event.media });
  }
  return JSON.stringify({ event: event.event, chatId: event.chatId, title: event.title, chatType: event.chatType, messageIds: event.messageIds });
}
