// 來源：D:\LINEJS\packages\database\src\message-repository.ts 的 Attachment、ExternalAttachmentSource 型別、attachmentRawFields、
//   getAttachment、markAttachmentRecoveredFromLocal、getExternalAttachmentSource、markExternalAttachmentPreview、
//   upsertExternalAttachmentSource、listExternalCacheSweepCandidates、listRecentExternalThumbnailSources；
//   listNewExternalAttachments 來源：D:\LINEJS\apps\desktop\src\main\connected-facade.ts collectNewExternalAttachmentsLocally 的 SELECT（約第 3222–3236 行）
// （改寫成 SQLite 同步版；刪除：account_id（LineBridge 一台機器一個帳號）、line_accounts PRIMARY_ADMIN 條件、
//   download_* 租約欄位（migration-map 1.5 已刪除）。時間欄位存 ms 整數，回傳時轉回 LINEJS 的 ISO 字串。
//   改動 LINEJS 行為的地方以「LineBridge：」註解標出）
import type { DatabaseSync, SQLInputValue } from '../sqlite.js';

type ChatType = 'direct' | 'group' | 'room' | 'community' | 'thread';

/** LINEJS Attachment，去掉 accountId（LineBridge 沒有 account_id 欄位）。 */
export interface AttachmentRecord {
  attachmentId: string;
  externalAttachmentId: string;
  chatType: ChatType;
  chatId: string;
  messageId: string;
  /** Source message author read from the durable message row, never from a worker response. */
  senderId?: string;
  senderDisplayName?: string | null;
  kind: 'image' | 'video' | 'audio' | 'file';
  name: string | null;
  mimeType: string | null;
  status: 'queued' | 'downloading' | 'ready' | 'failed' | 'expired';
  relativePath: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  error: string | null;
  occurredAt: string;
  retryCount: number;
  retryAfter: string | null;
  createdAt: string;
  expiresAt: string | null;
  updatedAt: string;
  lineMessage: unknown;
  /** Native extension row envelope (raw.native) of an External Monitor message. Null for any other source. */
  nativeEnvelope: unknown;
  externalSource: boolean;
}

/** Source row of one External Monitor attachment (table external_attachment_sources). */
export type ExternalAttachmentSourceKind = 'saved' | 'original' | 'original_preview' | 'thumbnail';
export type ExternalAttachmentSourceStatus = 'ready' | 'thumb_ready' | 'not_cached' | 'hmac_failed' | 'key_missing' | 'format_invalid';
export interface ExternalAttachmentSource {
  attachmentId: string;
  /** Path of the official cache file, relative to the official cache root, with `/` separators. */
  originalCachePath: string | null;
  sourceKind: ExternalAttachmentSourceKind | null;
  sourceStatus: ExternalAttachmentSourceStatus;
  /** Managed path of the preview file (reduced original or thumbnail), or null. */
  thumbnailRelativePath: string | null;
  thumbnailSha256: string | null;
  checkedAt: string;
}

export interface ChangedMessageKey {
  chatType: string;
  chatId: string;
  messageId: string;
}

type DbRow = Record<string, unknown>;
const NOW_MS = `CAST(unixepoch('subsec') * 1000 AS INTEGER)`;
/** LINEJS getAttachment：`m.occurred_at < now() - interval '7 days'`。 */
const EXTERNAL_READ_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const EXTERNAL_PROVENANCE = `EXISTS (SELECT 1 FROM message_source_provenance p WHERE p.message_id = a.message_id AND p.origin = 'EXTERNAL_MONITOR')`;

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Unexpected database value');
  return value;
}
function textOrNull(value: unknown): string | null { return value === null || value === undefined ? null : text(value); }
function num(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  throw new Error('Unexpected database value');
}
function numOrNull(value: unknown): number | null { return value === null || value === undefined ? null : num(value); }
function iso(value: unknown): string { return new Date(num(value)).toISOString(); }
function isoOrNull(value: unknown): string | null { return value === null || value === undefined ? null : iso(value); }

/** Splits the stored `raw` of an attachment message into the worker message and the native envelope. */
export function attachmentRawFields(raw: Record<string, unknown>): { lineMessage: unknown; nativeEnvelope: unknown } {
  return { lineMessage: raw.message ?? raw, nativeEnvelope: raw.native ?? null };
}

/** LINEJS limit 的夾限：`Math.max(1, Math.min(500, Math.trunc(limit)))`。 */
function pageLimit(limit: number): number { return Math.max(1, Math.min(500, Math.trunc(limit))); }

export class AttachmentRepository {
  constructor(private readonly db: DatabaseSync) {}

  private get(sql: string, ...params: SQLInputValue[]): DbRow | undefined { return this.db.prepare(sql).get(...params) as DbRow | undefined; }
  private all(sql: string, ...params: SQLInputValue[]): DbRow[] { return this.db.prepare(sql).all(...params) as DbRow[]; }
  private run(sql: string, ...params: SQLInputValue[]): number { return Number(this.db.prepare(sql).run(...params).changes); }

