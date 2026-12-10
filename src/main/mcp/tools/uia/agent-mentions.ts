// F3〈標註〉：agent 寫的「@名稱」對到聊天室成員。
// 來源：D:\LINEJS\apps\desktop\src\main\services\agent-mentions.ts（MentionCandidate、mentionMidPattern、resolveAgentMentions，照搬）
// 與 D:\LINEJS\packages\contracts\src\line.ts 的 OUTGOING_MENTIONS_MAX、OutgoingMention。
// 為了 lint（禁止 `!`）把 text[i]!、name.at(-1)!、解構的 userId! 改成 charAt 與 for…of，結果相同。
// LineBridge 新增：planMentions（LINEJS 在協定層加 MENTION metadata；LineBridge 由 LineUia 在輸入框選名單，所以要給名稱，
// 並算出輸入框與訊息清單上的預期文字）。

/** A chat member the Agent may mention. `name` is the display name shown in the chat history (contact nickname, contact name, member name). */
export interface MentionCandidate { mid: string; name: string }

export const OUTGOING_MENTIONS_MAX = 20;
/** One outgoing mention: UTF-16 code-unit offsets [start, end) of the `@name` text, and the mentioned member's MID. */
export interface OutgoingMention { start: number; end: number; userId: string }

/** A Talk user MID (u) for a Talk chat, a Square community member MID (p) for a community. */
const TALK_MID = /^u[0-9a-fA-F]{32}$/;
const COMMUNITY_MEMBER_MID = /^p[0-9a-fA-F]{32}$/;
export const mentionMidPattern = (chatType: string): RegExp => chatType === 'community' || chatType === 'thread' ? COMMUNITY_MEMBER_MID : TALK_MID;
const WORD_CHAR = /[A-Za-z0-9_]/;
const FENCE = /(^|\n)```[^\n]*\n[\s\S]*?\n```(?=\n|$)/g;

const normalizeName = (name: string): string => name.trim().toLowerCase();

/** [start, end) ranges of fenced code blocks, where `@` is code rather than a mention. */
function fencedRanges(text: string): Array<[number, number]> {
  return [...text.matchAll(FENCE)].map((match) => [match.index, match.index + match[0].length] as [number, number]);
}

/**
 * Converts `@name` in an Agent reply into LINE mention ranges (UTF-16 offsets into `text`; the text itself is not changed).
 *
 * - Only members whose normalized (trimmed, case-insensitive) display name equals the text after `@` are mentioned; the longest
 *   name wins, so names with spaces or punctuation work and "Amy Lin" beats "Amy".
 * - Two different members with the same normalized name are ambiguous: that `@` is left as plain text (no shorter fallback).
 * - `selfMid` and anything that is not a user MID is never mentioned. At most OUTGOING_MENTIONS_MAX mentions are produced.
 * - An ASCII word character directly before `@` (an e-mail address) or directly after a name that ends in one (`@Amyx` for
 *   `Amy`) is not a mention. `@` inside fenced code blocks is ignored.
 */
export function resolveAgentMentions(text: string, candidates: readonly MentionCandidate[], selfMid: string | null = null,
  chatType = 'group'): OutgoingMention[] {
  if (!text.includes('@') || candidates.length === 0) return [];
  const USER_MID = mentionMidPattern(chatType);
  // The Agent's own name takes part in the longest-match contest (as a name that is never mentioned), so "@Bot Helper"
  // is not turned into a mention of a member called "Bot" when the Agent is "Bot Helper".
  const members = new Map<string, { name: string; length: number; mids: Set<string>; self: boolean }>();
  for (const candidate of candidates) {
    const trimmed = candidate.name.trim();
    if (!trimmed || !USER_MID.test(candidate.mid)) continue;
    const key = normalizeName(trimmed);
    const entry = members.get(key) ?? { name: key, length: trimmed.length, mids: new Set<string>(), self: false };
    if (candidate.mid === selfMid) entry.self = true;
    else entry.mids.add(candidate.mid);
    members.set(key, entry);
  }
  const names = [...members.values()].sort((left, right) => right.length - left.length);
  const fences = fencedRanges(text);
  const result: OutgoingMention[] = [];
  for (let at = text.indexOf('@'); at >= 0 && result.length < OUTGOING_MENTIONS_MAX; at = text.indexOf('@', at + 1)) {
    if (fences.some(([start, end]) => at >= start && at < end)) continue;
    if (at > 0 && WORD_CHAR.test(text.charAt(at - 1))) continue;
    for (const entry of names) {
      const end = at + 1 + entry.length;
      if (end > text.length) continue;
      if (text.slice(at + 1, end).toLowerCase() !== entry.name) continue;
      if (WORD_CHAR.test(entry.name.charAt(entry.name.length - 1)) && end < text.length && WORD_CHAR.test(text.charAt(end))) continue;
      if (entry.mids.size === 1 && !entry.self) {
        for (const userId of entry.mids) result.push({ start: at, end, userId });
      }
      // Longest match decides: an ambiguous name is not retried with a shorter one.
      at = end - 1;
      break;
    }
  }
  return result;
}

/** LineBridge 新增：一則文字的標註計畫。 */
export interface MentionPlan {
  /** 交給 LineUia set_text 的標註：text 裡的範圍與成員名稱（去頭尾空白）。 */
  mentions: { start: number; end: number; name: string }[];
  /** 實際輸入的文字：「@名稱」前面不是開頭或空白時補一個空白（LINE 只在這兩種位置跳出標註名單）；mentions 的範圍以它為準。 */
  text: string;
  /** 標註完成後輸入框的 Value：每個「@名稱」換成 U+FFFC（LineUia MentionInputValue 相同規則）。 */
  inputText: string;
  /** 送出後訊息清單上的文字：每個「@名稱」換成「@」加成員名稱（LINE 存的是成員名稱，不是 agent 寫的大小寫）。 */
  messageText: string;
}

/** 有標註的聊天室種類：群組與社群（個人聊天沒有標註名單）。 */
const MENTION_CHAT_TYPES: ReadonlySet<string> = new Set(['group', 'room', 'community', 'thread']);

/** 純函式（LineBridge 新增）：resolveAgentMentions 的結果 → 標註計畫。沒有標註時 mentions 是空的，兩個預期文字都等於 text。 */
export function planMentions(text: string, candidates: readonly MentionCandidate[], selfMid: string | null, chatType: string): MentionPlan {
  const resolved = MENTION_CHAT_TYPES.has(chatType) ? resolveAgentMentions(text, candidates, selfMid, chatType) : [];
  const names = new Map(candidates.map((candidate) => [candidate.mid, candidate.name.trim()]));
  const mentions: MentionPlan['mentions'] = [];
  let typed = '';
  let inputText = '';
  let messageText = '';
  let pos = 0;
  for (const mention of resolved) {
    let before = text.slice(pos, mention.start);
    const previous = mention.start > 0 ? text.charAt(mention.start - 1) : '';
    if (previous !== '' && !/\s/.test(previous)) before += ' ';
    typed += before;
    mentions.push({ start: typed.length, end: typed.length + (mention.end - mention.start), name: names.get(mention.userId) ?? '' });
    typed += text.slice(mention.start, mention.end);
    inputText += `${before}\uFFFC`;
    messageText += `${before}@${names.get(mention.userId) ?? ''}`;
    pos = mention.end;
  }
  const rest = text.slice(pos);
  return { mentions, text: typed + rest, inputText: inputText + rest, messageText: messageText + rest };
}
