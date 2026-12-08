// T3.3 讀取工具：in-memory DB 寫入假資料，呼叫 5 個工具，斷言回傳資料（形狀、hidden 過濾、收回訊息原文）。
import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { AttachmentRepository, MessageQueryRepository, PermissionRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { createReadTools, McpDomainError, type McpTool } from '../../src/main/mcp/index.ts';
import { isVisible } from '../../src/main/permissions/index.ts';
import { decodeMcpMessageCursor, McpReadMessageAttachmentOutputSchema, McpReadToolOutputUnionSchema } from '../../src/shared/mcp-schemas.ts';
import {
  ATT_HIDDEN, ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_FILE_BYTES, FAKE_TAMPERED_BYTES, HIDDEN_MESSAGE_IDS, VISIBLE_MESSAGE_IDS,
  seedReadFixture, seedUnicodeChat,
} from '../fixtures/mcp-read.ts';
import {
  ACTIVE_CHATS_INBOUND_CASE, ACTIVE_CHATS_LIMIT_CASE, BY_TIME_CASE, BY_TIME_ONE_PER_PAGE_ARGS, CROSS_CHAT_CASE, DIRECT_BY_TARGET_ARGS, DIRECT_MESSAGE_IDS_NEWEST_FIRST,
  DIRECT_ONLY_MESSAGE_IDS, DIRECT_ONLY_TARGETS, EXPECTED_ACTIVE_CHATS, EXPECTED_GROUP_PAGE, EXPECTED_INTEGRITY_FAILED_ATTACHMENT,
  EXPECTED_LIST_TARGETS, EXPECTED_MESSAGES, EXPECTED_QUEUED_ATTACHMENT, EXPECTED_READ_ERRORS, EXPECTED_READ_TOOL_NAMES,
  EXPECTED_READY_ATTACHMENT_WITHOUT_PATH, EXPECTED_SIZE_MISMATCH_ATTACHMENT, FAKE_EXTRA_BYTES, FAKE_MISMATCHED_SIZE_BYTES,
  FAKE_STORED_SIZE_BYTES, FROM_TAIWAN_DAY, FROM_TAIWAN_DAY_UTC, GROUP_MESSAGE_IDS_NEWEST_FIRST, GROUP_QUERY_ARGS,
  LIST_TARGETS_FILTER_CASES, LIST_TARGETS_LIMIT_CASE, MAX_PAGE_ROUNDS, PAGING_CASE, RECALLED_GROUP_MESSAGE_ID, RECALLED_TEXT_CASE,
  SOURCE_DELETED_DIRECT_MESSAGE_ID, UNICODE_CASE, UNKNOWN_ATTACHMENT_ID, VISIBLE_ONLY_CHAT_TYPE, EMPTY_TOOL_ARGS, EXPECTED_CURSOR_TYPE,
  TOOL_ACTIVE_CHATS, TOOL_LIST_TARGETS, TOOL_QUERY_BY_TIME, TOOL_QUERY_MESSAGES, TOOL_READ_ATTACHMENT,
} from '../fixtures/mcp-read-tools-data.ts';

const signal = new AbortController().signal;
let db: DatabaseSync | null = null;
let root: string | null = null;

function setup(): { tools: Map<string, McpTool>; attachmentsRoot: string; db: DatabaseSync } {
  const opened = openDatabase(':memory:');
  db = opened;
  migrate(opened);
  const { attachmentsRoot } = seedReadFixture(opened);
  const permissions = new PermissionRepository(opened);
  // 結果過濾的判斷式在測試這邊用 permissions 組出（和 src/main/index.ts 相同），讀取工具本身不認識權限。
  const tools = createReadTools({
    queries: new MessageQueryRepository(opened),
    attachments: new AttachmentRepository(opened),
    isVisible: (chatType, chatId) => isVisible(permissions.getLevel(chatType, chatId)),
    attachmentsRoot,
  });
  root = attachmentsRoot;
  return { tools: new Map(tools.map((tool) => [tool.definition.name, tool])), attachmentsRoot, db: opened };
}

async function call(tools: Map<string, McpTool>, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const tool = tools.get(name);
  if (!tool) throw new Error(`missing tool ${name}`);
  return await tool.call(args, signal) as Record<string, unknown>;
}

async function errorOf(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof McpDomainError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error('expected an error');
}

type Msg = { messageId: string };
const ids = (output: Record<string, unknown>): string[] => (output.messages as Msg[]).map((row) => row.messageId);
function byId(output: Record<string, unknown>, id: string): Msg | undefined {
  return (output.messages as Msg[]).find((row) => row.messageId === id);
}
const expectedMessages = (messageIds: string[]) => messageIds.map((id) => EXPECTED_MESSAGES[id as keyof typeof EXPECTED_MESSAGES]);
const chatIds = (targets: unknown): string[] => (targets as Array<{ chatId: string }>).map((row) => row.chatId);

afterEach(() => {
  db?.close();
  db = null;
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

describe('read tools', () => {
  it('registers exactly the five F4 read tools', () => {
    const { tools } = setup();
    expect([...tools.keys()]).toEqual(EXPECTED_READ_TOOL_NAMES);
  });

  it('list_targets returns numbered targets with members and leaves out hidden chats', async () => {
    const { tools } = setup();
    const output = await call(tools, TOOL_LIST_TARGETS, EMPTY_TOOL_ARGS);
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(output).toEqual(EXPECTED_LIST_TARGETS);
  });

  it('list_targets fills the limit after removing a hidden chat and filters by query and chatType', async () => {
    const { tools } = setup();
    expect((await call(tools, TOOL_LIST_TARGETS, LIST_TARGETS_LIMIT_CASE.args)).targets).toEqual(LIST_TARGETS_LIMIT_CASE.expectedTargets);
    for (const { args, expectedChatIds } of LIST_TARGETS_FILTER_CASES) {
      expect(chatIds((await call(tools, TOOL_LIST_TARGETS, args)).targets)).toEqual(expectedChatIds);
    }
  });

  it('query_target_messages returns the records of one chat, newest first, with names, direction and attachments', async () => {
    const { tools } = setup();
    const output = await call(tools, TOOL_QUERY_MESSAGES, GROUP_QUERY_ARGS);
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(ids(output)).toEqual(GROUP_MESSAGE_IDS_NEWEST_FIRST);
    expect(output.hasMore).toBe(EXPECTED_GROUP_PAGE.hasMore);
    expect(output.nextCursor).toBeNull();
    expect(output.page).toEqual(EXPECTED_GROUP_PAGE);
    expect(output.messages).toEqual(expectedMessages(GROUP_MESSAGE_IDS_NEWEST_FIRST));
  });

  it('returns a recalled message with its original text and recalled: true', async () => {
    const { tools } = setup();
    const group = await call(tools, TOOL_QUERY_MESSAGES, GROUP_QUERY_ARGS);
    expect(byId(group, RECALLED_GROUP_MESSAGE_ID)).toEqual(EXPECTED_MESSAGES[RECALLED_GROUP_MESSAGE_ID]);
    const direct = await call(tools, TOOL_QUERY_MESSAGES, DIRECT_BY_TARGET_ARGS);
    expect(ids(direct)).toEqual(DIRECT_MESSAGE_IDS_NEWEST_FIRST);
    expect(byId(direct, SOURCE_DELETED_DIRECT_MESSAGE_ID)).toEqual(EXPECTED_MESSAGES[SOURCE_DELETED_DIRECT_MESSAGE_ID]);
    const byText = await call(tools, TOOL_QUERY_MESSAGES, RECALLED_TEXT_CASE.args);
    expect(ids(byText)).toEqual(RECALLED_TEXT_CASE.expectedIds);
  });

  it('query_target_messages pages with a cursor bound to the query', async () => {
    const { tools } = setup();
    const first = await call(tools, TOOL_QUERY_MESSAGES, PAGING_CASE.args);
    expect(ids(first)).toEqual(PAGING_CASE.firstIds);
    expect(first.hasMore).toBe(PAGING_CASE.firstPageWithoutCursor.hasMore);
    expect(typeof first.nextCursor).toBe(EXPECTED_CURSOR_TYPE);
    expect(first.page).toEqual({ ...PAGING_CASE.firstPageWithoutCursor, nextCursor: first.nextCursor });
    const second = await call(tools, TOOL_QUERY_MESSAGES, { ...PAGING_CASE.args, cursor: first.nextCursor });
    expect(ids(second)).toEqual(PAGING_CASE.secondIds);
    expect(second.hasMore).toBe(PAGING_CASE.secondHasMore);
    const other = await errorOf(call(tools, TOOL_QUERY_MESSAGES, { ...PAGING_CASE.otherChatArgs, cursor: first.nextCursor }));
    expect(other).toEqual(EXPECTED_READ_ERRORS.cursorMismatch);
    expect(await errorOf(call(tools, TOOL_QUERY_MESSAGES, EMPTY_TOOL_ARGS))).toEqual(EXPECTED_READ_ERRORS.invalidInput);
  });

  it('query_target_messages leaves out hidden chats when a selector spans several chats', async () => {
    const { tools } = setup();
    const output = await call(tools, TOOL_QUERY_MESSAGES, CROSS_CHAT_CASE.bySenderArgs);
    expect(ids(output)).toEqual(CROSS_CHAT_CASE.bySenderIds);
    const byTitle = await call(tools, TOOL_QUERY_MESSAGES, CROSS_CHAT_CASE.byTitleArgs);
    expect(ids(byTitle).filter((id) => HIDDEN_MESSAGE_IDS.includes(id))).toEqual(CROSS_CHAT_CASE.expectedHiddenIdsByTitle);
    expect(await call(tools, TOOL_QUERY_MESSAGES, CROSS_CHAT_CASE.hiddenChatArgs)).toEqual(CROSS_CHAT_CASE.expectedHiddenChatOutput);
  });

  it('query_target_messages_by_time reads all visible chats oldest first in the Taiwan-time window', async () => {
    const { tools } = setup();
    const output = await call(tools, TOOL_QUERY_BY_TIME, { from: FROM_TAIWAN_DAY });
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(ids(output)).toEqual(VISIBLE_MESSAGE_IDS);
    expect(output.from).toBe(FROM_TAIWAN_DAY_UTC);
    expect(output.to).toBeNull();
    const window = await call(tools, TOOL_QUERY_BY_TIME, BY_TIME_CASE.windowArgs);
    expect(ids(window)).toEqual(BY_TIME_CASE.windowIds);
    expect({ from: window.from, to: window.to }).toEqual(BY_TIME_CASE.expectedWindowRange);
    const outbound = await call(tools, TOOL_QUERY_BY_TIME, BY_TIME_CASE.outboundArgs);
    expect(ids(outbound)).toEqual(BY_TIME_CASE.outboundIds);
    const noEvents = await call(tools, TOOL_QUERY_BY_TIME, BY_TIME_CASE.excludeArgs);
    expect(ids(noEvents)).toEqual(BY_TIME_CASE.excludeIds);
    expect(await errorOf(call(tools, TOOL_QUERY_BY_TIME, BY_TIME_CASE.invalidDateArgs)))
      .toEqual(EXPECTED_READ_ERRORS.invalidInput);
  });

  it('query_target_messages_by_time pages through every visible message and no cursor points at a hidden message', async () => {
    const { tools } = setup();
    const seen: string[] = [];
    let cursor: unknown;
    for (let round = 0; round < MAX_PAGE_ROUNDS; round += 1) {
      const page = await call(tools, TOOL_QUERY_BY_TIME, { ...BY_TIME_ONE_PER_PAGE_ARGS, ...(cursor ? { cursor } : {}) });
      seen.push(...ids(page));
      if (!page.hasMore) break;
      const decoded = decodeMcpMessageCursor(page.nextCursor as string);
      expect(HIDDEN_MESSAGE_IDS).not.toContain(decoded?.messageId);
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(VISIBLE_MESSAGE_IDS);
  });

  it('list_active_chats counts messages per visible chat and reports truncation', async () => {
    const { tools } = setup();
    const output = await call(tools, TOOL_ACTIVE_CHATS, { from: FROM_TAIWAN_DAY });
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(output).toEqual(EXPECTED_ACTIVE_CHATS);
    expect(await call(tools, TOOL_ACTIVE_CHATS, ACTIVE_CHATS_LIMIT_CASE.args)).toEqual(ACTIVE_CHATS_LIMIT_CASE.expected);
    const inbound = await call(tools, TOOL_ACTIVE_CHATS, ACTIVE_CHATS_INBOUND_CASE.args);
    expect(inbound.chats).toEqual(ACTIVE_CHATS_INBOUND_CASE.expectedChats);
    expect(await errorOf(call(tools, TOOL_ACTIVE_CHATS, EMPTY_TOOL_ARGS))).toEqual(EXPECTED_READ_ERRORS.invalidInput);
  });

  it('read_message_attachment returns the stored file path of a ready attachment', async () => {
    const { tools, attachmentsRoot } = setup();
    const output = await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY });
    expect(McpReadMessageAttachmentOutputSchema.parse(output)).toEqual(output);
    expect(output).toEqual({
      ...EXPECTED_READY_ATTACHMENT_WITHOUT_PATH,
      absolutePath: realpathSync.native(join(attachmentsRoot, ...ATT_READY_RELATIVE.split('/'))),
    });
  });

  it('read_message_attachment reports a not-ready attachment with a code', async () => {
    const { tools } = setup();
    expect(await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_QUEUED })).toEqual(EXPECTED_QUEUED_ATTACHMENT);
  });

  it('read_message_attachment refuses an attachment of a hidden chat the same way as an unknown one', async () => {
    const { tools } = setup();
    const hidden = await errorOf(call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_HIDDEN }));
    const unknown = await errorOf(call(tools, TOOL_READ_ATTACHMENT, { attachmentId: UNKNOWN_ATTACHMENT_ID }));
    expect(hidden).toEqual(EXPECTED_READ_ERRORS.attachmentUnavailable);
    expect(unknown).toEqual(hidden);
    expect(await errorOf(call(tools, TOOL_READ_ATTACHMENT, EMPTY_TOOL_ARGS))).toEqual(EXPECTED_READ_ERRORS.invalidInput);
  });

  // ── 第 1 輪審查修正 ──

  it('matches non-ASCII letters case-insensitively in chat titles and message text', async () => {
    const { tools, db: opened } = setup();
    seedUnicodeChat(opened);
    expect(chatIds((await call(tools, TOOL_LIST_TARGETS, UNICODE_CASE.targetsArgs)).targets)).toEqual(UNICODE_CASE.expectedChatIds);
    expect(ids(await call(tools, TOOL_QUERY_MESSAGES, UNICODE_CASE.byTitleArgs))).toEqual(UNICODE_CASE.expectedIds);
    expect(ids(await call(tools, TOOL_QUERY_MESSAGES, UNICODE_CASE.byTargetArgs))).toEqual(UNICODE_CASE.expectedIds);
    expect(ids(await call(tools, TOOL_QUERY_BY_TIME, UNICODE_CASE.byTextArgs))).toEqual(UNICODE_CASE.expectedIds);
  });

  it('read_message_attachment verifies the stored file against the size and SHA-256 in the database', async () => {
    const { tools, attachmentsRoot, db: opened } = setup();
    const file = join(attachmentsRoot, ...ATT_READY_RELATIVE.split('/'));
    // 內容和 DB 的 SHA-256（大寫存放）相同 → available。
    expect(await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY }))
      .toEqual({ ...EXPECTED_READY_ATTACHMENT_WITHOUT_PATH, absolutePath: realpathSync.native(file) });
    // 大小相同、內容被改過 → integrity。
    writeFileSync(file, FAKE_TAMPERED_BYTES);
    expect(await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY })).toEqual(EXPECTED_INTEGRITY_FAILED_ATTACHMENT);
    // 內容正確但 DB 記錄的大小不同 → 同一個代碼。
    writeFileSync(file, FAKE_FILE_BYTES);
    opened.prepare('UPDATE attachments SET size_bytes = ? WHERE attachment_id = ?').run(FAKE_MISMATCHED_SIZE_BYTES, ATT_READY);
    expect(await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY }))
      .toEqual(EXPECTED_SIZE_MISMATCH_ATTACHMENT);
    // 檔案比記錄長 → 同一個代碼。
    opened.prepare('UPDATE attachments SET size_bytes = ? WHERE attachment_id = ?').run(FAKE_STORED_SIZE_BYTES, ATT_READY);
    writeFileSync(file, Buffer.concat([FAKE_FILE_BYTES, FAKE_EXTRA_BYTES]));
    expect(await call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY })).toEqual(EXPECTED_INTEGRITY_FAILED_ATTACHMENT);
  });

  it('read tools filter only through the injected predicate', async () => {
    const opened = openDatabase(':memory:');
    db = opened;
    migrate(opened);
    root = seedReadFixture(opened).attachmentsRoot;
    // 判斷式只放行 direct 聊天室：工具的結果完全跟著判斷式走（不看 permissions 表）。
    const tools = new Map(createReadTools({
      queries: new MessageQueryRepository(opened),
      attachments: new AttachmentRepository(opened),
      isVisible: (chatType) => chatType === VISIBLE_ONLY_CHAT_TYPE,
      attachmentsRoot: root,
    }).map((tool) => [tool.definition.name, tool]));
    expect((await call(tools, TOOL_LIST_TARGETS, EMPTY_TOOL_ARGS)).targets).toEqual(DIRECT_ONLY_TARGETS);
    expect(ids(await call(tools, TOOL_QUERY_BY_TIME, { from: FROM_TAIWAN_DAY }))).toEqual(DIRECT_ONLY_MESSAGE_IDS);
    expect(await errorOf(call(tools, TOOL_READ_ATTACHMENT, { attachmentId: ATT_READY })))
      .toEqual(EXPECTED_READ_ERRORS.attachmentUnavailable);
  });
});
