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
  ATT_HIDDEN, ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_ACCOUNT_MID, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_FILE_BYTES,
  FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT, FAKE_OTHER_SENDER, FAKE_SENDER, FAKE_SOURCE_DELETED_AT, FAKE_TAMPERED_BYTES, FAKE_UNICODE_CHAT,
  HIDDEN_MESSAGE_IDS, VISIBLE_MESSAGE_IDS, isoAt, seedReadFixture, seedUnicodeChat,
} from '../fixtures/mcp-read.ts';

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

type Msg = { messageId: string; chatId: string; text: string | null; recalled: boolean; recalledAt: string | null; direction: string;
  senderName: string | null; attachments: unknown[]; kind: string };
const ids = (output: Record<string, unknown>): string[] => (output.messages as Msg[]).map((row) => row.messageId);
function byId(output: Record<string, unknown>, id: string): Msg | undefined {
  return (output.messages as Msg[]).find((row) => row.messageId === id);
}

afterEach(() => {
  db?.close();
  db = null;
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

describe('read tools', () => {
  it('registers exactly the five F4 read tools', () => {
    const { tools } = setup();
    expect([...tools.keys()]).toEqual(['list_targets', 'query_target_messages', 'query_target_messages_by_time', 'list_active_chats',
      'read_message_attachment']);
  });

  it('list_targets returns numbered targets with members and leaves out hidden chats', async () => {
    const { tools } = setup();
    const output = await call(tools, 'list_targets', {});
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(output).toEqual({
      toolName: 'list_targets',
      targets: [
        { no: 1, chatType: 'community', chatId: FAKE_COMMUNITY_CHAT, conversationTitle: 'Fake Community', members: [] },
        { no: 2, chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', members: [
          { memberId: FAKE_SENDER, displayName: 'Fake Sender' },
          { memberId: FAKE_OTHER_SENDER, displayName: 'Fake Other Member' },
        ] },
        // direct 聊天室沒有標題時用對方的暱稱。
        { no: 3, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', members: [] },
      ],
    });
  });

  it('list_targets fills the limit after removing a hidden chat and filters by query and chatType', async () => {
    const { tools } = setup();
    // hidden 聊天室是最近更新的一列；limit 1 仍回傳一個看得到的聊天室。
    expect((await call(tools, 'list_targets', { limit: 1 })).targets).toEqual([
      { no: 1, chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', members: [
        { memberId: FAKE_SENDER, displayName: 'Fake Sender' }, { memberId: FAKE_OTHER_SENDER, displayName: 'Fake Other Member' }] },
    ]);
    const byNickname = await call(tools, 'list_targets', { query: 'BUDDY' });
    expect((byNickname.targets as Array<{ chatId: string }>).map((row) => row.chatId)).toEqual([FAKE_DIRECT_CHAT]);
    // 成員名稱符合，但 hidden 聊天室不列出。
    const byMember = await call(tools, 'list_targets', { query: 'Member Name A' });
    expect((byMember.targets as Array<{ chatId: string }>).map((row) => row.chatId)).toEqual([FAKE_GROUP_CHAT]);
    const groups = await call(tools, 'list_targets', { chatType: 'group' });
    expect((groups.targets as Array<{ chatId: string }>).map((row) => row.chatId)).toEqual([FAKE_GROUP_CHAT]);
  });

  it('query_target_messages returns the records of one chat, newest first, with names, direction and attachments', async () => {
    const { tools } = setup();
    const output = await call(tools, 'query_target_messages', { chatId: FAKE_GROUP_CHAT });
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(ids(output)).toEqual(['m-g6', 'm-g5', 'm-g4', 'm-g3', 'm-g2', 'm-g1']);
    expect(output.hasMore).toBe(false);
    expect(output.nextCursor).toBeNull();
    expect(output.page).toEqual({ returned: 6, limit: 50, hasMore: false, nextCursor: null });
    expect(byId(output, 'm-g1')).toEqual({
      chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', messageId: 'm-g1', senderId: FAKE_SENDER,
      senderName: 'Fake Sender', direction: 'inbound', kind: 'text', text: 'fake hello group', recalled: false, recalledAt: null,
      occurredAt: isoAt(1), attachments: [],
    });
    // 自己的訊息：own_mid 來自 meta；帳號名稱 LineBridge 沒有保存。
    expect(byId(output, 'm-g2')).toMatchObject({ senderId: FAKE_ACCOUNT_MID, senderName: null, direction: 'outbound' });
    // 官方社群列 _status = 2。
    expect(byId(output, 'm-g5')).toMatchObject({ senderName: 'Fake Other Member', direction: 'outbound' });
    // 事件列的文字來自 content.text。
    expect(byId(output, 'm-g6')).toMatchObject({ kind: 'event', text: 'Fake Sender joined' });
    expect(byId(output, 'm-g4')?.attachments).toEqual([
      { attachmentId: ATT_READY, kind: 'image', name: 'fake-image.png', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length, status: 'ready' },
      // 沒有檔名時用 LINEJS 的預設名稱。
      { attachmentId: ATT_QUEUED, kind: 'file', name: '檔案', mimeType: null, sizeBytes: null, status: 'queued' },
    ]);
  });

  it('returns a recalled message with its original text and recalled: true', async () => {
    const { tools } = setup();
    const group = await call(tools, 'query_target_messages', { chatId: FAKE_GROUP_CHAT });
    expect(byId(group, 'm-g3')).toMatchObject({ text: 'fake recalled original', recalled: true, recalledAt: isoAt(10) });
    const direct = await call(tools, 'query_target_messages', { target: 'Fake Buddy' });
    expect(ids(direct)).toEqual(['m-d2', 'm-d1']);
    expect(byId(direct, 'm-d2')).toMatchObject({ text: 'fake source deleted', recalled: true, recalledAt: FAKE_SOURCE_DELETED_AT,
      senderName: 'Fake Buddy' });
    const byText = await call(tools, 'query_target_messages', { chatId: FAKE_GROUP_CHAT, text: 'RECALLED' });
    expect(ids(byText)).toEqual(['m-g3']);
  });

  it('query_target_messages pages with a cursor bound to the query', async () => {
    const { tools } = setup();
    const first = await call(tools, 'query_target_messages', { chatId: FAKE_GROUP_CHAT, limit: 4 });
    expect(ids(first)).toEqual(['m-g6', 'm-g5', 'm-g4', 'm-g3']);
    expect(first.hasMore).toBe(true);
    expect(first.page).toMatchObject({ returned: 4, limit: 4, hasMore: true });
    const second = await call(tools, 'query_target_messages', { chatId: FAKE_GROUP_CHAT, limit: 4, cursor: first.nextCursor });
    expect(ids(second)).toEqual(['m-g2', 'm-g1']);
    expect(second.hasMore).toBe(false);
    const other = await errorOf(call(tools, 'query_target_messages', { chatId: FAKE_DIRECT_CHAT, cursor: first.nextCursor }));
    expect(other).toEqual({ code: 'INVALID_INPUT', message: 'read_cursor_mismatch' });
    expect(await errorOf(call(tools, 'query_target_messages', {}))).toEqual({ code: 'INVALID_INPUT', message: 'read_invalid_input' });
  });

  it('query_target_messages leaves out hidden chats when a selector spans several chats', async () => {
    const { tools } = setup();
    const output = await call(tools, 'query_target_messages', { senderId: FAKE_SENDER });
    expect(ids(output)).toEqual(['m-g6', 'm-g3', 'm-g1']);
    const byTitle = await call(tools, 'query_target_messages', { conversationTitle: 'fake' });
    expect(ids(byTitle).some((id) => HIDDEN_MESSAGE_IDS.includes(id))).toBe(false);
    expect(await call(tools, 'query_target_messages', { chatId: FAKE_HIDDEN_CHAT })).toMatchObject({ messages: [], hasMore: false });
  });

  it('query_target_messages_by_time reads all visible chats oldest first in the Taiwan-time window', async () => {
    const { tools } = setup();
    const output = await call(tools, 'query_target_messages_by_time', { from: '2026-01-01' });
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(ids(output)).toEqual(VISIBLE_MESSAGE_IDS);
    expect(output.from).toBe('2025-12-31T16:00:00.000Z');
    expect(output.to).toBeNull();
    const window = await call(tools, 'query_target_messages_by_time', { from: isoAt(2), to: '2026-01-01T08:05:00+08:00' });
    expect(ids(window)).toEqual(['m-g2', 'm-g3', 'm-g4', 'm-g5', 'm-g6', 'm-d1']);
    expect(window).toMatchObject({ from: isoAt(2), to: isoAt(5) });
    const outbound = await call(tools, 'query_target_messages_by_time', { from: '2026-01-01', direction: 'outbound' });
    expect(ids(outbound)).toEqual(['m-g2', 'm-g5']);
    const noEvents = await call(tools, 'query_target_messages_by_time', { from: '2026-01-01', excludeKinds: ['event', 'image'],
      excludeChatIds: [FAKE_DIRECT_CHAT] });
    expect(ids(noEvents)).toEqual(['m-g1', 'm-g2', 'm-g3', 'm-g5']);
    expect(await errorOf(call(tools, 'query_target_messages_by_time', { from: '2026-02-30' })))
      .toEqual({ code: 'INVALID_INPUT', message: 'read_invalid_input' });
  });

  it('query_target_messages_by_time pages through every visible message and no cursor points at a hidden message', async () => {
    const { tools } = setup();
    const seen: string[] = [];
    let cursor: unknown;
    for (let round = 0; round < 20; round += 1) {
      const page = await call(tools, 'query_target_messages_by_time', { from: '2026-01-01', limit: 1, ...(cursor ? { cursor } : {}) });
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
    const output = await call(tools, 'list_active_chats', { from: '2026-01-01' });
    expect(McpReadToolOutputUnionSchema.parse(output)).toEqual(output);
    expect(output).toEqual({
      toolName: 'list_active_chats', from: '2025-12-31T16:00:00.000Z', to: null, truncated: false,
      chats: [
        { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', messageCount: 2, senderCount: 1, lastMessageAt: isoAt(6) },
        { chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', messageCount: 6, senderCount: 3, lastMessageAt: isoAt(4.8) },
      ],
    });
    // hidden 聊天室的最新訊息最新（第 7 分鐘），limit 1 仍回傳看得到的聊天室並標示 truncated。
    const limited = await call(tools, 'list_active_chats', { from: '2026-01-01', limit: 1 });
    expect(limited).toMatchObject({ truncated: true, chats: [{ chatId: FAKE_DIRECT_CHAT }] });
    const inbound = await call(tools, 'list_active_chats', { from: '2026-01-01', to: isoAt(5), direction: 'inbound' });
    expect(inbound.chats).toEqual([
      { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', messageCount: 1, senderCount: 1, lastMessageAt: isoAt(5) },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT, conversationTitle: 'Fake Group', messageCount: 4, senderCount: 2, lastMessageAt: isoAt(4.8) },
    ]);
    expect(await errorOf(call(tools, 'list_active_chats', {}))).toEqual({ code: 'INVALID_INPUT', message: 'read_invalid_input' });
  });

  it('read_message_attachment returns the stored file path of a ready attachment', async () => {
    const { tools, attachmentsRoot } = setup();
    const output = await call(tools, 'read_message_attachment', { attachmentId: ATT_READY });
    expect(McpReadMessageAttachmentOutputSchema.parse(output)).toEqual(output);
    expect(output).toEqual({
      attachmentId: ATT_READY, name: 'fake-image.png', kind: 'image', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length,
      status: 'ready', available: true, relativePath: ATT_READY_RELATIVE,
      absolutePath: realpathSync.native(join(attachmentsRoot, ...ATT_READY_RELATIVE.split('/'))), reason: null,
    });
  });

  it('read_message_attachment reports a not-ready attachment with a code', async () => {
    const { tools } = setup();
    expect(await call(tools, 'read_message_attachment', { attachmentId: ATT_QUEUED })).toEqual({
      attachmentId: ATT_QUEUED, name: '檔案', kind: 'file', mimeType: null, sizeBytes: null, status: 'queued', available: false,
      relativePath: null, absolutePath: null, reason: 'read_attachment_queued',
    });
  });

  it('read_message_attachment refuses an attachment of a hidden chat the same way as an unknown one', async () => {
    const { tools } = setup();
    const hidden = await errorOf(call(tools, 'read_message_attachment', { attachmentId: ATT_HIDDEN }));
    const unknown = await errorOf(call(tools, 'read_message_attachment', { attachmentId: '00000000-0000-4000-8000-0000000000ff' }));
    expect(hidden).toEqual({ code: 'SCOPE_DENIED', message: 'read_attachment_unavailable' });
    expect(unknown).toEqual(hidden);
    expect(await errorOf(call(tools, 'read_message_attachment', {}))).toEqual({ code: 'INVALID_INPUT', message: 'read_invalid_input' });
  });

  // ── 第 1 輪審查修正 ──

  it('matches non-ASCII letters case-insensitively in chat titles and message text', async () => {
    const { tools, db: opened } = setup();
    seedUnicodeChat(opened);
    const targets = await call(tools, 'list_targets', { query: 'école' });
    expect((targets.targets as Array<{ chatId: string }>).map((row) => row.chatId)).toEqual([FAKE_UNICODE_CHAT]);
    const byTitle = await call(tools, 'query_target_messages', { conversationTitle: 'école fake' });
    expect(ids(byTitle)).toEqual(['m-u1']);
    const byTarget = await call(tools, 'query_target_messages', { target: 'école' });
    expect(ids(byTarget)).toEqual(['m-u1']);
    const byText = await call(tools, 'query_target_messages_by_time', { from: '2026-01-01', text: 'AT THE école' });
    expect(ids(byText)).toEqual(['m-u1']);
  });

  it('read_message_attachment verifies the stored file against the size and SHA-256 in the database', async () => {
    const { tools, attachmentsRoot, db: opened } = setup();
    const file = join(attachmentsRoot, ...ATT_READY_RELATIVE.split('/'));
    // 內容和 DB 的 SHA-256（大寫存放）相同 → available。
    expect(await call(tools, 'read_message_attachment', { attachmentId: ATT_READY })).toMatchObject({ available: true, reason: null });
    // 大小相同、內容被改過 → integrity。
    writeFileSync(file, FAKE_TAMPERED_BYTES);
    const tampered = await call(tools, 'read_message_attachment', { attachmentId: ATT_READY });
    expect(tampered).toEqual({
      attachmentId: ATT_READY, name: 'fake-image.png', kind: 'image', mimeType: 'image/png', sizeBytes: FAKE_FILE_BYTES.length,
      status: 'ready', available: false, relativePath: null, absolutePath: null, reason: 'read_attachment_integrity_failed',
    });
    // 內容正確但 DB 記錄的大小不同 → 同一個代碼。
    writeFileSync(file, FAKE_FILE_BYTES);
    opened.prepare('UPDATE attachments SET size_bytes = ? WHERE attachment_id = ?').run(FAKE_FILE_BYTES.length + 1, ATT_READY);
    expect(await call(tools, 'read_message_attachment', { attachmentId: ATT_READY }))
      .toMatchObject({ available: false, absolutePath: null, reason: 'read_attachment_integrity_failed' });
    // 檔案比記錄長 → 同一個代碼。
    opened.prepare('UPDATE attachments SET size_bytes = ? WHERE attachment_id = ?').run(FAKE_FILE_BYTES.length, ATT_READY);
    writeFileSync(file, Buffer.concat([FAKE_FILE_BYTES, Buffer.from('x')]));
    expect(await call(tools, 'read_message_attachment', { attachmentId: ATT_READY }))
      .toMatchObject({ available: false, reason: 'read_attachment_integrity_failed' });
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
      isVisible: (chatType) => chatType === 'direct',
      attachmentsRoot: root,
    }).map((tool) => [tool.definition.name, tool]));
    expect((await call(tools, 'list_targets', {})).targets).toEqual([
      { no: 1, chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', members: [] }]);
    expect(ids(await call(tools, 'query_target_messages_by_time', { from: '2026-01-01' }))).toEqual(['m-d1', 'm-d2']);
    expect(await errorOf(call(tools, 'read_message_attachment', { attachmentId: ATT_READY })))
      .toEqual({ code: 'SCOPE_DENIED', message: 'read_attachment_unavailable' });
  });
});
