// F9〈agent 觸發器〉的事件佇列（M11）：純函式，佇列只放在記憶體，程式重新啟動就清空（ARCHITECTURE〈agent〉）。
// 規則：
// - call_incoming 排在所有 message_received 前面（來電之間照發生順序）。
// - message_received：同一個聊天室已有一筆在排隊時，併進那一筆的 messageIds（不重複，保留最新的 MAX_MERGED_MESSAGE_IDS 個），
//   聊天室名稱改成最新的；沒有就排在最後。正在處理的那一筆已經不在佇列裡，所以不會被併入。
import type { AgentEvent } from './index.js';

export const MAX_MERGED_MESSAGE_IDS = 100;

export function enqueueEvent(queue: readonly AgentEvent[], event: AgentEvent): AgentEvent[] {
  if (event.event === 'call_incoming') {
    const firstMessage = queue.findIndex((queued) => queued.event === 'message_received');
    const at = firstMessage === -1 ? queue.length : firstMessage;
    return [...queue.slice(0, at), event, ...queue.slice(at)];
  }
  const index = queue.findIndex((queued) => queued.event === 'message_received'
    && queued.chatType === event.chatType && queued.chatId === event.chatId);
  if (index === -1) return [...queue, { ...event, messageIds: latestUnique(event.messageIds) }];
  const queued = queue[index];
  if (queued?.event !== 'message_received') return [...queue];
  const merged: AgentEvent = { ...event, messageIds: latestUnique([...queued.messageIds, ...event.messageIds]) };
  return queue.map((item, i) => (i === index ? merged : item));
}

/** 取出下一筆；佇列空時 next 是 null。 */
export function dequeueEvent(queue: readonly AgentEvent[]): { next: AgentEvent | null; rest: AgentEvent[] } {
  const [next, ...rest] = queue;
  return { next: next ?? null, rest };
}

/** 去掉重複（保留最後一次出現的位置），只留最新的 MAX_MERGED_MESSAGE_IDS 個。 */
function latestUnique(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = ids.length - 1; i >= 0 && out.length < MAX_MERGED_MESSAGE_IDS; i--) {
    const id = ids[i];
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.reverse();
}
