// T4.2、T4.3 儀表板的純函式（總覽數字、權限選項、確認視窗的內容、同步狀態與送出紀錄的文字）。LineBridge 新寫。
import type { TextKey } from '../../shared/i18n/index.js';
import { DASHBOARD_PERMISSION_LEVELS, type DashboardChat, type DashboardPermissionLevel, type DashboardSyncProgress,
  type DashboardSyncSnapshot, type DashboardSyncStage, type DashboardSyncState } from '../../shared/ipc-contract.js';

/** 總覽卡片：未讀總數（F6〈畫面區塊〉）。 */
export function totalUnread(chats: readonly DashboardChat[]): number {
  return chats.reduce((sum, chat) => sum + chat.unreadCount, 0);
}

export const PERMISSION_LEVEL_TEXT: Record<DashboardPermissionLevel, Extract<TextKey, `dashboard.level${'Hidden' | 'Read' | 'Confirm' | 'Auto'}`>> = {
  hidden: 'dashboard.levelHidden',
  read: 'dashboard.levelRead',
  confirm: 'dashboard.levelConfirm',
  auto: 'dashboard.levelAuto',
};

/** 確認視窗說明這個等級會讓 agent 能做什麼（F5〈權限等級〉）。 */
export const PERMISSION_EFFECT_TEXT: Record<DashboardPermissionLevel, Extract<TextKey, `dashboard.effect${string}`>> = {
  hidden: 'dashboard.effectHidden',
  read: 'dashboard.effectRead',
  confirm: 'dashboard.effectConfirm',
  auto: 'dashboard.effectAuto',
};

export const PERMISSION_LEVEL_OPTIONS: readonly DashboardPermissionLevel[] = DASHBOARD_PERMISSION_LEVELS;

/** 兩個列表 key 相同才是同一個聊天室。 */
export function chatKey(chat: { chatType: string; chatId: string }): string {
  return `${chat.chatType}\u0000${chat.chatId}`;
}

/** 純函式：權限頁的名稱篩選（2026-12-09）：名稱包含 query（不分大小寫、前後空白不算）的聊天室；query 是空的就全部。排序不變。 */
export function filterChatsByName(chats: readonly DashboardChat[], query: string): DashboardChat[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...chats];
  return chats.filter((chat) => chat.title.toLocaleLowerCase().includes(needle));
}

/** 權限頁聊天室列表的種類篩選：全部、個人（direct）、群組（direct 以外）。 */
export const CHAT_KIND_FILTERS = ['all', 'direct', 'group'] as const;
export type ChatKindFilter = typeof CHAT_KIND_FILTERS[number];

/** 純函式：依種類篩選；排序不變。 */
export function filterChatsByKind(chats: readonly DashboardChat[], kind: ChatKindFilter): DashboardChat[] {
  if (kind === 'all') return [...chats];
  return chats.filter((chat) => (chat.chatType === 'direct') === (kind === 'direct'));
}

/** 純函式：套用一筆更新後的列表（權限變更後 main 回傳的那一列）；排序不變。 */
export function replaceChat(chats: readonly DashboardChat[], updated: DashboardChat): DashboardChat[] {
  const key = chatKey(updated);
  return chats.map((chat) => (chatKey(chat) === key ? updated : chat));
}

export const SYNC_STATE_TEXT = {
  starting: 'dashboard.syncStarting',
  importing: 'dashboard.syncImporting',
  monitoring: 'dashboard.syncMonitoring',
  waiting_for_line: 'dashboard.syncWaitingForLine',
  retrying: 'dashboard.syncRetrying',
  schema_changed: 'dashboard.syncSchemaChanged',
  stopped: 'dashboard.syncStopped',
} as const satisfies Record<DashboardSyncState, TextKey>;

export const SYNC_STAGE_TEXT = {
  checking_source: 'dashboard.stageCheckingSource',
  closing_line_window: 'dashboard.stageClosingLineWindow',
  copying_snapshot: 'dashboard.stageCopyingSnapshot',
  counting_rows: 'dashboard.stageCountingRows',
  importing_history: 'dashboard.stageImportingHistory',
  syncing: 'dashboard.stageSyncing',
  monitoring: 'dashboard.stageMonitoring',
  complete: 'dashboard.stageComplete',
  failed: 'dashboard.stageFailed',
} as const satisfies Record<DashboardSyncStage, TextKey>;

