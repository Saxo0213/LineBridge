// F8 檢視器的讀取：給定假資料 DB，斷言聊天室列表、時間軸分頁與各狀態的欄位（收回、來源刪除、編輯、回覆、附件、方向）。
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase, ViewerRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { conversationPreview } from '../../src/main/db/repositories/viewer.ts';
import { createViewerIpcHandlers } from '../../src/main/ipc/index.ts';
import { at, ATT_QUEUED, ATT_READY, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_FILE_BYTES, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT,
  FAKE_OTHER_SENDER, FAKE_SENDER, isoAt, seedReadFixture, seedUnicodeChat } from '../fixtures/mcp-read.ts';
import { FAKE_INVALID_SEARCH_INPUTS, FAKE_SEARCH_CASES, FAKE_SEARCH_IPC_CASE } from '../fixtures/viewer-search.ts';

let db: DatabaseSync | null = null;
afterEach(() => {
  db?.close();
  db = null;
});

function setup(): { viewer: ViewerRepository; db: DatabaseSync } {
  const opened = openDatabase(':memory:');
  db = opened;
  migrate(opened);
  seedReadFixture(opened);
  return { viewer: new ViewerRepository(opened), db: opened };
}

describe('ViewerRepository.listConversations', () => {
  it('lists every chat (hidden included), newest message first, with a preview', () => {
    const { viewer } = setup();
    expect(viewer.listConversations()).toEqual([
      { chatType: 'group', chatId: FAKE_HIDDEN_CHAT, title: 'Fake Hidden Group', unreadCount: 0, latestMessageAt: isoAt(7), latestMessagePreview: '圖片' },
      { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, title: 'Fake Buddy', unreadCount: 0, latestMessageAt: isoAt(6), latestMessagePreview: '已刪除訊息' },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, title: 'Fake Group', unreadCount: 0, latestMessageAt: isoAt(4.8), latestMessagePreview: 'Fake Sender joined' },
      { chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, title: 'Fake Community', unreadCount: 0, latestMessageAt: null, latestMessagePreview: null },
    ]);
  });
});

describe('conversationPreview', () => {
  const base = { text: null, kind: 'text', content: null, sourceDeleted: false, postNotificationType: null, attachment: null } as const;
  it('uses text, then the attachment label with its status, then the content and kind labels', () => {
    expect(conversationPreview({ ...base, text: ' fake hi \u{F0001}' })).toBe('fake hi');
    expect(conversationPreview({ ...base, kind: 'file', attachment: { kind: 'file', name: 'fake.pdf', status: 'queued' } })).toBe('fake.pdf（等待下載）');
    expect(conversationPreview({ ...base, kind: 'file', attachment: { kind: 'file', name: null, status: 'ready' } })).toBe('檔案');
    expect(conversationPreview({ ...base, kind: 'location', content: { format: 1, type: 'location', title: null, address: null, latitude: null, longitude: null } })).toBe('位置');
    expect(conversationPreview({ ...base, kind: 'sticker' })).toBe('貼圖');
    expect(conversationPreview({ ...base, text: 'fake', content: { format: 1, type: 'unsent' } })).toBe('已收回訊息');
    expect(conversationPreview({ ...base, kind: 'event', text: 'Call History : 1 millisecs',
      content: { format: 1, type: 'event', nativeContentType: 6, text: null, call: null } })).toBe('通話');
  });
});

