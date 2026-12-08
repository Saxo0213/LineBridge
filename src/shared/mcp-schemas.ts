// 來源：D:\LINEJS\packages\contracts\src\mcp.ts（只取 5 個讀取工具需要的部分：輸入 schema、輸出形狀、cursor、時間界線）
// 刪除（LineBridge 沒有）：
// - accountId、accountDisplayName（一台機器只有一個 LINE 帳號，沒有帳號範圍）。
// - list_targets 的 role: 'primary_admin'（沒有 Primary Admin 綁定）。
// - 記事本、相簿、Agent room、send、Codex、delete_files 等其他工具的 schema（F4〈工具〉不搬）。
// 其餘規則（長度上限、limit 夾限、cursor 格式、時間界線、+08:00 的日期解讀、kinds/excludeKinds 互斥）照搬不改。
import { z } from 'zod';
import { ChatTypeSchema } from './contracts/account.js';

/** 5 個讀取工具的名稱（F4〈工具〉）。 */
export const MCP_READ_TOOL_NAMES = ['list_targets', 'query_target_messages', 'query_target_messages_by_time', 'list_active_chats',
  'read_message_attachment'] as const;
export type McpReadToolName = typeof MCP_READ_TOOL_NAMES[number];

export const McpTargetMemberSchema = z.strictObject({
  memberId: z.string().min(1),
  displayName: z.string().nullable(),
});
export type McpTargetMember = z.infer<typeof McpTargetMemberSchema>;

export const McpTargetSummarySchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1),
  conversationTitle: z.string().nullable(),
  members: z.array(McpTargetMemberSchema),
});
export type McpTargetSummary = z.infer<typeof McpTargetSummarySchema>;

export const McpListedTargetSummarySchema = McpTargetSummarySchema.extend({
  no: z.number().int().positive(),
});
export type McpListedTargetSummary = z.infer<typeof McpListedTargetSummarySchema>;

export const McpMessageAttachmentSchema = z.strictObject({
  attachmentId: z.string().min(1),
  kind: z.enum(['image', 'video', 'audio', 'file']),
  name: z.string().nullable(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  status: z.enum(['queued', 'downloading', 'ready', 'failed', 'expired']),
});
export type McpMessageAttachment = z.infer<typeof McpMessageAttachmentSchema>;

export const McpMessageKindSchema = z.enum(['text', 'image', 'video', 'audio', 'file', 'sticker', 'contact', 'event', 'location', 'rich']);
export const McpMessageDirectionSchema = z.enum(['inbound', 'outbound']);

export const McpMessageRecordSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1),
  conversationTitle: z.string().nullable(),
  messageId: z.string().min(1),
  senderId: z.string().min(1),
  senderName: z.string().nullable(),
  direction: McpMessageDirectionSchema,
  kind: McpMessageKindSchema,
  text: z.string().nullable(),
  recalled: z.boolean(),
  recalledAt: z.iso.datetime({ offset: true }).nullable(),
  occurredAt: z.iso.datetime({ offset: true }),
  attachments: z.array(McpMessageAttachmentSchema),
});
export type McpMessageRecord = z.infer<typeof McpMessageRecordSchema>;

/** Date-only MCP time bounds are full days in Taiwan time (Asia/Taipei, fixed UTC+08:00, no DST). */
const MCP_DATE_ONLY_UTC_OFFSET = '+08:00';