/** 十進位字串 → BigInt；不是非負整數時為 null。 */
function toCount(value: string | null): bigint | null {
  return value !== null && /^\d{1,30}$/.test(value) ? BigInt(value) : null;
}

/**
 * 純函式：匯入進度的百分比（0～100 的整數）。複製資料庫階段用位元組，匯入歷史訊息階段用訊息數；
 * 其他階段、或總數未知或為 0 時回 null。
 */
export function progressPercent(progress: DashboardSyncProgress): number | null {
  const [done, total] = progress.stage === 'copying_snapshot' ? [progress.copiedBytes, progress.totalBytes]
    : progress.stage === 'importing_history' ? [progress.committedRows, progress.eligibleRows] : [null, null];
  const doneCount = toCount(done);
  const totalCount = toCount(total);
  if (doneCount === null || totalCount === null || totalCount === 0n) return null;
  const percent = (doneCount * 100n) / totalCount;
  return Number(percent > 100n ? 100n : percent);
}

/**
 * 純函式：聊天室列表要重新讀取的時機（M4 里程碑審查 P2）。初次匯入接著進入監控時，若沒有資料變動就不會有 syncRoundComplete，
 * 所以同步狀態變成 monitoring、或匯入進度到 complete 時也要重新讀取。回傳對應事件的 seq（沒有時為 0）；值改變就重新讀取。
 */
export function chatListRefreshKey(sync: DashboardSyncSnapshot): number {
  const status = sync.status?.state === 'monitoring' ? sync.versions.status : 0;
  const progress = sync.progress?.stage === 'complete' || sync.progress?.stage === 'monitoring' ? sync.versions.progress : 0;
  return Math.max(status, progress);
}

/** T4.5 待確認卡片的一個項目：文字、檔案路徑，或無法顯示（形狀不認得）。 */
export type PendingItemView = { kind: 'text'; text: string } | { kind: 'file'; path: string }
  | { kind: 'delete'; senderName: string | null; text: string } | { kind: 'unknown' };

/** 純函式：待確認送出的 items（send_to_target 的 items，型別是 unknown）→ 卡片顯示的項目。不是陣列時回一個 unknown。 */
export function pendingItemsView(items: unknown): PendingItemView[] {
  if (!Array.isArray(items)) return [{ kind: 'unknown' }];
  return items.map((item: unknown): PendingItemView => {
    const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : null;
    if (record?.['type'] === 'text' && typeof record['text'] === 'string') return { kind: 'text', text: record['text'] };
    if (record?.['type'] === 'file' && typeof record['path'] === 'string') return { kind: 'file', path: record['path'] };
    // F5：delete_message 的項目（發話者是 null 表示自己的訊息）。
    if (record?.['type'] === 'delete' && typeof record['text'] === 'string'
      && (record['senderName'] === null || typeof record['senderName'] === 'string')) {
      return { kind: 'delete', senderName: record['senderName'], text: record['text'] };
    }
    return { kind: 'unknown' };
  });
}

/** 純函式：倒數的剩餘秒數（無條件進位，不小於 0）。 */
export function remainingSeconds(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

/** 純函式：剩餘秒數 → `m:ss`。 */
export function countdownText(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

/** 核准／拒絕失敗時的顯示文字：已結束、已逾時有固定文字，其他顯示代碼。 */
export const PENDING_ERROR_TEXT: Readonly<Partial<Record<string, Extract<TextKey, 'pending.notFound' | 'pending.expired'>>>> = {
  dashboard_pending_not_found: 'pending.notFound',
  dashboard_pending_expired: 'pending.expired',
};

/** send_log.state 的顯示文字；不認得的狀態沒有對應（畫面直接顯示代碼）。 */
export const SEND_LOG_STATE_TEXT: Readonly<Partial<Record<string, Extract<TextKey, `dashboard.state${string}`>>>> = {
  queued: 'dashboard.stateQueued',
  sent: 'dashboard.stateSent',
  confirmed: 'dashboard.stateConfirmed',
  failed: 'dashboard.stateFailed',
  unknown: 'dashboard.stateUnknown',
  skipped: 'dashboard.stateSkipped',
  denied: 'dashboard.stateDenied',
  rejected: 'dashboard.stateRejected',
  expired: 'dashboard.stateExpired',
};
