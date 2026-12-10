// F3〈標註〉的假資料。resolveAgentMentions 的案例照搬 D:\LINEJS\apps\desktop\src\main\services\agent-mentions.test.ts。
const mid = (n: number): string => `u${n.toString(16).padStart(32, '0')}`;
const member = (n: number, name: string) => ({ mid: mid(n), name });
const SELF = mid(999);
const VERSION = '26.6.0.4004';
/** 輸入框裡標註的占位字 U+FFFC。 */
const MARK = String.fromCharCode(0xfffc);

export interface ResolveCase {
  text: string;
  candidates: { mid: string; name: string }[];
  chatType?: string;
  /** 每個標註在 text 裡的文字與 userId。 */
  expected: { slice: string; userId: string }[];
}

export const RESOLVE_CASES: ResolveCase[] = [
  { text: '好的 @小明 這樣可以嗎', candidates: [member(1, '小明'), member(2, '小華')], expected: [{ slice: '@小明', userId: mid(1) }] },
  { text: 'hi @AMY, done', candidates: [member(1, '  amy ')], expected: [{ slice: '@AMY', userId: mid(1) }] },
  { text: '@Amy Lin 你好，@Amy 也看一下，@王(小明) 請看', candidates: [member(1, 'Amy'), member(2, 'Amy Lin'), member(3, '王(小明)')],
    expected: [{ slice: '@Amy Lin', userId: mid(2) }, { slice: '@Amy', userId: mid(1) }, { slice: '@王(小明)', userId: mid(3) }] },
  { text: '@小明明 你好 @小華', candidates: [member(1, '小明明'), member(2, '小明明'), member(3, '小明'), member(4, '小華')],
    expected: [{ slice: '@小華', userId: mid(4) }] },
  { text: '@不存在 你好', candidates: [member(1, '小明')], expected: [] },
  { text: '@Bot Helper 我在', candidates: [{ mid: SELF, name: 'Bot Helper' }, member(1, 'Bot')], expected: [] },
  { text: '@小明', candidates: [{ mid: 'c-group', name: '小明' }, { mid: '成員 1234', name: '小明' }], expected: [] },
  { text: '@Amy', candidates: [{ mid: `p${'1'.repeat(32)}`, name: 'Amy' }], chatType: 'community',
    expected: [{ slice: '@Amy', userId: `p${'1'.repeat(32)}` }] },
  { text: '@Amyx', candidates: [member(1, 'Amy')], expected: [] },
  { text: 'mail me at x@Amy.com', candidates: [member(1, 'Amy')], expected: [] },
  { text: '```ts\n@小明\n```\n@小明', candidates: [member(1, '小明')], expected: [{ slice: '@小明', userId: mid(1) }] },
  { text: '😀😀 @小明 👍 @Bob', candidates: [member(1, '小明'), member(2, 'Bob')],
    expected: [{ slice: '@小明', userId: mid(1) }, { slice: '@Bob', userId: mid(2) }] },
];
export const RESOLVE_SELF = SELF;

/** planMentions：text、成員 → 實際輸入的文字、LineUia 的 mentions、輸入框與訊息清單的預期文字。 */
export const PLAN_CASES = [
  { text: '@amy 收到了嗎', chatType: 'group', candidates: [member(1, 'Amy')],
    expected: { mentions: [{ start: 0, end: 4, name: 'Amy' }], text: '@amy 收到了嗎', inputText: `${MARK} 收到了嗎`, messageText: '@Amy 收到了嗎' } },
  // 「@」前面不是開頭或空白：補一個空白（LINE 只在這兩種位置跳出標註名單）。
  { text: '請看@bob,謝謝', chatType: 'group', candidates: [member(2, 'Bob')],
    expected: { mentions: [{ start: 3, end: 7, name: 'Bob' }], text: '請看 @bob,謝謝', inputText: `請看 ${MARK},謝謝`, messageText: '請看 @Bob,謝謝' } },
  { text: '請 @小明,@Bob 看', chatType: 'room', candidates: [member(1, ' 小明 '), member(2, 'Bob')],
    expected: { mentions: [{ start: 2, end: 5, name: '小明' }, { start: 7, end: 11, name: 'Bob' }], text: '請 @小明, @Bob 看',
      inputText: `請 ${MARK}, ${MARK} 看`, messageText: '請 @小明, @Bob 看' } },
  // 個人聊天沒有標註。
  { text: '@Amy hi', chatType: 'direct', candidates: [member(1, 'Amy')], expected: { mentions: [], text: '@Amy hi', inputText: '@Amy hi', messageText: '@Amy hi' } },
  { text: '@Nobody hi', chatType: 'group', candidates: [member(1, 'Amy')], expected: { mentions: [], text: '@Nobody hi', inputText: '@Nobody hi', messageText: '@Nobody hi' } },
];

/** LineUia --pure mention_input_value（與 planMentions 相同的輸入框規則）及參數檢查、decide_send_result 的 inputText。 */
export const MENTION_PURE_REQUESTS = [
  { command: 'mention_input_value', text: '@amy 收到', mentions: [{ start: 0, end: 4, name: 'Amy' }] },
  { command: 'mention_input_value', text: '請 @小明,@Bob 看', mentions: [{ start: 2, end: 5, name: '小明' }, { start: 6, end: 10, name: 'Bob' }] },
  { command: 'mention_input_value', text: '沒有標註' },
  // name 和 @ 後面的文字不同、範圍重疊：參數錯誤。
  { command: 'mention_input_value', text: '@amy 收到', mentions: [{ start: 0, end: 4, name: 'Ann' }] },
  { command: 'mention_input_value', text: '@a@b', mentions: [{ start: 0, end: 2, name: 'a' }, { start: 1, end: 3, name: 'a' }] },
  // 時限到了輸入框還是標註後的 Value：failed（不是 text）。
  { command: 'decide_send_result', version: VERSION, text: '@Amy 收到', inputText: `${MARK} 收到`, value: `${MARK} 收到`, beforeCount: 1,
    beforeLast: 'old, 下午 9:00', afterCount: 1, afterLast: 'old, 下午 9:00', timedOut: true },
  // 新增一項「@成員名稱 …, 時間」：sent。
  { command: 'decide_send_result', version: VERSION, text: '@Amy 收到', inputText: `${MARK} 收到`, value: '', beforeCount: 1,
    beforeLast: 'old, 下午 9:00', afterCount: 2, afterPrev: 'old, 下午 9:00', afterLast: '@Amy 收到, 下午 9:01', timedOut: false },
];
export const MENTION_PURE_EXPECTED = [
  { ok: true, value: `${MARK} 收到` },
  { ok: true, value: `請 ${MARK},${MARK} 看` },
  { ok: true, value: '沒有標註' },
  { ok: false, code: 'uia_argument_invalid', argument: 'mentions' },
  { ok: false, code: 'uia_argument_invalid', argument: 'mentions' },
  { ok: true, result: 'failed' },
  { ok: true, result: 'sent' },
];