export function normalizeMcpTimeBound(value: string, bound: 'from' | 'to'): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const dayStart = Date.parse(`${trimmed}T00:00:00.000Z`);
    if (!Number.isFinite(dayStart) || new Date(dayStart).toISOString().slice(0, 10) !== trimmed) return null;
    const parsed = Date.parse(`${trimmed}T${bound === 'from' ? '00:00:00.000' : '23:59:59.999'}${MCP_DATE_ONLY_UTC_OFFSET}`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  if (!z.iso.datetime({ offset: true }).safeParse(trimmed).success) {
    return null;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function hasTargetSelector(value: {
  target?: string | undefined;
  chatId?: string | undefined;
  conversationTitle?: string | undefined;
  senderId?: string | undefined;
  senderName?: string | undefined;
}): boolean {
  return Boolean(
    value.target?.trim() ||
      value.chatId?.trim() ||
      value.conversationTitle?.trim() ||
      value.senderId?.trim() ||
      value.senderName?.trim(),
  );
}

export const McpListTargetsInputSchema = z.strictObject({
  chatType: ChatTypeSchema.optional(),
  query: z.string().trim().max(256).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type McpListTargetsInput = z.infer<typeof McpListTargetsInputSchema>;

export const MCP_MESSAGE_PAGE_MAX = 200;
const MCP_MESSAGE_CURSOR_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const MCP_MESSAGE_CURSOR_HASH_PATTERN = /^[0-9a-f]{16}$/;

export interface McpMessageCursor {
  /** Microsecond UTC `occurred_at` of the last returned message: `YYYY-MM-DDTHH:MM:SS.ffffffZ`. */
  occurredAt: string;
  messageId: string;
  /** Short hash of the query shape (tool, selectors, text, time range) the cursor was issued for. */
  queryHash: string;
}

export function encodeMcpMessageCursor(cursor: McpMessageCursor): string {
  return btoa(JSON.stringify({ t: cursor.occurredAt, i: cursor.messageId, h: cursor.queryHash })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict decode: any malformed, non-canonical or out-of-format cursor returns null. */
export function decodeMcpMessageCursor(value: string): McpMessageCursor | null {
  if (value.length < 1 || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  let parsed: unknown;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    parsed = JSON.parse(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 3 || keys[0] !== 'h' || keys[1] !== 'i' || keys[2] !== 't') return null;
  const { t, i, h } = record;
  if (typeof t !== 'string' || typeof i !== 'string' || typeof h !== 'string') return null;
  if (!MCP_MESSAGE_CURSOR_TIME_PATTERN.test(t) || !MCP_MESSAGE_CURSOR_HASH_PATTERN.test(h) || i.length < 1 || i.length > 256) return null;
  const millis = Date.parse(`${t.slice(0, 23)}Z`);
  if (!Number.isFinite(millis) || new Date(millis).toISOString() !== `${t.slice(0, 23)}Z`) return null;
  const cursor = { occurredAt: t, messageId: i, queryHash: h };
  return encodeMcpMessageCursor(cursor) === value ? cursor : null;
}

const McpMessageCursorSchema = z.string().min(1).max(512).refine((value) => decodeMcpMessageCursor(value) !== null, { message: 'Invalid cursor.' });

export const McpMessagePageSchema = z.strictObject({
  returned: z.number().int().min(0).max(MCP_MESSAGE_PAGE_MAX),
  limit: z.number().int().min(1).max(MCP_MESSAGE_PAGE_MAX),
  hasMore: z.boolean(),
  nextCursor: z.string().min(1).max(512).nullable(),
});

const TargetSelectorBaseSchema = z.strictObject({
  target: z.string().trim().min(1).max(256).optional(),
  chatType: ChatTypeSchema.optional(),
  chatId: z.string().trim().min(1).max(256).optional(),
  conversationTitle: z.string().trim().min(1).max(256).optional(),
  senderId: z.string().trim().min(1).max(256).optional(),
  senderName: z.string().trim().min(1).max(256).optional(),
  text: z.string().trim().max(512).optional(),
  /** Values above the page size are clamped to MCP_MESSAGE_PAGE_MAX instead of rejected; use cursor to read further. */
  limit: z.number().int().min(1).transform((value) => Math.min(value, MCP_MESSAGE_PAGE_MAX)).optional(),
  cursor: McpMessageCursorSchema.optional(),
});

export const McpQueryTargetMessagesInputSchema = TargetSelectorBaseSchema.superRefine((value, ctx) => {
  if (!hasTargetSelector(value)) {
    ctx.addIssue({
      code: 'custom',
      message: 'At least one target selector (target, chatId, conversationTitle, senderId, or senderName) is required.',
    });
  }
});
export type McpQueryTargetMessagesInput = z.infer<typeof McpQueryTargetMessagesInputSchema>;

/** Fields shared by query_target_messages_by_time and list_active_chats; the SQL for them is shared in the database package. */
const McpMessageFilterFields = {
  excludeChatIds: z.array(z.string().trim().min(1).max(256)).max(100).optional(),
  direction: McpMessageDirectionSchema.optional(),
  kinds: z.array(McpMessageKindSchema).min(1).max(10).optional(),
  excludeKinds: z.array(McpMessageKindSchema).min(1).max(10).optional(),
};

function addMessageFilterIssues(value: { kinds?: unknown; excludeKinds?: unknown }, ctx: z.RefinementCtx): void {
  if (value.kinds !== undefined && value.excludeKinds !== undefined) {
    ctx.addIssue({ code: 'custom', message: 'kinds and excludeKinds cannot be used together.' });
  }
}

function addTimeRangeIssues(value: { from?: string | undefined; to?: string | undefined }, ctx: z.RefinementCtx): void {
  const normalizedFrom = value.from ? normalizeMcpTimeBound(value.from, 'from') : null;
  if (value.from && !normalizedFrom) {
    ctx.addIssue({
      code: 'custom',
      message: 'Invalid from timestamp; expected ISO-8601 datetime with offset or YYYY-MM-DD.',
    });
  }
  const normalizedTo = value.to ? normalizeMcpTimeBound(value.to, 'to') : null;
  if (value.to && !normalizedTo) {
    ctx.addIssue({
      code: 'custom',
      message: 'Invalid to timestamp; expected ISO-8601 datetime with offset or YYYY-MM-DD.',
    });
  }
  if (normalizedFrom && normalizedTo && Date.parse(normalizedFrom) > Date.parse(normalizedTo)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Invalid time range: from must be less than or equal to to.',
    });
  }
}

export const McpQueryTargetMessagesByTimeInputSchema = TargetSelectorBaseSchema.extend({
  from: z.string().trim().min(1).max(64).optional(),
  to: z.string().trim().min(1).max(64).optional(),
  ...McpMessageFilterFields,
}).superRefine((value, ctx) => {
  if (!hasTargetSelector(value) && !value.from) {
    ctx.addIssue({
      code: 'custom',
      message: 'from is required when no target selector (target, chatId, conversationTitle, senderId, or senderName) is given.',
    });
  }
  if (!value.from && !value.to) {
    ctx.addIssue({
      code: 'custom',
      message: 'At least one time bound (from or to) is required for query_target_messages_by_time.',
    });
    return;
  }
  addTimeRangeIssues(value, ctx);
  addMessageFilterIssues(value, ctx);
});
export type McpQueryTargetMessagesByTimeInput = z.infer<typeof McpQueryTargetMessagesByTimeInputSchema>;

export const MCP_ACTIVE_CHATS_DEFAULT_LIMIT = 200;
export const MCP_ACTIVE_CHATS_MAX_LIMIT = 500;

export const McpListActiveChatsInputSchema = z.strictObject({
  from: z.string().trim().min(1).max(64),
  to: z.string().trim().min(1).max(64).optional(),
  chatType: ChatTypeSchema.optional(),
  ...McpMessageFilterFields,
  /** Values above the maximum are clamped to MCP_ACTIVE_CHATS_MAX_LIMIT instead of rejected. */
  limit: z.number().int().min(1).transform((value) => Math.min(value, MCP_ACTIVE_CHATS_MAX_LIMIT)).optional(),
}).superRefine((value, ctx) => {
  addTimeRangeIssues(value, ctx);
  addMessageFilterIssues(value, ctx);
});
export type McpListActiveChatsInput = z.infer<typeof McpListActiveChatsInputSchema>;

export const McpActiveChatSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1),
  conversationTitle: z.string().nullable(),
  messageCount: z.number().int().positive(),
  senderCount: z.number().int().positive(),
  lastMessageAt: z.iso.datetime({ offset: true }),
});
export type McpActiveChat = z.infer<typeof McpActiveChatSchema>;

export const McpReadMessageAttachmentInputSchema = z.strictObject({ attachmentId: z.string().min(1).max(128) });
export type McpReadMessageAttachmentInput = z.infer<typeof McpReadMessageAttachmentInputSchema>;

export const McpReadMessageAttachmentOutputSchema = z.strictObject({
  attachmentId: z.string().min(1),
  name: z.string().nullable(),
  kind: McpMessageAttachmentSchema.shape.kind,
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  status: McpMessageAttachmentSchema.shape.status,
  /** True when a verified local copy exists at absolutePath. */
  available: z.boolean(),
  /** LineBridge：附件存放目錄（attachments）底下的相對路徑，以 `/` 分隔（LINEJS 是 job workspace 底下的相對路徑）。 */
  relativePath: z.string().min(1).nullable(),
  absolutePath: z.string().min(1).nullable(),
  /** LineBridge：available 為 false 時是錯誤代碼（ARCHITECTURE〈錯誤代碼〉；LINEJS 是英文短句）。 */
  reason: z.string().min(1).max(500).nullable(),
});
export type McpReadMessageAttachmentOutput = z.infer<typeof McpReadMessageAttachmentOutputSchema>;

export const McpReadToolOutputUnionSchema = z.discriminatedUnion('toolName', [
  z.strictObject({
    toolName: z.literal('list_targets'),
    targets: z.array(McpListedTargetSummarySchema),
  }),
  z.strictObject({
    toolName: z.literal('query_target_messages'),
    messages: z.array(McpMessageRecordSchema),
    hasMore: z.boolean(),
    nextCursor: z.string().min(1).max(512).nullable(),
    page: McpMessagePageSchema,
  }),
  z.strictObject({
    toolName: z.literal('query_target_messages_by_time'),
    messages: z.array(McpMessageRecordSchema),
    hasMore: z.boolean(),
    nextCursor: z.string().min(1).max(512).nullable(),
    page: McpMessagePageSchema,
    from: z.iso.datetime({ offset: true }).nullable(),
    to: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.strictObject({
    toolName: z.literal('list_active_chats'),
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }).nullable(),
    chats: z.array(McpActiveChatSchema).max(MCP_ACTIVE_CHATS_MAX_LIMIT),
    truncated: z.boolean(),
  }),
]);
export type McpReadToolOutputUnion = z.infer<typeof McpReadToolOutputUnionSchema>;
