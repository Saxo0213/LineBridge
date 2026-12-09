// F9 message_received：新訊息列 → 事件（純函式），以及 rowid 水位之後的別人訊息（DB 查詢）。
import { describe, expect, it } from 'vitest';
import { messageEventsFrom } from '../../src/main/agent/index.ts';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { AgentEventRepository } from '../../src/main/db/repositories/agent-events.ts';
import {
  EXPECTED_INCOMING_AFTER_WATERMARK, FAKE_CONVERSATIONS, FAKE_NEW_MESSAGES, FAKE_OLD_MESSAGES, FAKE_OWN_MID, HIDDEN_CHAT, MESSAGE_EVENT_CASES,
} from '../fixtures/message-events-data.ts';

describe('messageEventsFrom', () => {
  it.each(MESSAGE_EVENT_CASES)('$name', ({ rows, expected }) => {
    expect(messageEventsFrom(rows, (chatType, chatId) => chatType === HIDDEN_CHAT.chatType && chatId === HIDDEN_CHAT.chatId))
      .toEqual(expected);
  });
});

describe('AgentEventRepository', () => {
  it('lists only messages from others written after the watermark', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const insertChat = db.prepare('INSERT INTO conversations(chat_type, chat_id, title) VALUES (?, ?, ?)');
    for (const chat of FAKE_CONVERSATIONS) insertChat.run(chat.chatType, chat.chatId, chat.title);
    const insertMessage = db.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, ingestion_source,
      occurred_at, raw) VALUES (?, ?, ?, ?, ?, 'text', 'live', 0, '{}')`);
    for (const m of FAKE_OLD_MESSAGES) insertMessage.run(m.messageId, m.messageId, m.chatType, m.chatId, m.senderId);
    const events = new AgentEventRepository(db);
    const watermark = events.maxMessageRowid();
    for (const m of FAKE_NEW_MESSAGES) insertMessage.run(m.messageId, m.messageId, m.chatType, m.chatId, m.senderId);
    const rows = events.listIncomingAfter(watermark, FAKE_OWN_MID, 100);
    expect(rows.map(({ messageId, chatType, chatId, title }) => ({ messageId, chatType, chatId, title }))).toEqual(EXPECTED_INCOMING_AFTER_WATERMARK);
  });
});
