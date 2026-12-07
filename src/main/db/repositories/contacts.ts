// 來源：D:\LINEJS\packages\database\src\name-resolution.ts（只取 upsertLineContacts 與 LineContactInput，改寫成 SQLite）
// 讀取用的名稱 SQL 片段（SENDER_NAME_SQL 等）不在這裡，讀取端的任務再搬。
import type { DatabaseSync } from '../sqlite.js';
import { normalizeNativePicturePath } from '../../../shared/contracts/native-source.js';

export interface LineContactInput {
  mid: string;
  displayName: string | null;
  /** undefined = the source did not say (keep the stored nickname); null = the source says there is none. */
  nickname?: string | null | undefined;
  nativeType?: number | null | undefined;
  nativeStatus?: number | null | undefined;
  picturePath?: string | null | undefined;
}

const MAX_CONTACT_NAME = 256;
const MAX_MID = 512;

function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) return null;
  return value.length <= MAX_CONTACT_NAME ? value : value.slice(0, MAX_CONTACT_NAME);
}

interface ContactRow {
  mid: string;
  display_name: string | null;
  nickname: string | null;
  nickname_set: boolean;
  picture_path: string | null;
  native_type: number | null;
  native_status: number | null;
}

/**
 * Upserts a bounded batch of contacts and returns how many rows changed. Caller owns the transaction.
 * A known name is never blanked by a response that did not carry it; a nickname is cleared
 * only when the source states there is none (nickname set with a null value).
 */
export function upsertLineContacts(db: DatabaseSync, contacts: readonly LineContactInput[]): number {
  const unique = new Map<string, ContactRow>();
  for (const contact of contacts) {
    if (typeof contact.mid !== 'string' || contact.mid.length === 0 || contact.mid.length > MAX_MID || contact.mid.includes('\0')) continue;
    unique.set(contact.mid, { mid: contact.mid, display_name: cleanName(contact.displayName), nickname: cleanName(contact.nickname), nickname_set: contact.nickname !== undefined,
      picture_path: normalizeNativePicturePath(contact.picturePath),
      native_type: typeof contact.nativeType === 'number' && Number.isSafeInteger(contact.nativeType) ? contact.nativeType : null,
      native_status: typeof contact.nativeStatus === 'number' && Number.isSafeInteger(contact.nativeStatus) ? contact.nativeStatus : null });
  }
  if (unique.size === 0) return 0;
  const insert = db.prepare(`INSERT INTO line_contacts (mid, display_name, nickname, native_type, native_status, picture_path)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (mid) DO NOTHING`);
  // 等同 LINEJS 的 UPDATE ... FROM jsonb_to_recordset：IS DISTINCT FROM 改成 IS NOT。
  const update = db.prepare(`UPDATE line_contacts SET
      display_name = COALESCE(:display_name, display_name),
      nickname = CASE WHEN :nickname_set THEN :nickname ELSE nickname END,
      picture_path = COALESCE(:picture_path, picture_path),
      native_type = COALESCE(:native_type, native_type), native_status = COALESCE(:native_status, native_status),
      updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
    WHERE mid = :mid AND (
      display_name IS NOT COALESCE(:display_name, display_name)
      OR nickname IS NOT CASE WHEN :nickname_set THEN :nickname ELSE nickname END
      OR native_type IS NOT COALESCE(:native_type, native_type)
      OR native_status IS NOT COALESCE(:native_status, native_status)
      OR picture_path IS NOT COALESCE(:picture_path, picture_path))`);
  let changed = 0;
  // LINEJS 先整批 INSERT 再整批 UPDATE；剛插入的列與輸入相同，不會再被 UPDATE 計數，逐列處理結果相同。
  for (const row of unique.values()) {
    const inserted = insert.run(row.mid, row.display_name, row.nickname, row.native_type, row.native_status, row.picture_path);
    if (Number(inserted.changes) > 0) { changed++; continue; }
    const updated = update.run({ mid: row.mid, display_name: row.display_name, nickname: row.nickname, nickname_set: row.nickname_set ? 1 : 0,
      picture_path: row.picture_path, native_type: row.native_type, native_status: row.native_status });
    changed += Number(updated.changes);
  }
  return changed;
}
