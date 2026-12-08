// find_chat_window 工具測試的假資料：假的工具參數、假 finder 結果、名稱查詢與預期結果。不含任何真實使用者資料。
import { FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT } from './mcp-read.ts';

export const FIND_TITLE = 'Fake Group';
/** 預期內容的假值：只有 FAKE_GROUP_CHAT 在名稱「Fake Group」底下才有。 */
export const FAKE_EXPECTATION = 'fake-expectation';
export const fakeExpectations = (title: string, target: { chatType: string; chatId: string }): string | null =>
  title === FIND_TITLE && target.chatType === 'group' && target.chatId === FAKE_GROUP_CHAT ? FAKE_EXPECTATION : null;

export const UNEXPECTED_FINDER_RESULT = { ok: false as const, code: 'unexpected' };

// ── 參數檢查 ──
export const ANY_FINDER_RESULT = { ok: true as const, title: 'x' };
export const INVALID_FIND_ARGS: Record<string, unknown>[] =[{}, { title: '' }, { title: '   ' }, { title: 'a'.repeat(1001) }, { title: FIND_TITLE, chatId: 'c1' },
  { title: FIND_TITLE, chatType: 'group' }, { title: FIND_TITLE, chatType: 'bogus', chatId: 'c1' }, { title: FIND_TITLE, extra: 1 }, { title: 5 }];
export const INVALID_INPUT_ERROR = 'INVALID_INPUT:find_window_invalid_input';

// ── 結果形狀 ──
export const OPENED_WINDOW = {
  title: FIND_TITLE, window: 'main', alreadyOpen: false, titleMatch: 'group_suffix', chatKind: 'group', contentVerified: false, lineVersion: '1',
};
export const TITLE_ONLY_ARGS = { title: FIND_TITLE };
/** finder 的成功回應：開好的視窗，以及只帶 ok（名稱由 finder 收到的名稱補上）。 */
export const FINDER_OK = { ok: true as const };
export const OPENED_FINDER_RESULT = { ...FINDER_OK, ...OPENED_WINDOW };
export const AMBIGUOUS_CANDIDATES = [{ index: 0, chatName: FIND_TITLE }, { index: 1, chatName: null }];
export const AMBIGUOUS_FINDER_RESULT = { ok: false as const, code: 'chat_window_ambiguous', candidates: AMBIGUOUS_CANDIDATES };
export const AMBIGUOUS_TOOL_EXPECTED = { error: { code: 'chat_window_ambiguous', candidates: AMBIGUOUS_CANDIDATES } };

// ── 指定聊天室 ──
export const GROUP_TARGET_ARGS = { title: FIND_TITLE, chatType: 'group', chatId: FAKE_GROUP_CHAT };
export const GROUP_TARGET_EXPECTED = { title: FIND_TITLE };
export const MISMATCHED_TARGET_ARGS = { title: FIND_TITLE, chatType: 'direct', chatId: FAKE_DIRECT_CHAT };
export const TARGET_MISMATCH_EXPECTED = { error: { code: 'find_window_target_mismatch' } };

// ── MessageQueryRepository.listTargetsByExactName ──
export const EXACT_NAME_CASES: { name: string; expected: { chatType: string; chatId: string }[] }[] = [
  { name: 'Fake Group', expected: [{ chatType: 'group', chatId: FAKE_GROUP_CHAT }] },
  { name: 'Fake Buddy', expected: [{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }] },
  { name: 'Fake Friend', expected: [{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }] },
];
/** 不是部分比對、不分大小寫以外的寫法都不算；沒有 1:1 聊天室的聯絡人不算。 */
export const NON_MATCHING_NAMES = ['fake group', 'Fake', 'Fake Group ', 'Fake Sender'];
export const EXPECTED_NO_TARGETS: readonly unknown[] = [];

/** 把隱藏的群組改名成同名，再加一個同名 1:1 聊天室。 */
export const SAME_NAME_HIDDEN_CHAT = FAKE_HIDDEN_CHAT;
export const SAME_NAME_DIRECT_ROW = { chatType: 'direct', chatId: 'ufake0000000000000000000000000000b', title: FIND_TITLE, updatedMinutes: 60 };
export const SAME_NAME_EXPECTED = [
  { chatType: 'direct', chatId: 'ufake0000000000000000000000000000b' },
  { chatType: 'group', chatId: FAKE_GROUP_CHAT },
  { chatType: 'group', chatId: FAKE_HIDDEN_CHAT },
];
