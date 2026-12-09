// permissions 模組對外的介面（F5；ARCHITECTURE〈模組化介面〉：使用的一方只 import 這個檔案）。
// 權限只能透過 IPC 修改（db 的 PermissionRepository.setLevel、SettingsRepository.setSendStopped）；MCP 沒有修改權限的工具。
export { DEFAULT_PERMISSION_LEVEL, PERMISSION_ACTIONS, PERMISSION_ERROR_CODES, createPermissionGuard, decidePermission, effectiveLevel,
  filterVisible, isVisible, parsePermissionChange, targetFromArguments, createSendRecheck } from './policy.js';
export type { ChatTarget, PermissionAction, PermissionChangeResult, PermissionDecision, PermissionErrorCode, PermissionGuardConfig,
  PermissionGuardDecision, PermissionGuardDeps, PermissionInput, PermissionPolicyConfig, PermissionStore, PermissionToolCall,
  PermissionToolCallGuard, ResolvedTargets } from './policy.js';
export type { PermissionLevel } from '../db/index.js';
// F9 通話動作的判斷。
export { CALL_PERMISSION_ACTIONS, CALL_PERMISSION_ERROR_CODES, callVisible, decideCallAction } from './call-policy.js';
export type { CallPermissionAction, CallPermissionDecision, CallPermissionErrorCode, CallPermissionInput } from './call-policy.js';
// T5.4 核准元件（confirm 等級的等待、核准、拒絕、逾時）。
export { APPROVAL_ERROR_CODES, createApprovalBroker } from './approval-broker.js';
export type { ApprovalBroker, ApprovalConfig, ApprovalDecideResult, ApprovalDeps, ApprovalErrorCode, ApprovalOutcome, ApprovalRequest,
  ApprovalStore, PendingSendDecided, PendingSendView } from './approval-broker.js';
