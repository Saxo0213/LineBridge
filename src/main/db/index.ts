// db 模組對外的介面（ARCHITECTURE〈模組依賴方向〉：使用的一方只 import 這個檔案）。
export { openDatabase, openDatabaseReadOnly, transaction } from './connection.js';
export { inspectMessage } from './repositories/message-inspect.js';
export type { MessageInspection } from './repositories/message-inspect.js';
export { migrate } from './migrate.js';
export type { DatabaseSync } from './sqlite.js';
export { ExternalMonitorRepository } from './repositories/external-monitor.js';
export type { ExternalChangedMessage, ExternalDirectPollInput, ExternalDirectPollResult, ExternalInitialImportState,
  ExternalObservation } from './repositories/external-monitor.js';
import type { ExternalMonitorRepository } from './repositories/external-monitor.js';
/**
 * F1 同步需要的寫入契約（只有公開方法，沒有私有成員）。任何符合這個型別的實作都能傳給 bridge，
 * 不必是 ExternalMonitorRepository 本身（ARCHITECTURE〈模組化介面〉）。
 */
export type ExternalMonitorStore = Pick<ExternalMonitorRepository, 'commitDirectPoll' | 'beginInitialImport' | 'completeInitialImport' | 'completeDirectInitialImport'
  | 'getInitialImportState' | 'readBatchFence' | 'resetUnfinishedInitialImport' | 'stageAndProjectBatch' | 'storeNativeCatalogPage'
  | 'storeNativeDirectoryPage'>;
/** 〔補強〕背景整理舊觀察列的契約。 */
export type ObservationCompactionStore = Pick<ExternalMonitorRepository, 'compactNextObservationPage'>;
export { MetaRepository } from './repositories/meta.js';
export type { ExternalSourceRecord } from './repositories/meta.js';
export { PermissionRepository, PERMISSION_LEVELS, isPermissionLevel } from './repositories/permissions.js';
export type { PermissionLevel, PermissionRecord } from './repositories/permissions.js';
export { SettingsRepository, SETTINGS_KEYS, INITIAL_DEFAULT_PERMISSION_LEVEL } from './repositories/settings.js';
export { CallRepository, CALL_LOG_ACTIONS } from './repositories/calls.js';
export { AgentRegistrationRepository, type AgentRegistration } from './repositories/agent-registrations.js';
export { AgentEventRepository } from './repositories/agent-events.js';
export type { IncomingMessageRow } from './repositories/agent-events.js';
export type { CallLogAction, CallLogRecord, CallLogRow } from './repositories/calls.js';
export { SendLogRepository, SEND_LOG_STATES, SEND_LOG_STORE_ERROR_CODES, isSendLogState } from './repositories/send-log.js';
export type { SendLogEntry, SendLogRecord, SendLogState } from './repositories/send-log.js';
export { PendingSendRepository, PENDING_SEND_STATES, PENDING_SEND_STORE_ERROR_CODES } from './repositories/pending-sends.js';
export type { PendingSendDecision, PendingSendRecord, PendingSendState } from './repositories/pending-sends.js';
export { MessageQueryRepository } from './repositories/message-query.js';
export type { ActiveChatQuery, ConversationTargetQuery, MessageFilterInput, ReadableMessageAttachment, TargetMessageQuery,
  TargetMessageRow } from './repositories/message-query.js';
import type { MessageQueryRepository } from './repositories/message-query.js';
/** T3.3 讀取工具需要的唯讀查詢契約（只有公開方法）。 */
export type MessageQueryStore = Pick<MessageQueryRepository, 'listConversationTargets' | 'listActiveChats' | 'queryTargetMessageRows'
  | 'getReadableMessageAttachment'>;
export { ViewerRepository, VIEWER_PAGE_LIMIT_MAX, ZH_TW_PREVIEW_LABELS } from './repositories/viewer.js';
export type { PreviewLabels, ViewerMessageQuery } from './repositories/viewer.js';
import type { ViewerRepository } from './repositories/viewer.js';
/** F8 檢視器需要的唯讀查詢契約（只有公開方法）。 */
export type ViewerStore = Pick<ViewerRepository, 'listConversations' | 'listMessages' | 'search'>;
export { DashboardRepository } from './repositories/dashboard.js';
export type { DashboardChatRecord, DashboardSendLogRecord, SendLogFilter } from './repositories/dashboard.js';
/** T5.2：find_chat_window 的名稱 → 聊天室（權限判斷用，F4〈系統元件〉「讀取工具的查詢」）。 */
export type ChatNameLookup = Pick<MessageQueryRepository, 'listTargetsByExactName'>;
export { AttachmentRepository } from './repositories/attachments.js';
export type { AttachmentRecord, ChangedMessageKey, ExternalAttachmentSource, ExternalAttachmentSourceKind,
  ExternalAttachmentSourceStatus } from './repositories/attachments.js';
import type { AttachmentRepository } from './repositories/attachments.js';
/** T2.4 附件收集需要的讀寫契約（只有公開方法）。 */
export type AttachmentStore = Pick<AttachmentRepository, 'getAttachment' | 'getExternalAttachmentSource' | 'markAttachmentRecoveredFromLocal'
  | 'markExternalAttachmentPreview' | 'upsertExternalAttachmentSource' | 'listExternalCacheSweepCandidates'
  | 'listRecentExternalThumbnailSources' | 'listNewExternalAttachments'>;
