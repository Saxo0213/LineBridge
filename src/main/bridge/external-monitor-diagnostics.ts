// 來源：D:\LINEJS\apps\desktop\src\main\services\external-monitor-diagnostics.ts（照搬；刪除：除 EXTERNAL_MONITOR_FAILURE_PHASES 與 ExternalMonitorFailurePhase 以外的全部內容——controller／owner-ready-session 只用到這個型別，其餘是 facade 的診斷檔寫入與錯誤分類，不屬本檔用途）
export const EXTERNAL_MONITOR_FAILURE_PHASES = [
  'facade_checkpoint_fence', 'facade_startup_selection', 'reader_resource_verification', 'private_directory_preparation', 'reader_request_resources', 'owner_admission_marker', 'child_identity',
  'protocol_source_ready', 'directory_callback_ack', 'first_poll_callback_ack', 'cleanup',
] as const;
export type ExternalMonitorFailurePhase = typeof EXTERNAL_MONITOR_FAILURE_PHASES[number];
