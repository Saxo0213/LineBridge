// T4.2 儀表板的純函式（總覽數字、權限選項、確認視窗的內容）。LineBridge 新寫。
import type { TextKey } from '../../shared/i18n/index.js';
import { DASHBOARD_PERMISSION_LEVELS, type DashboardChat, type DashboardPermissionLevel } from '../../shared/ipc-contract.js';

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

/** 純函式：套用一筆更新後的列表（權限變更後 main 回傳的那一列）；排序不變。 */
export function replaceChat(chats: readonly DashboardChat[], updated: DashboardChat): DashboardChat[] {
  const key = chatKey(updated);
  return chats.map((chat) => (chatKey(chat) === key ? updated : chat));
}
