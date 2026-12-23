// F8 檢視器的讀取：給定假資料 DB，斷言聊天室列表、時間軸分頁與各狀態的欄位（收回、來源刪除、編輯、回覆、附件、方向）。
// 輸入與預期結果都在 tests/fixtures（mcp-read.ts、viewer-repository.ts、viewer-search.ts）。
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase, ViewerRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { conversationPreview } from '../../src/main/db/repositories/viewer.ts';
import { createViewerIpcHandlers } from '../../src/main/ipc/index.ts';
import { seedReadFixture, seedUnicodeChat } from '../fixtures/mcp-read.ts';
import { FAKE_CONVERSATIONS_EXPECTED, FAKE_DIRECT_LIST_INPUT, FAKE_DIRECT_MESSAGES_EXPECTED, FAKE_EDITED_EXPECTED, FAKE_EDITED_MESSAGE_ID,
  FAKE_EMPTY_CONVERSATIONS, FAKE_EMPTY_PAGE, FAKE_EN_PREVIEW_EXPECTED, FAKE_EN_PREVIEW_LABELS, FAKE_EMPTY_SEARCH, FAKE_GROUP_ATTACHMENTS_EXPECTED, FAKE_GROUP_ATTACHMENTS_MESSAGE_ID,
  FAKE_GROUP_LIST_INPUT, FAKE_GROUP_MESSAGES_EXPECTED, FAKE_GROUP_PAGES, FAKE_INVALID_LIST_INPUTS, FAKE_ON_ERROR_EXPECTED,
  FAKE_ONE_MESSAGE_IDS, FAKE_ONE_MESSAGE_INPUT, FAKE_PREVIEW_CASES, FAKE_READ_FAILED_NO_CAUSE, FAKE_READ_FAILED_WITH_CAUSE,
  FAKE_VIEWER_INVALID_INPUT, fakeReadErrors, seedEditAndReply, FAKE_NO_STORE } from '../fixtures/viewer-repository.ts';
import { FAKE_INVALID_SEARCH_INPUTS, FAKE_SEARCH_CASES, FAKE_SEARCH_IPC_CASE, FAKE_SEARCH_IPC_RESULT } from '../fixtures/viewer-search.ts';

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
    expect(viewer.listConversations()).toEqual(FAKE_CONVERSATIONS_EXPECTED);
  });
});

describe('conversationPreview', () => {
  it.each(FAKE_PREVIEW_CASES)('$name', ({ input, expected }) => {
    expect(conversationPreview(input)).toBe(expected);
  });

  it('uses the labels of the dashboard language', () => {
    expect(FAKE_PREVIEW_CASES.map(({ input }) => conversationPreview(input, FAKE_EN_PREVIEW_LABELS))).toEqual(FAKE_EN_PREVIEW_EXPECTED);
  });
});

describe('ViewerRepository.listMessages', () => {
  it('pages from newest to oldest by cursor without gaps or repeats, each page oldest first', () => {
    const { viewer } = setup();
    for (const page of FAKE_GROUP_PAGES) {
      const result = viewer.listMessages({ ...FAKE_GROUP_LIST_INPUT, cursor: page.cursor, limit: page.limit });
      expect(result.messages.map((m) => m.messageId)).toEqual(page.expectedIds);
      expect(result.olderCursor).toBe(page.expectedOlderCursor);
    }
  });

  it('returns direction, sender name, recall state, event content and attachments', () => {
    const { viewer } = setup();
    const byId = Object.fromEntries(viewer.listMessages(FAKE_GROUP_LIST_INPUT).messages.map((m) => [m.messageId, m]));
    expect(byId).toMatchObject(FAKE_GROUP_MESSAGES_EXPECTED);
    expect(byId[FAKE_GROUP_ATTACHMENTS_MESSAGE_ID]?.attachments).toEqual(FAKE_GROUP_ATTACHMENTS_EXPECTED);
  });

  it('marks source-deleted rows, lists earlier edited versions, and summarizes the replied message', () => {
    const { viewer, db: opened } = setup();
    seedEditAndReply(opened);
    const byId = Object.fromEntries(viewer.listMessages(FAKE_DIRECT_LIST_INPUT).messages.map((m) => [m.messageId, m]));
    expect(byId).toMatchObject(FAKE_DIRECT_MESSAGES_EXPECTED);
    expect(byId[FAKE_EDITED_MESSAGE_ID]?.edited).toEqual(FAKE_EDITED_EXPECTED);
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
      expect(handlers.search(input)).toEqual(FAKE_VIEWER_INVALID_INPUT);
    }
    expect(handlers.search(FAKE_SEARCH_IPC_CASE.input)).toEqual(FAKE_SEARCH_IPC_RESULT);
    expect(createViewerIpcHandlers(FAKE_NO_STORE).search(FAKE_SEARCH_IPC_CASE.input)).toEqual(FAKE_EMPTY_SEARCH);
  });
});

describe('viewer IPC handlers', () => {
  it('returns error codes for invalid input and read failures, and empty results without a database', () => {
    const { viewer } = setup();
    const errors: Array<[string, string | null]> = [];
    const handlers = createViewerIpcHandlers(viewer, { onError: (code, cause) => errors.push([code, cause]) });
    for (const input of FAKE_INVALID_LIST_INPUTS) {
      expect(handlers.listMessages(input)).toEqual(FAKE_VIEWER_INVALID_INPUT);
    }
    const page = handlers.listMessages(FAKE_ONE_MESSAGE_INPUT);
    expect(page.ok && page.value.messages.map((m) => m.messageId)).toEqual(FAKE_ONE_MESSAGE_IDS);

    const failing = createViewerIpcHandlers({
      listConversations: () => { throw fakeReadErrors.withCode(); },
      listMessages: () => { throw fakeReadErrors.withoutCode(); },
      search: () => { throw fakeReadErrors.withoutCode(); },
    }, { onError: (code, cause) => errors.push([code, cause]) });
    expect(failing.listConversations()).toEqual(FAKE_READ_FAILED_WITH_CAUSE);
    expect(failing.listMessages(FAKE_ONE_MESSAGE_INPUT)).toEqual(FAKE_READ_FAILED_NO_CAUSE);
    expect(errors).toEqual(FAKE_ON_ERROR_EXPECTED);

    const empty = createViewerIpcHandlers(FAKE_NO_STORE);
    expect(empty.listConversations()).toEqual(FAKE_EMPTY_CONVERSATIONS);
    expect(empty.listMessages(FAKE_ONE_MESSAGE_INPUT)).toEqual(FAKE_EMPTY_PAGE);
  });
});
