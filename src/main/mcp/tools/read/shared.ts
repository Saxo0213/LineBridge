// 讀取工具共用的部分。
// 照搬：D:\LINEJS\apps\desktop\src\main\services\mcp\tools\shared.ts 的 redactMcpSensitiveText、redactMessages、pickMessageShape、
//   pickMessageFilterShape、messageFilterArgs、queryMessagePage、numberMcpTargets（規則不改）。
//   刪除：accountId（pickMessageShape 的 `a` 鍵、numberMcpTargets 的帳號排序；LineBridge 沒有帳號範圍）、formatValidationIssues、
//   isPlainObject（LineBridge 失敗只回代碼，ARCHITECTURE〈錯誤代碼〉）。
// LineBridge 新寫：
// - READ_TOOL_ERROR_CODES：讀取工具的錯誤代碼；失敗時 McpDomainError 的 message 是代碼，不是自由文字。
// - 結果過濾：工具不 import permissions、不做權限判斷（F4〈分工〉、F5〈分工〉），只用注入的中立判斷式 `isVisible` 留下列。
//   系統（src/main/index.ts）用 permissions 組出這個判斷式（hidden 的聊天室回 false）。
//   過濾後不足一頁時再往下查，讓頁面、hasMore、cursor 和「被濾掉的列不存在」時相同，cursor 也不會指向被濾掉的訊息。
//   已知限制：補查沒有次數上限；被濾掉的列很多時會一直往下查到湊滿或沒有資料（不截斷，避免回報錯誤的 hasMore）。
import { createHash } from 'node:crypto';
import type { MessageQueryStore, TargetMessageQuery, TargetMessageRow } from '../../../db/index.js';
import { decodeMcpMessageCursor, encodeMcpMessageCursor, McpMessageKindSchema, type McpMessageRecord } from '../../../../shared/mcp-schemas.js';
import { McpDomainError } from '../../contracts.js';

/**
 * 讀取工具的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - 拋出（JSON-RPC error 的 message）：`read_invalid_input`、`read_invalid_cursor`、`read_cursor_mismatch`、`read_invalid_time`
 *   （400，INVALID_INPUT）；`read_attachment_unavailable`（403，SCOPE_DENIED：附件不存在或屬於 hidden 聊天室，兩者無法分辨）。
 * - read_message_attachment 的 `reason`（available: false）：`read_attachment_queued`、`read_attachment_downloading`、
 *   `read_attachment_failed`、`read_attachment_expired`（附件狀態）、`read_attachment_missing`（存放的檔案不在）、
 *   `read_attachment_integrity_failed`（檔案的大小或 SHA-256 和 DB 記錄不同）。
 */
export const READ_TOOL_ERROR_CODES = [
  'read_invalid_input',
  'read_invalid_cursor',
  'read_cursor_mismatch',
  'read_invalid_time',
  'read_attachment_unavailable',
  'read_attachment_queued',
  'read_attachment_downloading',
  'read_attachment_failed',
  'read_attachment_expired',
  'read_attachment_missing',
  'read_attachment_integrity_failed',
] as const;
export type ReadToolErrorCode = typeof READ_TOOL_ERROR_CODES[number];

/** 這個聊天室的資料可以出現在讀取結果嗎；由 src/main/index.ts 注入（工具不知道判斷的依據）。 */
export type ChatVisibility = (chatType: string, chatId: string) => boolean;

/** 讀取工具的查詢依賴（db 的 MessageQueryStore）與結果過濾的判斷式。 */
export interface ReadToolQueryDeps {
  queries: MessageQueryStore;
  isVisible: ChatVisibility;
}

/** 只留下判斷式回 true 的聊天室的列。 */
function keepVisible<T extends { chatType: string; chatId: string }>(items: readonly T[], isVisible: ChatVisibility): T[] {
  return items.filter((item) => isVisible(item.chatType, item.chatId));
}

export function invalidInput(code: Extract<ReadToolErrorCode, `read_invalid_${string}` | 'read_cursor_mismatch'>): McpDomainError {
  return new McpDomainError('INVALID_INPUT', code);
}

/** 解析工具參數；失敗時只回代碼（LINEJS 回 zod 的訊息文字）。 */
export function parseArguments<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  args: Record<string, unknown>): T {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw invalidInput('read_invalid_input');
  return parsed.data;
}