  getAttachment(attachmentId: string): AttachmentRecord | null {
    const row = this.get(`SELECT a.attachment_id, a.external_attachment_id, a.chat_type, a.chat_id, a.message_id,
        m.sender_id, COALESCE(NULLIF(sender_contact.nickname, ''), NULLIF(sender_contact.display_name, '')) AS sender_display_name,
        a.kind, a.name, a.mime_type,
        CASE WHEN a.status <> 'ready' AND m.occurred_at < ${NOW_MS} - ${EXTERNAL_READ_EXPIRY_MS}
          AND ${EXTERNAL_PROVENANCE} THEN 'expired' ELSE a.status END AS status,
        a.relative_path, a.sha256, a.size_bytes, a.error,
        m.occurred_at, a.retry_count, a.retry_after, a.created_at, a.expires_at, a.updated_at, m.raw,
        ${EXTERNAL_PROVENANCE} AS external_source FROM attachments a JOIN messages m
        ON m.chat_type = a.chat_type AND m.chat_id = a.chat_id AND m.message_id = a.message_id
        LEFT JOIN line_contacts sender_contact ON sender_contact.mid = m.sender_id
        WHERE a.attachment_id = ?`, attachmentId);
    if (!row) return null;
    let parsed: unknown;
    try { parsed = JSON.parse(text(row.raw)); } catch { parsed = null; }
    const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    return { attachmentId: text(row.attachment_id), externalAttachmentId: text(row.external_attachment_id), chatType: text(row.chat_type) as ChatType,
      chatId: text(row.chat_id), messageId: text(row.message_id), senderId: text(row.sender_id), senderDisplayName: textOrNull(row.sender_display_name),
      kind: text(row.kind) as AttachmentRecord['kind'], name: textOrNull(row.name), mimeType: textOrNull(row.mime_type),
      status: text(row.status) as AttachmentRecord['status'], relativePath: textOrNull(row.relative_path), sha256: textOrNull(row.sha256),
      sizeBytes: numOrNull(row.size_bytes), error: textOrNull(row.error), occurredAt: iso(row.occurred_at), retryCount: num(row.retry_count),
      retryAfter: isoOrNull(row.retry_after), createdAt: iso(row.created_at), expiresAt: isoOrNull(row.expires_at), updatedAt: iso(row.updated_at),
      ...attachmentRawFields(raw), externalSource: num(row.external_source) === 1 };
  }

  /**
   * Marks a row ready after a file was copied from the local Downloads folder. No claim is needed: the file is already stored.
   * The read model shows an old External Monitor row as `expired` while the table still holds `queued`, so all three states pass.
   * A row that holds a download lease (`downloading`) or that is already `ready` does not change.
   */
  markAttachmentRecoveredFromLocal(input: { attachmentId: string; relativePath: string; sha256: string; sizeBytes: number; name?: string }): boolean {
    return this.run(
      `UPDATE attachments SET status = 'ready', relative_path = ?, sha256 = ?, size_bytes = ?, name = COALESCE(?, name), error = NULL, retry_after = NULL,
         updated_at = ${NOW_MS}
       WHERE attachment_id = ? AND status IN ('queued', 'failed', 'expired')`,
      input.relativePath, input.sha256, input.sizeBytes, input.name ?? null, input.attachmentId) === 1;
  }

  /** The source row of one attachment, or null when the collector has not checked it. */
  getExternalAttachmentSource(attachmentId: string): ExternalAttachmentSource | null {
    const row = this.get(`SELECT attachment_id, original_cache_path, source_kind, source_status, thumbnail_relative_path, thumbnail_sha256, checked_at
         FROM external_attachment_sources WHERE attachment_id = ?`, attachmentId);
    return row ? { attachmentId: text(row.attachment_id), originalCachePath: textOrNull(row.original_cache_path),
      sourceKind: textOrNull(row.source_kind) as ExternalAttachmentSourceKind | null, sourceStatus: text(row.source_status) as ExternalAttachmentSourceStatus,
      thumbnailRelativePath: textOrNull(row.thumbnail_relative_path), thumbnailSha256: textOrNull(row.thumbnail_sha256), checkedAt: iso(row.checked_at) } : null;
  }

  /** Writes the preview file of one attachment (status thumb_ready). It does not change `attachments`. */
  markExternalAttachmentPreview(input: { attachmentId: string; sourceKind: 'original_preview' | 'thumbnail'; relativePath: string; sha256: string }): void {
    this.run(
      `INSERT INTO external_attachment_sources(attachment_id, source_kind, source_status, thumbnail_relative_path, thumbnail_sha256, checked_at, updated_at)
       VALUES (?, ?, 'thumb_ready', ?, ?, ${NOW_MS}, ${NOW_MS})
       ON CONFLICT (attachment_id) DO UPDATE SET
         source_kind = excluded.source_kind, source_status = 'thumb_ready',
         thumbnail_relative_path = excluded.thumbnail_relative_path, thumbnail_sha256 = excluded.thumbnail_sha256,
         checked_at = ${NOW_MS}, updated_at = ${NOW_MS}`,
      input.attachmentId, input.sourceKind, input.relativePath, input.sha256);
  }

