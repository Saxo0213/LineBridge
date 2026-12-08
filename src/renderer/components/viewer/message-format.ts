// 來源：D:\LINEJS\apps\desktop\src\renderer\pages\Conversations.tsx（第 49–285 行的 helper）
//   與 D:\LINEJS\apps\desktop\src\renderer\desktop-i18n.ts callSummaryFor（第 168–181 行）。
// 行為不變；文字改用 LineBridge 的 i18n（viewer.* key），型別改用 shared/ipc-contract.ts 的 ViewerMessage。
// 刪除只給送出、Agent、帳號狀態用的 helper（accountComposerStatus、accountHeaderStatusFor、readManualFile、compareRevision、keyOf 的 accountId）。
import type { ViewerMessage } from '../../../shared/ipc-contract.js';
import type { TextArgs, TextKey } from '../../../shared/i18n/index.js';

export type TextFn = <K extends TextKey>(key: K, ...args: TextArgs<K>) => string;

export const conversationKey = (item: { chatType: string; chatId: string }): string => JSON.stringify([item.chatType, item.chatId]);

export const formatMessageTime = (timestamp: string, locale: string): string =>
  new Date(timestamp).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/(上午|下午)(?=\d)/, '$1 ');

export function formatVisibleMessageDate(timestamp: string, now: Date, locale: string): string | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }), month: 'long', day: 'numeric', weekday: 'short' }).format(date);
}

export function formatLatestMessageTime(timestamp: string | null | undefined, now: Date, locale: string, text: TextFn): string | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const dayNumber = (value: Date): number => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86_400_000;
  const daysAgo = dayNumber(now) - dayNumber(date);
  if (daysAgo === 0 || daysAgo < 0) {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
  }
  if (daysAgo === 1) return text('viewer.yesterday');
  return new Intl.DateTimeFormat(locale, date.getFullYear() === now.getFullYear()
    ? { month: 'numeric', day: 'numeric' }
    : { year: 'numeric', month: 'numeric', day: 'numeric' }).format(date);
}

/** Sticker fallback label: 「貼圖」, plus the sticker text unless it is the generic native placeholder. */
export function stickerLabel(text: TextFn, altText: string | null | undefined): string {
  const value = altText?.trim();
  return !value || /^\[?sticker\]?$/i.test(value) ? text('viewer.sticker') : text('viewer.stickerArg0', { arg0: value });
}

export const hasRecalledOriginal = (message: ViewerMessage): boolean => Boolean(message.text?.trim())
  || (message.deletedAtSource && (message.kind === 'sticker' || (message.content != null && message.content.type !== 'unsent')))
  || message.recalledContent != null || message.recalledKind === 'sticker'
  || message.attachments.some((attachment) => attachment.status === 'ready');

// The marker sits in the message metadata immediately above its timestamp; only the label differs.
export const recalledMarkerLabel = (message: ViewerMessage, text: TextFn): string => text(message.deletedAtSource ? 'viewer.deleted' : 'viewer.unsent');

export const chronological = (messages: ViewerMessage[]): ViewerMessage[] =>
  [...messages].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt));

export type MessageMentionRange = { start: number; end: number; userId: string };

