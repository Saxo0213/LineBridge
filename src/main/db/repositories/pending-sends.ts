// F5 pending_sends 表：confirm 等級的待核准送出（F2〈LineBridge 自有表〉）。LineBridge 新寫，不參考 LINEJS（F5 開頭）。
// 狀態只能從 pending 改成 approved、rejected、expired 其中一個，而且只改一次（decide 只更新 state = 'pending' 的列）。
import type { DatabaseSync } from '../sqlite.js';

/** pending_sends repository 的錯誤代碼（拋出的 Error message）。`pending_send_invalid_state`：decide 的狀態不是 approved／rejected／expired。 */
export const PENDING_SEND_STORE_ERROR_CODES = ['pending_send_invalid_state'] as const;

/** pending_sends.state（和 001_init.sql 的 CHECK 一致）。 */
export const PENDING_SEND_STATES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type PendingSendState = typeof PENDING_SEND_STATES[number];
export type PendingSendDecision = Exclude<PendingSendState, 'pending'>;

export interface PendingSendRecord {
  id: string;
  chatType: string;
  chatId: string;
  /** 要送出的項目（JSON 字串，內容由核准元件決定）。 */
  itemsJson: string;
  requestedAt: number;
  state: PendingSendState;
  decidedAt: number | null;
}

interface PendingSendRow {
  id: string;
  chat_type: string;
  chat_id: string;
  items_json: string;
  requested_at: number | bigint;
  state: string;
  decided_at: number | bigint | null;
}

function isPendingSendState(value: unknown): value is PendingSendState {
  return typeof value === 'string' && (PENDING_SEND_STATES as readonly string[]).includes(value);
}

function toRecord(row: PendingSendRow): PendingSendRecord | null {
  if (!isPendingSendState(row.state)) return null;
  return { id: row.id, chatType: row.chat_type, chatId: row.chat_id, itemsJson: row.items_json, requestedAt: Number(row.requested_at),
    state: row.state, decidedAt: row.decided_at === null ? null : Number(row.decided_at) };
}

const COLUMNS = 'id, chat_type, chat_id, items_json, requested_at, state, decided_at';

export class PendingSendRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** 新增一筆 pending。 */
  create(entry: { id: string; chatType: string; chatId: string; itemsJson: string; requestedAt: number }): void {
    this.db.prepare('INSERT INTO pending_sends(id, chat_type, chat_id, items_json, requested_at) VALUES (?, ?, ?, ?, ?)')
      .run(entry.id, entry.chatType, entry.chatId, entry.itemsJson, entry.requestedAt);
  }

  /** 把還是 pending 的那一筆改成 `state`；回傳有沒有改到（已經決定過或不存在時為 false）。 */
  decide(id: string, state: PendingSendDecision, decidedAt: number): boolean {
    if (!isPendingSendState(state) || (state as PendingSendState) === 'pending') throw new Error('pending_send_invalid_state');
    const result = this.db.prepare("UPDATE pending_sends SET state = ?, decided_at = ? WHERE id = ? AND state = 'pending'")
      .run(state, decidedAt, id);
    return Number(result.changes) === 1;
  }

  get(id: string): PendingSendRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM pending_sends WHERE id = ?`).get(id) as PendingSendRow | undefined;
    return row ? toRecord(row) : null;
  }

  /** 還是 pending 的，舊到新。 */
  listPending(): PendingSendRecord[] {
    const rows = this.db.prepare(`SELECT ${COLUMNS} FROM pending_sends WHERE state = 'pending' ORDER BY requested_at, id`)
      .all() as unknown as PendingSendRow[];
    return rows.flatMap((row) => toRecord(row) ?? []);
  }
}
