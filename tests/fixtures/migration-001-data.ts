// migration-001 測試的假資料：預期的資料表清單、假聊天室／訊息／附件／送出紀錄，以及預期的查詢結果與錯誤。不含任何真實使用者資料。

/** 001_init.sql 應建出的全部資料表（依名稱排序）。 */
export const EXPECTED_TABLES = [
  'attachments', 'conversation_members', 'conversations', 'external_attachment_sources',
  'external_source_batches', 'external_source_checkpoints', 'external_source_conflicts',
  'external_source_observations', 'line_contacts', 'message_revisions', 'message_source_provenance',
  'messages', 'meta', 'native_source_catalog_records', 'pending_sends', 'permissions', 'send_log', 'settings',
];

/** 假聊天室與假訊息（seedMessage 寫入）。 */
export const FAKE_MIGRATION_CHAT = { chatType: 'group', chatId: 'c1' } as const;
export const FAKE_MIGRATION_MESSAGE = {
  messageId: 'm1', eventId: 'e1', senderId: 'u1', kind: 'text', ingestionSource: 'history', occurredAt: 1, raw: '{}',
} as const;

/** 假附件（掛在 FAKE_MIGRATION_MESSAGE 上）。 */
export const FAKE_MIGRATION_ATTACHMENT = { attachmentId: 'a1', externalAttachmentId: 'x1', kind: 'image' } as const;

/** 假訊息修訂（同一個 digest 寫兩次）。 */
export const FAKE_MIGRATION_REVISION = { revisionIds: ['r1', 'r2'], reason: 'edit', digest: 'd1' } as const;

export type FakeSendLogRow = { id?: number | null; text?: string; requestedAt: number; state: string };

/** send_log append-only：第一筆、被擋下的 UPDATE 值與預期剩下的資料。 */
export const SEND_LOG_APPEND_ONLY_CASE = {
  row: { text: 'x', requestedAt: 1, state: 'queued' } satisfies FakeSendLogRow,
  blockedState: 'sent',
  expectedStates: [{ state: 'queued' }],
} as const;

/** send_log 不能用 REPLACE／UPSERT 覆蓋。 */
export const SEND_LOG_OVERWRITE_CASE = {
  original: { text: 'original', requestedAt: 1, state: 'queued' } satisfies FakeSendLogRow,
  replacement: { id: 1, text: 'replacement', requestedAt: 2, state: 'sent' } satisfies FakeSendLogRow,
  second: { text: 'second', requestedAt: 3, state: 'queued' } satisfies FakeSendLogRow,
  expectedRows: [
    { id: 1, text: 'original', requested_at: 1, state: 'queued' },
    { id: 2, text: 'second', requested_at: 3, state: 'queued' },
  ],
} as const;

/** send_log 的 id 必須 > 0。 */
export const SEND_LOG_ID_CASE = {
  invalidIds: [-1, 0],
  invalidRow: { requestedAt: 1, state: 'queued' } satisfies FakeSendLogRow,
  omittedId: { requestedAt: 2, state: 'queued' } satisfies FakeSendLogRow,
  nullId: { id: null, requestedAt: 3, state: 'queued' } satisfies FakeSendLogRow,
  expectedRows: [
    { id: 1, requested_at: 2 },
    { id: 2, requested_at: 3 },
  ],
} as const;

/** meta 的 TEXT 主鍵拒絕 NULL 時寫入的假值。 */
export const NULL_KEY_META_VALUE = '1';

/** recalled_at trigger：依序寫入的 content。 */
export const RECALLED_AT_CASE = {
  initial: '{"type":"text"}',
  editedText: '{"type":"text","v":2}',
  unsent: '{"type":"unsent"}',
  stillUnsent: '{"type":"unsent","x":1}',
  attemptedRecalledAt: 5,
  backToText: '{"type":"text"}',
} as const;

/** recalled_at 填入的值是 ms 整數。 */
export const EXPECTED_RECALLED_AT_TYPE = 'number';
/** 附件與 revision 的案例：訊息沒有 content。 */
export const FAKE_NO_CONTENT = null;
/** foreign_key_check 與 account_id 欄位查詢沒有任何列。 */
export const EXPECTED_NO_ROWS: readonly unknown[] = [];

/** 預期的錯誤訊息。 */
export const EXPECTED_MIGRATION_ERRORS = {
  appendOnly: /append-only/,
  check: /CHECK/,
  notNull: /NOT NULL/,
  foreignKey: /FOREIGN KEY/,
  unique: /UNIQUE/,
} as const;
