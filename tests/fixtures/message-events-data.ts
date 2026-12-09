// F9 message_received 事件來源的假資料：新訊息列 → 事件；以及 AgentEventRepository 的水位查詢。
import type { AgentEvent, IncomingMessage } from '../../src/main/agent/index.ts';

const row = (messageId: string, chatType: string, chatId: string, title = 'Fake Chat'): IncomingMessage => ({ messageId, chatType, chatId, title });

export const HIDDEN_CHAT = { chatType: 'group', chatId: 'cHidden' } as const;

export const MESSAGE_EVENT_CASES: Array<{ name: string; rows: IncomingMessage[]; expected: AgentEvent[] }> = [
  { name: 'no rows', rows: [], expected: [] },
  { name: 'messages of one chat become one event with the newest title',
    rows: [row('m1', 'direct', 'uA', 'Old'), row('m2', 'direct', 'uA', 'New'), row('m2', 'direct', 'uA', 'New')],
    expected: [{ event: 'message_received', chatId: 'uA', title: 'New', chatType: 'direct', messageIds: ['m1', 'm2'] }] },
  { name: 'chats keep the order of their first message',
    rows: [row('m1', 'group', 'cB'), row('m2', 'direct', 'uA'), row('m3', 'group', 'cB')],
    expected: [
      { event: 'message_received', chatId: 'cB', title: 'Fake Chat', chatType: 'group', messageIds: ['m1', 'm3'] },
      { event: 'message_received', chatId: 'uA', title: 'Fake Chat', chatType: 'direct', messageIds: ['m2'] },
    ] },
  { name: 'hidden chats and unknown chat types are left out',
    rows: [row('m1', 'group', 'cHidden'), row('m2', 'unknown', 'x'), row('m3', 'direct', 'uA')],
    expected: [{ event: 'message_received', chatId: 'uA', title: 'Fake Chat', chatType: 'direct', messageIds: ['m3'] }] },
];

/** AgentEventRepository：假的聊天室與訊息（自己的 MID 是 uSelf）。 */
export const FAKE_OWN_MID = 'uSelf';
export const FAKE_CONVERSATIONS = [
  { chatType: 'direct', chatId: 'uA', title: 'Fake A' },
  { chatType: 'group', chatId: 'cB', title: 'Fake B' },
];
export const FAKE_OLD_MESSAGES = [
  { messageId: 'old1', chatType: 'direct', chatId: 'uA', senderId: 'uA' },
];
export const FAKE_NEW_MESSAGES = [
  { messageId: 'new1', chatType: 'group', chatId: 'cB', senderId: 'uOther' },
  { messageId: 'new2', chatType: 'direct', chatId: 'uA', senderId: 'uSelf' },
  { messageId: 'new3', chatType: 'direct', chatId: 'uA', senderId: 'uA' },
];
export const EXPECTED_INCOMING_AFTER_WATERMARK = [
  { messageId: 'new1', chatType: 'group', chatId: 'cB', title: 'Fake B' },
  { messageId: 'new3', chatType: 'direct', chatId: 'uA', title: 'Fake A' },
];
