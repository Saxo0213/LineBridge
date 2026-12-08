// T6.3 送圖片與檔案的假資料（M6 里程碑審查 P3：測試資料集中在 fixtures）。路徑都在不存在的 C:\Fake 底下，訊息 Name 都是假的。

export const MB = 1024 * 1024;

/** 檔案檢查（send-file-check）：realpath 後的路徑、stat 結果（null = 讀不到）、預期結果。 */
export const SEND_FILE_CHECK_CASES: { path: string; stat: { isFile: boolean; size: number } | null; expected: Record<string, unknown> }[] = [
  { path: 'C:\\Fake\\a.PNG', stat: { isFile: true, size: 20 * MB }, expected: { ok: true, media: 'image', path: 'C:\\Fake\\a.PNG', sizeBytes: 20 * MB } },
  { path: 'C:\\Fake\\a.jpeg', stat: { isFile: true, size: 1 }, expected: { ok: true, media: 'image', path: 'C:\\Fake\\a.jpeg', sizeBytes: 1 } },
  { path: 'C:\\Fake\\a.Gif', stat: { isFile: true, size: 1 }, expected: { ok: true, media: 'image', path: 'C:\\Fake\\a.Gif', sizeBytes: 1 } },
  { path: 'C:\\Fake\\a.webp', stat: { isFile: true, size: 30 * MB }, expected: { ok: true, media: 'file', path: 'C:\\Fake\\a.webp', sizeBytes: 30 * MB } },
  { path: 'C:\\Fake\\report.pdf', stat: { isFile: true, size: 100 * MB },
    expected: { ok: true, media: 'file', path: 'C:\\Fake\\report.pdf', sizeBytes: 100 * MB } },
  { path: 'C:\\Fake\\no extension', stat: { isFile: true, size: 5 }, expected: { ok: true, media: 'file', path: 'C:\\Fake\\no extension', sizeBytes: 5 } },
  { path: 'C:\\Fake\\a.jpg', stat: { isFile: true, size: 20 * MB + 1 }, expected: { ok: false, code: 'send_file_too_large' } },
  { path: 'C:\\Fake\\a.zip', stat: { isFile: true, size: 100 * MB + 1 }, expected: { ok: false, code: 'send_file_too_large' } },
  { path: 'C:\\Fake\\folder', stat: { isFile: false, size: 0 }, expected: { ok: false, code: 'send_file_invalid' } },
  { path: 'C:\\Fake\\empty.txt', stat: { isFile: true, size: 0 }, expected: { ok: false, code: 'send_file_invalid' } },
  { path: 'C:\\Fake\\gone.txt', stat: null, expected: { ok: false, code: 'send_file_invalid' } },
  { path: '\\\\server\\share\\a.txt', stat: { isFile: true, size: 1 }, expected: { ok: false, code: 'send_file_invalid' } },
];

/** 執行檔副檔名（大小寫混用），一律 send_file_blocked。 */
export const BLOCKED_FILE_NAMES = ['a.exe', 'a.BAT', 'a.cmd', 'a.com', 'a.msi', 'a.scr', 'a.ps1', 'a.vbs', 'a.js', 'a.jse', 'a.wsf', 'a.wsh',
  'a.cpl', 'a.hta', 'a.pif', 'a.lnk', 'a.reg', 'a.jar'];

/** isLocalAbsolutePath 的輸入：本機磁碟代號開頭、已正規化的路徑才是 true。 */
export const LOCAL_PATH_CASES: { path: string; local: boolean }[] = [
  { path: 'C:\\Fake\\a.txt', local: true },
  { path: 'd:\\x y\\中文.pdf', local: true },
  { path: 'a.txt', local: false },
  { path: 'C:a.txt', local: false },
  { path: 'C:/Fake/a.txt', local: false },
  { path: 'C:\\Fake\\..\\a.txt', local: false },
  { path: 'C:\\Fake\\.\\a.txt', local: false },
  { path: '\\\\server\\share\\a.txt', local: false },
  { path: 'C:\\Fake\\', local: false },
];

/** 媒體結果判斷（decide_media_result）用的假訊息清單 Name。 */
export const FAKE_MEDIA_MESSAGES = {
  older: 'Fake Person A, 早安, 上午 9:00',
  failedFile: 'Fake Person B, 檔案, 上午 8:00',
  mine: 'Fake Person B, 圖片, 上午 9:01',
  other: 'Fake other',
  olderLoaded: 'Fake older loaded',
  replaced: 'Fake replaced',
  /** 剛好 8 項（MediaTailSize）的尾端。 */
  eight: Array.from({ length: 8 }, (_, i) => `Fake Person A, 訊息 ${i}, 上午 8:0${i}`),
};

/** 圖片草稿的輸入框 Value（U+FFFC + 換行）。 */
export const IMAGE_DRAFT_VALUE = '\uFFFC\n';

export type FakeFileOutcome = 'sent' | 'paste_failed' | 'enter_lost' | 'dialog_refused' | 'dialog_stuck' | 'alert' | 'unknown';

/** send_to_target 的假檔案：路徑決定檔案檢查與各元件的結果。 */
export const FAKE_SEND_FILES: Record<string, { check: { ok: true; media: 'image' | 'file' } | { ok: false; code: string }; outcome?: FakeFileOutcome }> = {
  'C:\\Fake\\sent.png': { check: { ok: true, media: 'image' }, outcome: 'sent' },
  'C:\\Fake\\sent.pdf': { check: { ok: true, media: 'file' }, outcome: 'sent' },
  'C:\\Fake\\paste failed.png': { check: { ok: true, media: 'image' }, outcome: 'paste_failed' },
  'C:\\Fake\\enter lost.png': { check: { ok: true, media: 'image' }, outcome: 'enter_lost' },
  'C:\\Fake\\dialog refused.pdf': { check: { ok: true, media: 'file' }, outcome: 'dialog_refused' },
  'C:\\Fake\\dialog stuck.pdf': { check: { ok: true, media: 'file' }, outcome: 'dialog_stuck' },
  'C:\\Fake\\alert.pdf': { check: { ok: true, media: 'file' }, outcome: 'alert' },
  'C:\\Fake\\unknown.png': { check: { ok: true, media: 'image' }, outcome: 'unknown' },
  'C:\\Fake\\blocked.exe': { check: { ok: false, code: 'send_file_blocked' } },
  'C:\\Fake\\huge.zip': { check: { ok: false, code: 'send_file_too_large' } },
};
