// F1 同步的啟動：讀取官方 LINE 目前登入的帳號（readOfficialIdentity），再交給 beginExternalImport。
// 改寫自 D:\LINEJS\apps\desktop\src\main\connected-facade.ts readBindableOfficialIdentity（約第 3743–3792 行）與
// resumeExternalMonitorOnStartup 的入口：LINEJS 的 ownMid 來自 admin binding（已切除，F1〈從 LINEJS 切除〉），
// LineBridge 一台機器只有一個帳號，直接用官方 LINE 回報的 MID。beginExternalImport 會自己判斷：初次匯入已完成就直接進入監控。
import { ExternalMonitorDiagnosticFailure } from './external-monitor-diagnostics.js';
import type { ExternalImportStart } from './initial-import.js';
import { beginExternalImport } from './initial-import.js';
import type { ExternalMonitorRuntime, ExternalSourceSelection } from './monitor.js';

/** 選定來源的保存位置（LineBridge 實作在 db/repositories/meta.ts）。 */
export interface ExternalSourceStore {
  getSelectedExternalSource(): ExternalSourceSelection | null;
  bindVerifiedExternalSource(input: { ownMid: string; sourceIdentityDigest: string }): { sourceId: string; generation: number };
}

export type OfficialSyncStart =
  | ExternalImportStart
  | { ok: false; code: 'OFFICIAL_IDENTITY_UNAVAILABLE'; message: string; retryable: boolean };

const IDENTITY_TIMEOUT_MS = 60_000;

export async function startOfficialLineSync(runtime: ExternalMonitorRuntime, store: ExternalSourceStore): Promise<OfficialSyncStart> {
  const importer = await runtime.ensureOfficialSnapshotImporter();
  if (!importer?.readOfficialIdentity) {
    return { ok: false, code: 'EXTERNAL_IMPORT_UNAVAILABLE', message: 'LINE history import is not available in this build.', retryable: false };
  }
  let failureCode = 'reader_identity_failed';
  const identity = await importer.readOfficialIdentity({ signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS) }).catch((error: unknown) => {
    // 只保留 reader 的原因碼（例如 reader_inventory_failed），不保留其他文字。
    const message = error instanceof Error ? error.message : '';
    if (/^[a-z][a-z0-9_]{0,63}$/.test(message)) failureCode = message;
    // ARCHITECTURE〈錯誤代碼〉：保留下層的代碼（detail、phase），不能只留籠統的代碼。
    if (error instanceof ExternalMonitorDiagnosticFailure) {
      failureCode = [error.code, error.phase, error.detail].filter((part) => typeof part === 'string').join(':');
    }
    return null;
  });
  if (!identity || identity.status !== 'supported') {
    return { ok: false, code: 'OFFICIAL_IDENTITY_UNAVAILABLE', message: identity?.status === 'unsupported' ? identity.errorCode : failureCode, retryable: true };
  }
  const selected = store.getSelectedExternalSource();
  // 換了帳號時不沿用舊來源；bindVerifiedExternalSource 會建立新的 generation。
  const selectedSource = selected && selected.ownMid === identity.mid ? selected : null;
  return beginExternalImport(runtime, {
    ownMid: identity.mid,
    selectedSource,
    bindVerifiedExternalSource: (input) => store.bindVerifiedExternalSource(input),
  });
}
