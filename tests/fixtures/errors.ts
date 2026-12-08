// 測試替身丟出的假錯誤（帶 Node 風格的 code，用來確認錯誤代碼的 cause 有保留）。
export function fakeCodedError(code?: string): Error {
  const error = new Error('fake');
  return code === undefined ? error : Object.assign(error, { code });
}
