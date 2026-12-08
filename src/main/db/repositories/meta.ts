// F2 meta 表（key → JSON 文字）：存放系統資訊。
// - 選定的官方 DB 來源：改寫自 D:\LINEJS\packages\database\src\external-monitor-repository.ts bindVerifiedExternalSource（約第 750–830 行）
//   的「依 identity digest 沿用或建立來源」部分。切除：line_accounts／account_administrators／admin binding（F1〈從 LINEJS 切除〉）、
//   line_account_sources 的 RETIRED 歷史列（一台機器只有一個帳號，只保存目前選定的來源與已用過的最大 generation）、
//   checkpoint 建立（由 ExternalMonitorRepository.beginInitialImport 負責）。
// - official build trust：LINEJS 存在 app_settings.official_line_build_trust（D:\LINEJS\apps\desktop\src\main\main.ts 約第 294–304 行），
//   LineBridge 改存在 meta。
import { randomUUID } from 'node:crypto';
import { transaction } from '../connection.js';
import type { DatabaseSync } from '../sqlite.js';

export const META_KEYS = Object.freeze({
  externalSource: 'external_source',
  externalSourceMaxGeneration: 'external_source_max_generation',
  officialBuildTrust: 'official_line_build_trust',
  /** T2.4：LINEJS app_settings.official_thumb_key（settings-repository.ts OFFICIAL_THUMB_KEY）。值是 DPAPI 保護後的記錄。 */
  officialThumbKey: 'official_thumb_key',
});

/** 目前選定的官方 DB 來源（取代 LINEJS line_accounts.selected_source_* 與 line_account_sources）。 */
export interface ExternalSourceRecord {
  ownMid: string;
  sourceId: string;
  generation: number;
  sourceIdentityDigest: string;
}

const MAX_MID = 512;

function isSourceRecord(value: unknown): value is ExternalSourceRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.ownMid === 'string' && row.ownMid.length > 0 && row.ownMid.length <= MAX_MID
    && typeof row.sourceId === 'string' && row.sourceId.length > 0
    && Number.isSafeInteger(row.generation) && (row.generation as number) > 0
    && typeof row.sourceIdentityDigest === 'string' && /^[a-f0-9]{64}$/.test(row.sourceIdentityDigest);
}

export class MetaRepository {
  constructor(private readonly db: DatabaseSync) {}

  getJson(key: string): unknown {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.value) as unknown;
  }

  setJson(key: string, value: unknown): void {
    this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  /** 目前選定的來源；沒有或格式不對時回傳 null。 */
  getSelectedExternalSource(): ExternalSourceRecord | null {
    const value = this.getJson(META_KEYS.externalSource);
    return isSourceRecord(value) ? value : null;
  }

  /**
   * LINEJS bindVerifiedExternalSource：目前選定的來源 identity digest 相同（且是同一個帳號）就沿用；
   * 否則建立新的來源，generation = 用過的最大值 + 1，sourceId 為新的 UUID。
   */
  bindVerifiedExternalSource(input: { ownMid: string; sourceIdentityDigest: string }): { sourceId: string; generation: number } {
    if (typeof input.ownMid !== 'string' || !input.ownMid || input.ownMid.length > MAX_MID) throw new Error('Invalid verified LINE MID');
    if (!/^[a-f0-9]{64}$/.test(input.sourceIdentityDigest)) throw new Error('Invalid external source identity digest');
    return transaction(this.db, () => {
      const current = this.getSelectedExternalSource();
      if (current && current.sourceIdentityDigest === input.sourceIdentityDigest && current.ownMid === input.ownMid) {
        return { sourceId: current.sourceId, generation: current.generation };
      }
      const usedRaw = this.getJson(META_KEYS.externalSourceMaxGeneration);
      const used = Math.max(Number.isSafeInteger(usedRaw) ? usedRaw as number : 0, current?.generation ?? 0);
      const next: ExternalSourceRecord = { ownMid: input.ownMid, sourceId: randomUUID(), generation: used + 1,
        sourceIdentityDigest: input.sourceIdentityDigest };
      this.setJson(META_KEYS.externalSource, next);
      this.setJson(META_KEYS.externalSourceMaxGeneration, next.generation);
      return { sourceId: next.sourceId, generation: next.generation };
    });
  }

  getOfficialBuildTrust(): unknown {
    return this.getJson(META_KEYS.officialBuildTrust);
  }

  setOfficialBuildTrust(state: unknown): void {
    this.setJson(META_KEYS.officialBuildTrust, state);
  }

  /** LINEJS SettingsRepository.getOfficialThumbKey：沒有記錄時回傳 null。 */
  getOfficialThumbKey(): unknown {
    return this.getJson(META_KEYS.officialThumbKey);
  }

  /** LINEJS SettingsRepository.setOfficialThumbKey：null 會刪除記錄。 */
  setOfficialThumbKey(value: object | null): void {
    if (value === null) {
      this.db.prepare('DELETE FROM meta WHERE key = ?').run(META_KEYS.officialThumbKey);
      return;
    }
    this.setJson(META_KEYS.officialThumbKey, value);
  }
}