describe('ViewerRepository.listMessages', () => {
  it('pages from newest to oldest by cursor without gaps or repeats, each page oldest first', () => {
    const { viewer } = setup();
    const first = viewer.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 3 });
    expect(first.messages.map((m) => m.messageId)).toEqual(['m-g4', 'm-g5', 'm-g6']);
    expect(first.olderCursor).toBe('m-g4');
    const second = viewer.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: first.olderCursor, limit: 3 });
    expect(second.messages.map((m) => m.messageId)).toEqual(['m-g1', 'm-g2', 'm-g3']);
    expect(second.olderCursor).toBeNull();
  });

  it('returns direction, sender name, recall state, event content and attachments', () => {
    const { viewer } = setup();
    const byId = new Map(viewer.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 50 }).messages
      .map((m) => [m.messageId, m]));
    expect(byId.get('m-g1')).toMatchObject({ direction: 'inbound', senderId: FAKE_SENDER, senderName: 'Fake Sender', text: 'fake hello group',
      kind: 'text', content: null, deleted: false, deletedAtSource: false, edited: null, replyTo: null, attachments: [], occurredAt: isoAt(1) });
    expect(byId.get('m-g2')).toMatchObject({ direction: 'outbound' });
    expect(byId.get('m-g5')).toMatchObject({ direction: 'outbound', senderName: 'Fake Other Member' });
    expect(byId.get('m-g3')).toMatchObject({ deleted: true, deletedAtSource: false, text: 'fake recalled original', content: { format: 1, type: 'unsent' } });
    expect(byId.get('m-g6')).toMatchObject({ kind: 'event', content: { format: 1, type: 'event', nativeContentType: 18, text: 'Fake Sender joined' } });
    expect(byId.get('m-g4')?.attachments).toEqual([
      { id: ATT_READY, kind: 'image', name: 'fake-image.png', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length, status: 'ready' },
      { id: ATT_QUEUED, kind: 'file', name: '', mimeType: 'application/octet-stream', sizeBytes: 0, status: 'queued' },
    ]);
    expect(byId.get('m-g4')?.senderId).toBe(FAKE_OTHER_SENDER);
  });

  it('marks source-deleted rows, lists earlier edited versions, and summarizes the replied message', () => {
    const { viewer, db: opened } = setup();
    opened.prepare(`INSERT INTO message_revisions(revision_id, message_id, text_content, reason, digest, revised_at)
      VALUES ('r-1', 'm-d1', 'fake direct hello v1', 'edit', 'fake-digest-1', ?)`).run(at(5.5));
    opened.prepare(`INSERT INTO messages(message_id, event_id, chat_type, chat_id, sender_id, kind, text_content, reply_to_message_id,
      ingestion_source, occurred_at, raw) VALUES ('m-d3', 'fake-event:m-d3', 'direct', ?, ?, 'text', 'fake answer', 'm-d1', 'history', ?, '{}')`)
      .run(FAKE_DIRECT_CHAT, FAKE_DIRECT_CHAT, at(8));
    const byId = new Map(viewer.listMessages({ chatType: 'direct', chatId: FAKE_DIRECT_CHAT, cursor: null, limit: 50 }).messages
      .map((m) => [m.messageId, m]));
    expect(byId.get('m-d2')).toMatchObject({ deleted: true, deletedAtSource: true, text: 'fake source deleted' });
    expect(byId.get('m-d1')?.edited).toEqual({ editedAt: isoAt(5.5), versions: [{ text: 'fake direct hello v1', until: isoAt(5.5) }] });
    expect(byId.get('m-d3')).toMatchObject({ senderName: 'Fake Buddy', replyToMessageId: 'm-d1',
      replyTo: { messageId: 'm-d1', senderId: FAKE_DIRECT_CHAT, senderName: 'Fake Buddy', direction: 'inbound', preview: 'fake direct hello' } });
  });
});

describe('ViewerRepository.search', () => {
  it.each(FAKE_SEARCH_CASES)('$name', ({ input, expected }) => {
    const { viewer, db: opened } = setup();
    seedUnicodeChat(opened);
    expect(viewer.search(input)).toEqual(expected);
  });
});

describe('viewer search IPC handler', () => {
  it('rejects invalid input, returns results, and returns an empty list without a database', () => {
    const { viewer } = setup();
    const handlers = createViewerIpcHandlers(viewer);
    for (const input of FAKE_INVALID_SEARCH_INPUTS) {
      expect(handlers.search(input)).toEqual({ ok: false, code: 'viewer_invalid_input', cause: null });
    }
    expect(handlers.search(FAKE_SEARCH_IPC_CASE.input)).toEqual({ ok: true, value: FAKE_SEARCH_IPC_CASE.expected });
    expect(createViewerIpcHandlers(null).search(FAKE_SEARCH_IPC_CASE.input)).toEqual({ ok: true, value: [] });
  });
});

describe('viewer IPC handlers', () => {
  it('returns error codes for invalid input and read failures, and empty results without a database', () => {
    const { viewer } = setup();
    const errors: Array<[string, string | null]> = [];
    const handlers = createViewerIpcHandlers(viewer, { onError: (code, cause) => errors.push([code, cause]) });
    const invalid = [null, { chatType: 'nope', chatId: 'x', cursor: null, limit: 10 },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 0 },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 201 },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 10, extra: 1 }];
    for (const input of invalid) {
      expect(handlers.listMessages(input)).toEqual({ ok: false, code: 'viewer_invalid_input', cause: null });
    }
    const page = handlers.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 1 });
    expect(page.ok && page.value.messages.map((m) => m.messageId)).toEqual(['m-g6']);

    const failing = createViewerIpcHandlers({
      listConversations: () => { throw Object.assign(new Error('fake'), { code: 'ERR_SQLITE_ERROR' }); },
      listMessages: () => { throw new Error('fake'); },
      search: () => { throw new Error('fake'); },
    }, { onError: (code, cause) => errors.push([code, cause]) });
    expect(failing.listConversations()).toEqual({ ok: false, code: 'viewer_read_failed', cause: 'ERR_SQLITE_ERROR' });
    expect(failing.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 1 }))
      .toEqual({ ok: false, code: 'viewer_read_failed', cause: null });
    expect(errors).toEqual([...invalid.map(() => ['viewer_invalid_input', null]), ['viewer_read_failed', 'ERR_SQLITE_ERROR'], ['viewer_read_failed', null]]);

    const empty = createViewerIpcHandlers(null);
    expect(empty.listConversations()).toEqual({ ok: true, value: [] });
    expect(empty.listMessages({ chatType: 'group', chatId: FAKE_GROUP_CHAT, cursor: null, limit: 1 }))
      .toEqual({ ok: true, value: { messages: [], olderCursor: null } });
  });
});