  /** Writes the source row of one attachment. A stored cache path stays when the input has no path. */
  upsertExternalAttachmentSource(input: { attachmentId: string; originalCachePath?: string | null;
    sourceKind: ExternalAttachmentSourceKind | null; sourceStatus: ExternalAttachmentSourceStatus; clearPreview?: boolean }): void {
    const clear = input.clearPreview === true ? 1 : 0;
    this.run(
      `INSERT INTO external_attachment_sources(attachment_id, original_cache_path, source_kind, source_status, checked_at, updated_at)
       VALUES (?, ?, ?, ?, ${NOW_MS}, ${NOW_MS})
       ON CONFLICT (attachment_id) DO UPDATE SET
         original_cache_path = COALESCE(excluded.original_cache_path, external_attachment_sources.original_cache_path),
         source_kind = excluded.source_kind, source_status = excluded.source_status, checked_at = ${NOW_MS}, updated_at = ${NOW_MS},
         thumbnail_relative_path = CASE WHEN ? = 1 THEN NULL ELSE external_attachment_sources.thumbnail_relative_path END,
         thumbnail_sha256 = CASE WHEN ? = 1 THEN NULL ELSE external_attachment_sources.thumbnail_sha256 END`,
      input.attachmentId, input.originalCachePath ?? null, input.sourceKind, input.sourceStatus, clear, clear);
  }

  /**
   * One page of External Monitor attachments that the local cache sweep can try: status queued, failed or expired.
   * The page is ordered by attachment id. Pass the last id of the previous page as `after`.
   * LineBridge：attachment_id 是應用層 randomUUID()（小寫），文字比較與 LINEJS 的 uuid 比較順序相同。
   * 〔補強〕已查過、本機沒有快取（source_status not_cached）的列不再列入；點擊與新訊息仍會再查。
   * 歷史附件多時，每次啟動重查全部會讓主程式忙到沒有回應。
   */
  listExternalCacheSweepCandidates(after: string | null, limit: number): string[] {
    return this.all(
      `SELECT a.attachment_id FROM attachments a
        WHERE a.status IN ('queued', 'failed', 'expired') AND a.kind IN ('image', 'video', 'audio', 'file')
          AND (? IS NULL OR a.attachment_id > ?)
          AND ${EXTERNAL_PROVENANCE}
          AND NOT EXISTS (SELECT 1 FROM external_attachment_sources s
            WHERE s.attachment_id = a.attachment_id AND s.source_status = 'not_cached')
        ORDER BY a.attachment_id LIMIT ?`,
      after, after, pageLimit(limit)).map((row) => text(row.attachment_id));
  }

  /**
   * The native envelopes (`raw.native`) of the newest External Monitor image and video attachments.
   * The caller reads `_contentInfo.thumbPath` in TypeScript. Newest message first.
   */
  listRecentExternalThumbnailSources(limit: number): unknown[] {
    return this.all(
      `SELECT json_extract(m.raw, '$.native') AS native FROM attachments a
         JOIN messages m ON m.chat_type = a.chat_type AND m.chat_id = a.chat_id AND m.message_id = a.message_id
        WHERE a.kind IN ('image', 'video') AND json_type(m.raw, '$.native') IS NOT NULL
          AND ${EXTERNAL_PROVENANCE}
        ORDER BY m.occurred_at DESC, a.attachment_id DESC LIMIT ?`,
      pageLimit(limit)).map((row) => {
      const native = textOrNull(row.native);
      return native === null ? null : JSON.parse(native) as unknown;
    });
  }

  /**
   * connected-facade collectNewExternalAttachmentsLocally 的選取：這次 commit 改變的訊息中，狀態 queued、
   * kind 為 image／video／audio／file、聊天類型為 direct／group／room／community、外部監控來源、且不早於 `maxAgeMs` 的附件。
   * LineBridge：`unnest($2,$3,$4)` 改成 json_each；line_accounts PRIMARY_ADMIN 條件刪除（只有一個帳號）。
   */
  listNewExternalAttachments(changed: readonly ChangedMessageKey[], maxAgeMs: number): string[] {
    if (changed.length === 0) return [];
    const keys = JSON.stringify(changed.map((row) => [row.chatType, row.chatId, row.messageId]));
    return this.all(
      `SELECT a.attachment_id FROM attachments a JOIN messages m ON m.chat_type = a.chat_type
           AND m.chat_id = a.chat_id AND m.message_id = a.message_id
         WHERE a.status = 'queued' AND a.kind IN ('image','video','audio','file') AND a.chat_type IN ('direct','group','room','community')
           AND EXISTS (SELECT 1 FROM json_each(?) k WHERE json_extract(k.value, '$[0]') = a.chat_type
             AND json_extract(k.value, '$[1]') = a.chat_id AND json_extract(k.value, '$[2]') = a.message_id)
           AND m.occurred_at >= ${NOW_MS} - ?
           AND ${EXTERNAL_PROVENANCE}`,
      keys, Math.trunc(maxAgeMs)).map((row) => text(row.attachment_id));
  }
}
