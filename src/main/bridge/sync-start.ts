// F1 同步的啟動：讀取官方 LINE 目前登入的帳號（readOfficialIdentity），再交給 beginExternalImport。
// 改寫自 D:\LINEJS\apps\desktop\src\main\connected-facade.ts readBindableOfficialIdentity（約第 3743–3792 行）與
// resumeExternalMonitorOnStartup 的入口：LINEJS 的 ownMid 來自 admin binding（已切除，F1〈從 LINEJS 切除〉），
// LineBridge 一台機器只有一個帳號，直接用官方 LINE 回報的 MID。beginExternalImport 會自己判斷：初次匯入已完成就直接進入監控。
// 依賴（匯入流程、來源保存、期限）全部由呼叫端（src/main/index.ts）傳入（ARCHITECTURE〈模組化介面〉）。
import { ExternalMonitorDiagnosticFailure } from './external-monitor-diagnostics.js';
import type { beginExternalImport, ExternalImportStart } from './initial-import.js';
import type { ExternalMonitorRuntime, ExternalSourceSelection } from './monitor.js';

/** 選定來源的保存位置（LineBridge 實作在 db/repositories/meta.ts）。 */
export interface ExternalSourceStore {
  getSelectedExternalSource(): ExternalSourceSelection | null;
  bindVerifiedExternalSource(input: { ownMid: string; sourceIdentityDigest: string }): { sourceId: string; generation: number };
}

export interface OfficialLineSyncDeps {
  runtime: ExternalMonitorRuntime;
  store: ExternalSourceStore;
  /** 初次匯入／進入監控的實作（LineBridge 傳入 initial-import.ts 的 beginExternalImport）。 */
  beginImport: typeof beginExternalImport;
  /** 讀取官方 LINE 帳號的期限（毫秒），由設定傳入。 */
  identityTimeoutMs: number;
  /**
   * M12：讀到官方 LINE 帳號後，確認它是不是目前資料夾的帳號。回 'changed' 時不匯入、不監控，
   * 回 ACCOUNT_CHANGED（不重試），由呼叫端換資料夾後重新啟動。
   */
  checkAccount(mid: string): 'ok' | 'changed';
  /** 關閉時中止帳號讀取（M2 里程碑審查）。 */
  signal: AbortSignal;
}

/** 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）：本元件自己的代碼，加上 beginExternalImport 的代碼。 */
export type OfficialSyncStart =
  | ExternalImportStart
  | { ok: false; code: 'OFFICIAL_IDENTITY_UNAVAILABLE'; message: string; retryable: boolean }
  | { ok: false; code: 'ACCOUNT_CHANGED'; message: string; retryable: false };

const CLOSING: OfficialSyncStart = { ok: false, code: 'SERVICE_CLOSING', message: 'Service is closing.', retryable: false };

export async function startOfficialLineSync(deps: OfficialLineSyncDeps): Promise<OfficialSyncStart> {
  if (deps.signal.aborted) return CLOSING;
  const importer = await deps.runtime.ensureOfficialSnapshotImporter();
  if (deps.signal.aborted) return CLOSING;
  if (!importer?.readOfficialIdentity) {
    return { ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', message: 'LINE history import is not available in this build.', retryable: false };
  }
  let failureCode = 'reader_identity_failed';
  const signal = AbortSignal.any([AbortSignal.timeout(deps.identityTimeoutMs), deps.signal]);
  const identity = await importer.readOfficialIdentity({ signal }).catch((error: unknown) => {
    // 只保留 reader 的原因碼（例如 reader_inventory_failed），不保留其他文字。
    const message = error instanceof Error ? error.message : '';
    if (/^[a-z][a-z0-9_]{0,63}$/.test(message)) failureCode = message;
    // ARCHITECTURE〈錯誤代碼〉：保留下層的代碼（detail、phase），不能只留籠統的代碼。
    if (error instanceof ExternalMonitorDiagnosticFailure) {
      failureCode = [error.code, error.phase, error.detail].filter((part) => typeof part === 'string').join(':');
    }
    return null;
  });
  // 關閉中：帳號讀取已中止，不再讀 DB 或啟動匯入。
  if (deps.signal.aborted) return CLOSING;
  if (!identity || identity.status !== 'supported') {
    return { ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', message: identity?.status === 'unsupported' ? identity.errorCode : failureCode, retryable: true };
  }
  // M12：不同帳號的資料不寫進同一個資料庫。
  if (deps.checkAccount(identity.mid) === 'changed') {
    return { ok: false, code: 'ACCOUNT_CHANGED', message: 'account_changed', retryable: false };
  }
  const selected = deps.store.getSelectedExternalSource();
  // 同一個資料夾的帳號，來源 identity 變了（例如重灌 LINE）時不沿用舊來源；bindVerifiedExternalSource 會建立新的 generation。
  const selectedSource = selected && selected.ownMid === identity.mid ? selected : null;
  return deps.beginImport(deps.runtime, {
    ownMid: identity.mid,
    selectedSource,
    bindVerifiedExternalSource: (input) => deps.store.bindVerifiedExternalSource(input),
  });
}
