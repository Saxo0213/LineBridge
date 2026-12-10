// F3〈刪除訊息〉「刪除工具」元件：呼叫 LineUia delete_message（捲動 → 訊息定位 → 右鍵選單 → 選單判斷 → 對話框 → 確認框 → 結果檢查）。
// LineBridge 新寫。只依賴 uia-client 的介面，不碰 db。預期 Name 是聊天內容：只傳給 LineUia，不回傳給 agent、不寫 log。
import { uiaCauseOf, type UiaClient } from '../uia-client.js';

/**
 * 刪除工具的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。下層（LineUia、uia-client）的代碼放在 `cause`。
 * - `delete_action_failed`：還沒按「全員的訊息記錄」就失敗，沒有刪除。
 * - `delete_action_unknown`：按下「全員的訊息記錄」之後失敗、逾時或回應不對，是否刪除不確定。
 */
export const DELETE_ACTION_ERROR_CODES = ['delete_action_failed', 'delete_action_unknown'] as const;
export type DeleteActionErrorCode = typeof DELETE_ACTION_ERROR_CODES[number];

export interface DeleteActionConfig {
  /** 找不到時最多往上捲幾格（LineUia 範圍 0～200）。 */
  maxScroll: number;
}

export type DeleteActionResult = { ok: true } | { ok: false; code: DeleteActionErrorCode; cause: string };

export interface DeleteAction {
  /** names：去掉已讀欄後的預期 Name（1～4 個）；own：自己的訊息。 */
  deleteMessage(title: string, chatType: string, names: readonly string[], own: boolean, signal: AbortSignal): Promise<DeleteActionResult>;
}

/** 按下確認之後才會出現的代碼，以及 LineUia 程序可能已經動手但沒有回應的 uia-client 代碼。 */
const UNKNOWN_CAUSES: ReadonlySet<string> = new Set(['uia_delete_result_unknown', 'uia_delete_confirm_mismatch',
  'uia_client_timeout', 'uia_client_aborted', 'uia_client_bad_response']);

/** 純函式：LineUia 的失敗代碼 → 這個元件的代碼。確認框之後的失敗或沒有拿到回應都是結果不明。 */
export function deleteActionCode(cause: string): DeleteActionErrorCode {
  return UNKNOWN_CAUSES.has(cause) ? 'delete_action_unknown' : 'delete_action_failed';
}

export function createDeleteAction(client: UiaClient, config: DeleteActionConfig): DeleteAction {
  return {
    async deleteMessage(title, chatType, names, own, signal) {
      const response = await client.request('delete_message', { title, chatType, names: [...names], own, maxScroll: config.maxScroll }, signal);
      if (!response.ok) return { ok: false, code: deleteActionCode(response.code), cause: uiaCauseOf(response) };
      if (response.result !== 'deleted') return { ok: false, code: 'delete_action_unknown', cause: 'uia_client_bad_response' };
      return { ok: true };
    },
  };
}
