// F9〈agent 登記〉agent_registrations 表（003_agent_registry.sql）。LineBridge 新寫。
// 只有 IPC（儀表板）會新增或刪除；MCP 只用 token 的 hash 查是哪一個 agent。登記綁定一個 LINE 帳號（account_key）。
import type { DatabaseSync } from '../sqlite.js';

export interface AgentRegistration {
  id: string;
  name: string;
  accountKey: string;
  accountFolder: string;
  createdAt: number;
  lastUsedAt: number | null;
}

interface AgentRegistrationDbRow {
  id: string;
  name: string;
  account_key: string;
  account_folder: string;
  created_at: number | bigint;
  last_used_at: number | bigint | null;
}

const COLUMNS = 'id, name, account_key, account_folder, created_at, last_used_at';
const toRecord = (row: AgentRegistrationDbRow): AgentRegistration => ({ id: row.id, name: row.name, accountKey: row.account_key,
  accountFolder: row.account_folder, createdAt: Number(row.created_at), lastUsedAt: row.last_used_at === null ? null : Number(row.last_used_at) });

export class AgentRegistrationRepository {
  constructor(private readonly db: DatabaseSync) {}

  list(): AgentRegistration[] {
    const rows = this.db.prepare(`SELECT ${COLUMNS} FROM agent_registrations ORDER BY created_at, id`).all() as unknown as AgentRegistrationDbRow[];
    return rows.map(toRecord);
  }

  get(id: string): AgentRegistration | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM agent_registrations WHERE id = ?`).get(id) as AgentRegistrationDbRow | undefined;
    return row ? toRecord(row) : null;
  }

  add(input: { id: string; name: string; tokenHash: string; accountKey: string; accountFolder: string }): void {
    this.db.prepare('INSERT INTO agent_registrations(id, name, token_hash, account_key, account_folder) VALUES (?, ?, ?, ?, ?)')
      .run(input.id, input.name, input.tokenHash, input.accountKey, input.accountFolder);
  }

  /** 刪除後回 true；不存在回 false。 */
  remove(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM agent_registrations WHERE id = ?').run(id).changes) > 0;
  }

  /** token hash → 登記；沒有時回 null。 */
  findByTokenHash(tokenHash: string): AgentRegistration | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM agent_registrations WHERE token_hash = ?`).get(tokenHash) as
      AgentRegistrationDbRow | undefined;
    return row ? toRecord(row) : null;
  }

  touch(id: string, at: number): void {
    this.db.prepare('UPDATE agent_registrations SET last_used_at = ? WHERE id = ?').run(at, id);
  }
}
