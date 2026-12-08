// bridge 模組對外的介面（ARCHITECTURE〈模組依賴方向〉：使用的一方只 import 這個檔案）。
export { createJsOfficialSnapshotImporter } from './runtime-importer.js';
export type { OfficialSnapshotImporter, OfficialIdentityRead } from './runtime-importer.js';
export { createExternalMonitorRuntime } from './monitor.js';
export type { ExternalMonitorRuntime, ExternalMonitorRuntimeOptions, ExternalImportProgress, ExternalSourceSelection,
  ExternalAttachmentHooks, ExternalMonitorRetryHooks } from './monitor.js';
export { startOfficialLineSync } from './sync-start.js';
export type { ExternalSourceStore, OfficialLineSyncDeps, OfficialSyncStart } from './sync-start.js';
export { beginExternalImport } from './initial-import.js';
export type { ExternalImportStart } from './initial-import.js';
export { mainExternalSourceProbeAdmission } from './external-source-probe-admission.js';
export { OfficialBuildTrustService } from './official-build-trust.js';
export type { OfficialBuildTrustStore } from './official-build-trust.js';
export { externalMonitorBootstrapReason } from './external-monitor-diagnostics.js';