export function trimUrlPunctuation(value: string): { url: string; suffix: string } {
  let end = value.length;
  while (end > 0 && /[.,!?;:，。！？；：、…"'”’]/u.test(value[end - 1] ?? '')) end -= 1;
  const pairs: Array<[string, string]> = [['(', ')'], ['[', ']'], ['{', '}']];
  for (const [open, close] of pairs) {
    while (end > 0 && value[end - 1] === close) {
      const candidate = value.slice(0, end);
      if ([...candidate].filter((character) => character === close).length <= [...candidate].filter((character) => character === open).length) break;
      end -= 1;
    }
  }
  return { url: value.slice(0, end), suffix: value.slice(end) };
}

export const LINE_PROFILE_URL = /^line:\/\/nv\/profilePopup\/mid=u[0-9a-f]{32}$/;

export function isHttpUrl(value: string): boolean {
  // eslint-disable-next-line no-control-regex -- 照搬 LINEJS：拒絕含控制字元的網址
  if (value.length > 8192 || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname && !parsed.username && !parsed.password;
  } catch { return false; }
}

export function normalizeMentionRanges(text: string, ranges: readonly MessageMentionRange[] | undefined): MessageMentionRange[] {
  if (!Array.isArray(ranges)) return [];
  const sorted = [...ranges].filter((range) => Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end)
    && range.start >= 0 && range.start < range.end && range.end <= text.length && typeof range.userId === 'string' && range.userId.trim().length > 0)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const normalized: MessageMentionRange[] = [];
  let previousEnd = 0;
  const splitsSurrogatePair = (offset: number): boolean => offset > 0 && offset < text.length
    && text.charCodeAt(offset - 1) >= 0xd800 && text.charCodeAt(offset - 1) <= 0xdbff
    && text.charCodeAt(offset) >= 0xdc00 && text.charCodeAt(offset) <= 0xdfff;
  for (const range of sorted) {
    if (range.start < previousEnd || splitsSurrogatePair(range.start) || splitsSurrogatePair(range.end)) continue;
    normalized.push(range);
    previousEnd = range.end;
  }
  return normalized;
}

/** Unread badge text shared by chat and friend rows; the aria-label keeps the true count. */
export const unreadBadgeText = (count: number): string => count > 999 ? '999+' : String(count);
const PRIVATE_USE_SUPPLEMENTARY = /[\u{F0000}-\u{10FFFF}]/gu;
export const withoutPrivateUse = (value: string): string => value.replace(PRIVATE_USE_SUPPLEMENTARY, '');

/** A bubble run: consecutive messages from one sender, on one local day, each within this gap of the previous. */
export const RUN_GAP_MS = 5 * 60_000;
export const BARE_CONTENT_TYPES: ReadonlySet<string> = new Set(['event', 'contact', 'location', 'rich', 'unsupported']);

export function systemEventLabel(text: TextFn, nativeContentType: number | null, value: string | null, postNotificationType?: 'note' | 'album' | null): string {
  // A chat event with LINE's own rendered line shows only that line; without it the generic label remains.
  if (nativeContentType === 18 && value?.trim()) return value.trim();
  const renderedText = nativeContentType === 16 && value?.trim().toUpperCase() === 'POSTNOTIFICATION' ? null : value;
  const label = nativeContentType === 6 ? text('viewer.call') : nativeContentType === 9 ? text('viewer.gift')
    : nativeContentType === 16 && postNotificationType === 'note' ? text('viewer.postNoteNotification')
      : nativeContentType === 16 && postNotificationType === 'album' ? text('viewer.postAlbumNotification')
        : nativeContentType === 16 ? text('viewer.postNotification') : nativeContentType === 18 ? text('viewer.chatEvent') : undefined;
  return [label, renderedText?.trim() || undefined].filter(Boolean).join(' ') || text('viewer.systemMessage');
}

export function callSummary(text: TextFn, call: { media: 'audio' | 'video' | null; result: string | null; durationMs: number | null },
  direction: 'inbound' | 'outbound'): string {
  if (call.result === 'CANCELED') return direction === 'outbound' ? text('viewer.cancelledCall') : text('viewer.missedCall');
  if (call.result === 'NORMAL' && call.durationMs !== null) {
    const totalSeconds = Math.floor(call.durationMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const duration = hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    return text('viewer.arg0DurationArg1', { arg0: call.media === 'video' ? text('viewer.videoCall') : text('viewer.voiceCall'), arg1: duration });
  }
  return direction === 'outbound' ? text('viewer.noAnswer') : text('viewer.missedCall');
}

export function formatCallLabel(text: TextFn, call: { media: 'audio' | 'video' | null; result: string | null; durationMs: number | null } | null | undefined,
  direction: 'inbound' | 'outbound', nativeContentType: number | null, value: string | null): string {
  if (!call) return systemEventLabel(text, nativeContentType, value);
  return callSummary(text, call, direction);
}

export function chatTypeLabel(text: TextFn, chatType: string): string {
  switch (chatType) {
    case 'direct': return text('viewer.direct');
    case 'group': return text('viewer.group');
    case 'room': return text('viewer.room');
    case 'community': return text('viewer.community');
    case 'thread': return text('viewer.thread');
    default: return text('viewer.room');
  }
}

export function conversationFallbackTitle(text: TextFn, chatType: string): string {
  switch (chatType) {
    case 'direct': return text('viewer.directChat');
    case 'community': return text('viewer.community');
    case 'thread': return text('viewer.thread');
    case 'group': return text('viewer.groupConversation');
    default: return text('viewer.room');
  }
}

/** 每則訊息在時間軸上的排版（Conversations.tsx 時間軸迴圈開頭的判斷，抽成純函式）。 */
export interface MessageLayout {
  dateChanged: boolean;
  runStart: boolean;
  systemLike: boolean;
  senderNotification: boolean;
  recalledOriginal: boolean;
  bare: boolean;
  bubbleTail: boolean;
  showIdentity: boolean;
  showSenderName: boolean;
}

export function messageLayout(message: ViewerMessage, previous: ViewerMessage | undefined, chatType: string): MessageLayout {
  const recalledOriginal = message.deleted && hasRecalledOriginal(message);
  // A recalled row keeps `unsent` as its content; show the preserved original through the normal renderers.
  const shown = recalledOriginal && message.content?.type === 'unsent'
    ? { ...message, content: message.recalledContent ?? null, kind: message.recalledKind ?? message.kind } : message;
  const senderNotification = message.content?.type === 'event' && message.content.nativeContentType === 16
    && (message.postNotificationType === 'note' || message.postNotificationType === 'album');
  const systemLike = message.content?.type === 'event' && !senderNotification;
  const dateChanged = !previous || previous.occurredAt.slice(0, 10) !== message.occurredAt.slice(0, 10);
  const gapMs = previous ? Date.parse(message.occurredAt) - Date.parse(previous.occurredAt) : Number.NaN;
  const runStart = !previous || dateChanged || previous.direction !== message.direction || previous.senderId !== message.senderId
    || new Date(previous.occurredAt).toDateString() !== new Date(message.occurredAt).toDateString()
    || previous.content?.type === 'event' || systemLike || !(gapMs >= 0 && gapMs <= RUN_GAP_MS);
  const showIdentity = message.direction === 'inbound' && runStart && !systemLike;
  // Media, stickers, cards and system events sit on the pane without a coloured bubble.
  // LineBridge 還沒有 sticon 圖片，所以沒有「只有 sticon」的無泡泡情況（LINEJS bareSticons）。
  const bare = shown.kind === 'sticker' || (!senderNotification && shown.content !== null && BARE_CONTENT_TYPES.has(shown.content.type))
    || (message.attachments.length > 0 && !message.text?.trim() && (!message.content || message.content.type === 'media'));
  return {
    dateChanged, runStart, systemLike, senderNotification, recalledOriginal, bare,
    bubbleTail: runStart && !bare,
    showIdentity,
    showSenderName: showIdentity && chatType !== 'direct',
  };
}
