// T2.6 驗收用：一則訊息在 messages、message_revisions、attachments、external_attachment_sources 的狀態（LineBridge 新增，只讀）。
// 呼叫端只把結果輸出到本機終端機，不寫入任何檔案（M2.md T2.6）。
import type { DatabaseSync } from '../sqlite.js';

export interface MessageInspection {
  message: Record<string, unknown> | null;
  revisions: Record<string, unknown>[];
  attachments: Record<string, unknown>[];
  attachmentSources: Record<string, unknown>[];
}

/** 時間欄位（ms 整數）轉成 ISO 字串；BigInt 轉成字串，方便輸出 JSON。 */
function plain(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if ((key.endsWith('_at') || key === 'expires_at' || key === 'retry_after') && (typeof value === 'bigint' || typeof value === 'number')) {
      out[key] = new Date(Number(value)).toISOString();
    } else {
      out[key] = typeof value === 'bigint' ? value.toString() : value;
    }
  }
  return out;
}

export function inspectMessage(db: DatabaseSync, messageId: string): MessageInspection {
  const message = db.prepare(`SELECT message_id, chat_type, chat_id, sender_id, kind, text_content, content, occurred_at,
      recalled_at, created_at FROM messages WHERE message_id = ?`).get(messageId) as Record<string, unknown> | undefined;
  const revisions = db.prepare(`SELECT revision_id, reason, text_content, content, digest, revised_at FROM message_revisions
      WHERE message_id = ? ORDER BY revised_at, revision_id`).all(messageId) as Record<string, unknown>[];
  const attachments = db.prepare(`SELECT attachment_id, kind, name, mime_type, size_bytes, status, relative_path, sha256, error,
      created_at, updated_at FROM attachments WHERE message_id = ? ORDER BY attachment_id`).all(messageId) as Record<string, unknown>[];
  const attachmentSources = db.prepare(`SELECT s.attachment_id, s.source_kind, s.source_status, s.thumbnail_relative_path, s.checked_at
      FROM external_attachment_sources s JOIN attachments a ON a.attachment_id = s.attachment_id
      WHERE a.message_id = ? ORDER BY s.attachment_id`).all(messageId) as Record<string, unknown>[];
  return { message: message ? plain(message) : null, revisions: revisions.map(plain), attachments: attachments.map(plain),
    attachmentSources: attachmentSources.map(plain) };
}
