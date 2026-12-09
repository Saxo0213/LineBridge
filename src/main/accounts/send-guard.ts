// M12 送出防護：依同步狀態決定能不能送出，以及要不要重新讀取官方 LINE 帳號（LineBridge 新增，LINEJS 沒有）。
//   - monitoring：bridge 用目前資料夾帳號的 MID 驗證通過 → 可送出。
//   - importing：只在帳號確認（checkAccount）通過後出現 → 維持原值。
//   - 其他（starting、retrying、waiting_for_line、stopped、schema_changed）→ 停送。
//   - 代碼含 mid_or_schema_mismatch：執行中換了帳號的可能性最高，重新讀一次帳號（走同步啟動，換帳號時跳確認視窗）。
//     每次離開監控只重讀一次；重讀後又回 mid_or_schema_mismatch 就停在原狀態，不會一直重讀。

export interface SendGuard {
  /** 可以送出。 */
  verified: boolean;
  /** 這次離開監控後已經重讀過帳號。 */
  recheckUsed: boolean;
}

export const INITIAL_SEND_GUARD: SendGuard = { verified: false, recheckUsed: false };

const ACCOUNT_MISMATCH_CODE = 'mid_or_schema_mismatch';

/** 同步狀態改變後的送出防護；recheck 為 true 時呼叫端要重新讀取官方 LINE 帳號。 */
export function nextSendGuard(prev: SendGuard, status: { state: string; code: string | null }): SendGuard & { recheck: boolean } {
  if (status.state === 'monitoring') return { verified: true, recheckUsed: false, recheck: false };
  if (status.state === 'importing') return { ...prev, recheck: false };
  const mismatch = status.code !== null && status.code.split(':').includes(ACCOUNT_MISMATCH_CODE);
  const recheck = mismatch && !prev.recheckUsed;
  return { verified: false, recheckUsed: prev.recheckUsed || recheck, recheck };
}
