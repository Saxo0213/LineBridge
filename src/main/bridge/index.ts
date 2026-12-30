// bridge 模組對外的介面（ARCHITECTURE〈模組依賴方向〉：使用的一方只 import 這個檔案）。
export { createJsOfficialSnapshotImporter } from './runtime-importer.js';
export type { OfficialSnapshotImporter, OfficialIdentityRead } from './runtime-importer.js';
export { createExternalMonitorRuntime } from './monitor.js';
export type { ExternalMonitorRuntime, ExternalMonitorRuntimeOptions, ExternalImportProgress, ExternalSourceSelection,
  ExternalAttachmentHooks, ExternalMonitorRetryHooks } from './monitor.js';
export { startOfficialLineSync } from './sync-start.js';
export type { ExternalSourceStore, OfficialLineSyncDeps, OfficialSyncStart } from './sync-start.js';
export { SyncSupervisor } from './supervisor.js';
export type { SyncClassification, SyncState, SyncStatus, SyncSupervisorConfig, SyncSupervisorDeps } from './supervisor.js';
export { beginExternalImport } from './initial-import.js';
export type { ExternalImportStart } from './initial-import.js';
export { mainExternalSourceProbeAdmission } from './external-source-probe-admission.js';
export { OfficialBuildTrustService } from './official-build-trust.js';
export type { OfficialBuildTrustStore } from './official-build-trust.js';
export { externalMonitorBootstrapReason } from './external-monitor-diagnostics.js';
// T2.4 附件立即複製
export { AttachmentCollector, ATTACHMENT_COLLECTOR_ERROR_CODES, EXTERNAL_BRIDGE_AUTO_MAX_AGE_MS } from './attachment-collector.js';
export { runObservationCompaction, type ObservationCompactionOptions } from './observation-compaction.js';
export type { AttachmentCollectorErrorCode, AttachmentCollectorFailure, AttachmentCollectorOptions, LocalCacheResultCode,
  OfficialCacheCollection } from './attachment-collector.js';
export { OfficialCacheCollector, defaultOfficialCacheRoot } from './local-cache/official-cache-collector.js';
export { createBridgeAttachmentStore } from './local-cache/bridge-attachment-store.js';
export { createWindowsAttachmentBroker } from './windows-attachment-broker.js';
export { OfficialThumbKeyService } from './local-cache/official-thumb-key-service.js';
export type { OfficialThumbKeySettings, StoredThumbKey } from './local-cache/official-thumb-key-service.js';
export { OfficialThumbKeyProbe } from './local-cache/official-thumb-key-probe.js';
export { DpapiUserSecretBackend } from './local-cache/secret-store.js';