export function redactMcpSensitiveText(value: string | null): string | null {
  if (value === null) return null;
  return value
    .replace(/(authorization\s*["']?\s*[:=]\s*["']?)(?:bearer|basic)\s+[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(
      /(["']?\b[A-Z0-9_]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|secret|password|token|certificate|credential)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}]+)/gi,
      '$1[REDACTED]',
    )
    .replace(/\bla_mcp_[A-Za-z0-9_-]{43}\b/g, '[REDACTED]')
    .replace(/\bsk-[a-zA-Z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED]')
    .replace(/(\b(?:postgres(?:ql)?|https?):\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/\bLW-[A-HJ-NP-Z2-9]{8}\b/g, '[REDACTED_VERIFICATION_CODE]')
    .replace(/\bRA-[A-Za-z0-9_-]+/g, '[REDACTED]');
}

export function redactMessages(messages: readonly McpMessageRecord[]): McpMessageRecord[] {
  return messages.map((message) => ({
    ...message,
    text: redactMcpSensitiveText(message.text),
  }));
}

export function pickMessageShape(args: { target?: string | undefined; chatType?: string | undefined; chatId?: string | undefined; conversationTitle?: string | undefined; senderId?: string | undefined; senderName?: string | undefined; text?: string | undefined }): Record<string, unknown> {
  return { t: args.target ?? null, ct: args.chatType ?? null, c: args.chatId ?? null, ti: args.conversationTitle ?? null, si: args.senderId ?? null, sn: args.senderName ?? null, x: args.text ?? null };
}

/** Cursor shape of the by-time filters; absent filters add no key, so a cursor from an unfiltered query keeps its hash. */
export function pickMessageFilterShape(args: { excludeChatIds?: readonly string[] | undefined; direction?: string | undefined; kinds?: readonly string[] | undefined; excludeKinds?: readonly string[] | undefined }): Record<string, unknown> {
  const sorted = (values: readonly string[] | undefined) => (values && values.length > 0 ? [...new Set(values)].sort() : null);
  const excludeChatIds = sorted(args.excludeChatIds);
  const kinds = sorted(args.kinds);
  const excludeKinds = sorted(args.excludeKinds);
  return {
    ...(excludeChatIds ? { xc: excludeChatIds } : {}),
    ...(args.direction ? { d: args.direction } : {}),
    ...(kinds ? { k: kinds } : {}),
    ...(excludeKinds ? { xk: excludeKinds } : {}),
  };
}

/** Message query filters of the by-time tools in the form the repository takes. */
export function messageFilterArgs(args: { excludeChatIds?: string[] | undefined; direction?: 'inbound' | 'outbound' | undefined; kinds?: McpMessageRecord['kind'][] | undefined; excludeKinds?: McpMessageRecord['kind'][] | undefined }) {
  return {
    ...(args.excludeChatIds ? { excludeChatIds: args.excludeChatIds } : {}),
    ...(args.direction ? { direction: args.direction } : {}),
    ...(args.kinds ? { kinds: args.kinds } : {}),
    ...(args.excludeKinds ? { excludeKinds: args.excludeKinds } : {}),
  };
}

export type MessageQueryBase = Omit<TargetMessageQuery, 'limit' | 'order' | 'after'>;

export interface MessagePage {
  messages: McpMessageRecord[];
  hasMore: boolean;
  nextCursor: string | null;
  page: { returned: number; limit: number; hasMore: boolean; nextCursor: string | null };
}

/** 只留下判斷式回 true 的聊天室的訊息列。 */
function visibleRows(rows: readonly TargetMessageRow[], isVisible: ChatVisibility): TargetMessageRow[] {
  return rows.filter((row) => isVisible(row.record.chatType, row.record.chatId));
}

/** One keyset page of archived messages; the cursor is bound to the query shape so it cannot be replayed on another query. */
export function queryMessagePage(
  deps: ReadToolQueryDeps,
  base: MessageQueryBase,
  args: { cursor?: string | undefined; limit?: number | undefined },
  shape: Record<string, unknown>,
  order: 'asc' | 'desc',
): MessagePage {
  const queryHash = createHash('sha256').update(JSON.stringify(shape)).digest('hex').slice(0, 16);
  let after: { occurredAt: string; messageId: string } | undefined;
  if (args.cursor !== undefined) {
    const decoded = decodeMcpMessageCursor(args.cursor);
    if (!decoded) throw invalidInput('read_invalid_cursor');
    if (decoded.queryHash !== queryHash) throw invalidInput('read_cursor_mismatch');
    after = { occurredAt: decoded.occurredAt, messageId: decoded.messageId };
  }
  const limit = Math.max(1, Math.min(200, args.limit ?? 50));
  // LINEJS queryTargetMessagePage：多查一列判斷 hasMore。LineBridge：過濾後不足 limit + 1 列且還有資料時，從最後一列往下再查。
  const visible: TargetMessageRow[] = [];
  let position = after;
  for (;;) {
    const rows = deps.queries.queryTargetMessageRows({ ...base, limit: limit + 1, order, ...(position ? { after: position } : {}) });
    visible.push(...visibleRows(rows, deps.isVisible));
    const last = rows[rows.length - 1];
    if (visible.length > limit || rows.length <= limit || !last) break;
    position = last.key;
  }
  const hasMore = visible.length > limit;
  const page = hasMore ? visible.slice(0, limit) : visible;
  const lastKey = hasMore ? page[page.length - 1]?.key ?? null : null;
  const messages = redactMessages(page.map((row) => row.record));
  const nextCursor = lastKey ? encodeMcpMessageCursor({ ...lastKey, queryHash }) : null;
  return { messages, hasMore: nextCursor !== null, nextCursor, page: { returned: messages.length, limit, hasMore: nextCursor !== null, nextCursor } };
}

/**
 * LineBridge 新寫：分批讀取（offset、count），用 isVisible 過濾後收集到 `need` 列或沒有資料為止。
 * 結果和「被濾掉的列不存在時查 need 列」相同。
 */
export function collectVisible<T extends { chatType: string; chatId: string }>(
  fetch: (offset: number, count: number) => T[],
  count: number,
  need: number,
  isVisible: ChatVisibility,
): T[] {
  const out: T[] = [];
  let offset = 0;
  for (;;) {
    const rows = fetch(offset, count);
    out.push(...keepVisible(rows, isVisible));
    offset += rows.length;
    if (out.length >= need || rows.length < count) break;
  }
  return out.slice(0, need);
}

// ── 照搬 D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\archive.ts 的共用定義 ──

/** Added to the descriptions of the two message query tools. */
export const EVENT_ROW_GUIDANCE = ' An event row has `kind: "event"`. `text` of an event row is the system line, for example a join or a removal by an admin. The sender of a removal event is the admin who removed the member. The `target`, `senderId` and `senderName` filters also return the events that name the member as joiner, actor or target. `recalled: true` also marks a message that the official LINE client removed, for example after an admin removed the member. Before you say that the sender recalled a message: check the event rows near that time.';

export const MESSAGE_FILTER_JSON_PROPERTIES = {
  excludeChatIds: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 256 }, description: 'Skips the messages of these chats (`chatId` values, exact match).' },
  direction: { type: 'string', enum: ['inbound', 'outbound'], description: '`inbound` keeps only received messages. `outbound` keeps only messages that the account sent.' },
  kinds: { type: 'array', minItems: 1, items: { type: 'string', enum: McpMessageKindSchema.options }, description: 'Keeps only these message kinds. Give `kinds` or `excludeKinds`, not both.' },
  excludeKinds: { type: 'array', minItems: 1, items: { type: 'string', enum: McpMessageKindSchema.options }, description: 'Drops these message kinds. Give `kinds` or `excludeKinds`, not both.' },
} as const;

export function numberMcpTargets<T extends {
  chatType: string;
  chatId: string;
  conversationTitle: string | null;
}>(listedTargets: readonly T[]): Array<T & { no: number }> {
  const chatTypeOrder: Record<string, number> = { community: 0, group: 0, room: 1, direct: 2 };
  return [...listedTargets]
    .sort((a, b) =>
      (chatTypeOrder[a.chatType] ?? 3) - (chatTypeOrder[b.chatType] ?? 3) ||
      (a.conversationTitle ?? '').localeCompare(b.conversationTitle ?? '') ||
      a.chatId.localeCompare(b.chatId) ||
      a.chatType.localeCompare(b.chatType),
    )
    .map((target, index) => ({ ...target, no: index + 1 }));
}
