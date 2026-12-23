// F8 檢視器的讀取（T7.1 的一部分，2026-12-08 使用者決定先做 UI）。
// 來源：
//   - D:\LINEJS\packages\database\src\message-repository.ts listMessages（約第 1647–1733 行）：分頁、收回原文、編輯紀錄、reaction、聊天事件名稱
//   - D:\LINEJS\apps\desktop\src\main\connected-facade.ts listMessages（約第 5216–5350 行）：方向、寄件者名稱、回覆摘要、附件，組成 TimelineMessage
//   - D:\LINEJS\apps\desktop\src\main\services\health-service.ts mapConversation、contentPreview、kindPreview（約第 36–169 行）：聊天室列表的摘要
// 改寫成 SQLite 同步版，刪除 LineBridge 沒有的部分：
// - account_id、line_accounts（一台機器一個帳號；own_mid 由 meta 的選定來源帶入，帳號名稱沒有保存）。
// - markConversationRead（F8 只讀；未讀數照官方 LINE）、agent_jobs、read_count 的 message_read_positions 來源（〔補強〕改從官方列的 `_readCount` 讀，見 native-read-count.ts）、
//   頭像與 sticon 圖片（要等 T7.2 的 lb-attachment protocol）、附件的 External Monitor 過期與手動下載判斷（LineBridge 沒有手動下載）。
// - reaction 的名稱查詢改用 loadChatEventNames（同一套名稱順位；帳號擁有者的名稱 LineBridge 沒有保存）。
// - 回覆對象的寄件者名稱用 SENDER_NAME_SQL（LINEJS REPLY_SENDER_NAME_SQL 的差別只在頭像欄位）。
// search 來源：D:\LINEJS\packages\database\src\message-repository.ts searchMessages（約第 1592–1645 行）。
// - 範圍固定為一個聊天室（LINEJS 的 key）；account／scope／lineage、senderId、from／to、hasAttachment、attachmentKind 條件
//   F8 的搜尋用不到，不搬。position(lower(x) in lower(y)) > 0 → instr(lb_lower(y), lb_lower(x)) > 0（同 message-query.ts）。
// - 編輯紀錄不另開 getRevisions：listMessages 的 edited.versions 已帶出（LINEJS 也是在 listMessages 一起讀）。
import type { DatabaseSync, SQLInputValue } from '../sqlite.js';
import type { ChatType } from '../../../shared/contracts/account.js';
import { MessageContentSchema, normalizeMentionRanges, type MessageContent, type MessageKind } from '../../../shared/contracts/line.js';
import { NativeSourceEnvelopeSchema, type NativeSourceEnvelope } from '../../../shared/contracts/native-source.js';
import { nativeReadCount } from './native-read-count.js';
import { VIEWER_PAGE_LIMIT_MAX, VIEWER_SEARCH_LIMIT_MAX, type ViewerAttachment, type ViewerConversation, type ViewerMessage,
  type ViewerMessagePage, type ViewerSearchInput, type ViewerSearchResult } from '../../../shared/ipc-contract.js';
import { bridgeLiveMessage, bridgeNativeEnvelope, liveChatEventMids, loadChatEventNames, messageEditMarkerFromRaw, nativeMessageText,
  postNotificationSubtypeFromRaw } from './content-bridge.js';
import { ACCOUNT_JOIN, AGENT_TEXT_SQL, CONVERSATION_TITLE_SQL, MESSAGE_SCOPE_WHERE_SQL, OWN_MESSAGE_SQL, PEER_CONTACT_JOIN, SENDER_CONTACT_JOIN,
  SENDER_NAME_SQL } from './message-query.js';
import { MetaRepository } from './meta.js';
import { nativeReactions } from './native-reactions.js';
import { parseLineStickerDescriptor } from './sticker-descriptor.js';

type Row = Record<string, unknown>;

/** LINEJS message-repository.ts 的常數。 */
const RECALL_ORIGINAL_MAX_BYTES = 262144;
const EDIT_VERSIONS_MAX = 20;
const EDIT_VERSION_TEXT_MAX = 4000;
/** connected-facade.ts：reaction 的上限。 */
const REACTION_GROUPS_MAX = 20;
const REACTION_COUNT_MAX = 10000;
const REACTOR_NAMES_MAX = 50;
const REACTOR_NAME_CHARS_MAX = 100;
/** connected-facade.ts：回覆摘要的字數上限。 */
const REPLY_PREVIEW_CHARS = 80;
/** 一頁最多幾則（LINEJS 時間軸一次載入 75 則）；值在 shared/ipc-contract.ts，IPC 驗證與 renderer 共用。 */
export { VIEWER_PAGE_LIMIT_MAX };

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Unexpected database value');
  return value;
}
function textOrNull(value: unknown): string | null { return value === null || value === undefined ? null : text(value); }
function num(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  throw new Error('Unexpected database value');
}
function json(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  try { return JSON.parse(text(value)) as unknown; } catch { return null; }
}
function content(value: unknown): MessageContent | null {
  const parsed = MessageContentSchema.safeParse(json(value));
  return parsed.success ? parsed.data : null;
}
/**
 * 〔補強〕（2026-12-09）：只保留文字真的不同的舊版本。0.1.9 以前已讀數、反應一變就存一份舊版本（文字相同），
 * 那些不是編輯；去掉和下一個版本（最後一個和目前文字）相同的版本，舊資料也不會再被標成「已編輯」。
 */
export function editVersions<T extends { text: string }>(versions: readonly T[], current: string | null): T[] {
  return versions.filter((version, index) => version.text !== (versions[index + 1]?.text ?? current));
}

function parseRecallOriginal(value: unknown): NativeSourceEnvelope | null {
  const parsed = NativeSourceEnvelopeSchema.safeParse(json(value));
  return parsed.success ? parsed.data : null;
}

// ── health-service.ts ──
/**
 * 摘要用的文字（F7：跟隨儀表板的介面語言，由系統組合時從文字表帶入）。預設值是 LINEJS 的繁中文字。LineBridge 新增。
 * withStatus 把附件名稱和下載狀態組成一段（繁中「名稱（狀態）」）。
 */
export interface PreviewLabels {
  image: string; video: string; audio: string; file: string; sticker: string;
  queued: string; downloading: string; failed: string; expired: string;
  call: string; gift: string; postNotification: string; chatEvent: string; postNote: string; postAlbum: string; systemMessage: string;
  unsent: string; deleted: string; rich: string; contact: string; location: string; unsupported: string; messageContent: string;
  withStatus(name: string, status: string): string;
}
export const ZH_TW_PREVIEW_LABELS: PreviewLabels = {
  image: '圖片', video: '影片', audio: '語音', file: '檔案', sticker: '貼圖',
  queued: '等待下載', downloading: '下載中', failed: '下載失敗', expired: '已過期',
  call: '通話', gift: '禮物', postNotification: '貼文通知', chatEvent: '聊天事件', postNote: '記事本通知', postAlbum: '相簿通知', systemMessage: '系統訊息',
  unsent: '已收回訊息', deleted: '已刪除訊息', rich: '圖文訊息', contact: 'LINE 聯絡人', location: '位置', unsupported: '此訊息類型尚未支援',
  messageContent: '訊息內容',
  withStatus: (name, status) => `${name}（${status}）`,
};

const attachmentKindLabel = (labels: PreviewLabels, kind: ViewerAttachment['kind']): string => labels[kind];
const attachmentStatusLabel = (labels: PreviewLabels, status: ViewerAttachment['status']): string => status === 'ready' ? '' : labels[status];
const systemEventLabel = (labels: PreviewLabels, nativeContentType: number): string | undefined =>
  ({ 6: labels.call, 9: labels.gift, 16: labels.postNotification, 18: labels.chatEvent } as Readonly<Record<number, string>>)[nativeContentType];

/** Conversation-list label for a projected content type that has no text body. */
function contentPreview(value: MessageContent | null | undefined, postNotificationType: 'note' | 'album' | null | undefined,
  labels: PreviewLabels): string | null {
  switch (value?.type) {
    case undefined: return null;
    case 'event': return (value.nativeContentType === 16 && postNotificationType === 'note' ? labels.postNote : undefined)
      ?? (value.nativeContentType === 16 && postNotificationType === 'album' ? labels.postAlbum : undefined)
      ?? (value.nativeContentType === 18 ? value.text?.trim() || undefined : undefined)
      ?? (value.nativeContentType === null ? undefined : systemEventLabel(labels, value.nativeContentType))
      ?? (value.nativeContentType === 0 ? value.text?.trim() || null : null) ?? labels.systemMessage;
    case 'unsent': return labels.unsent;
    case 'rich': return labels.rich;
    case 'contact': return labels.contact;
    case 'location': return labels.location;
    case 'unsupported': return labels.unsupported;
    case 'media': return null;
  }
}

/** Conversation-list label for a media-only message (no text, attachment row or projected content), e.g. a native sticker. */
export function kindPreview(kind: string | null | undefined, labels: PreviewLabels = ZH_TW_PREVIEW_LABELS): string | null {
  switch (kind) {
    case 'sticker': return labels.sticker;
    case 'image': return labels.image;
    case 'video': return labels.video;
    case 'audio': return labels.audio;
    case 'file': return labels.file;
    case 'contact': return labels.contact;
    case 'location': return labels.location;
    default: return null;
  }
}

const PRIVATE_USE_SUPPLEMENTARY = /[\u{F0000}-\u{10FFFF}]/gu;

export interface LatestMessageFacts {
  text: string | null;
  kind: string | null;
  content: MessageContent | null;
  sourceDeleted: boolean;
  postNotificationType: 'note' | 'album' | null;
  attachment: { kind: ViewerAttachment['kind']; name: string | null; status: ViewerAttachment['status'] } | null;
}

/**
 * mapConversation 的摘要文字。LINEJS 把 sticon 換成佔位圖；LineBridge 還沒有 sticon 圖片，所以直接移除私用區字元
 * （LINEJS 列表顯示時同樣移除，withoutPrivateUse）。
 */
export function conversationPreview(latest: LatestMessageFacts, labels: PreviewLabels = ZH_TW_PREVIEW_LABELS): string | null {
  const postPlaceholder = latest.content?.type === 'event' && latest.content.nativeContentType === 16
    && latest.text?.trim().toUpperCase() === 'POSTNOTIFICATION';
  // A call event shows the localized call text, never the raw LINE prose such as 'Call History : 138000 millisecs'.
  const callEvent = latest.content?.type === 'event' && latest.content.nativeContentType === 6;
  const plain = latest.text ? latest.text.replace(PRIVATE_USE_SUPPLEMENTARY, '').trim() : '';
  const shown = postPlaceholder || callEvent ? '' : plain;
  const attachment = latest.attachment
    ? latest.attachment.kind === 'image' ? labels.image : latest.attachment.name?.trim() || attachmentKindLabel(labels, latest.attachment.kind)
    : null;
  const status = latest.attachment && latest.attachment.kind !== 'image' ? attachmentStatusLabel(labels, latest.attachment.status) : '';
  const postNotificationType = latest.content?.type === 'event' && latest.content.nativeContentType === 16 && !latest.sourceDeleted
    ? latest.postNotificationType : null;
  return latest.sourceDeleted ? labels.deleted : latest.content?.type === 'unsent' ? labels.unsent
    : shown || (attachment ? status ? labels.withStatus(attachment, status) : attachment : null) || contentPreview(latest.content, postNotificationType, labels)
      || kindPreview(latest.kind, labels);
}

function attachmentStatus(value: unknown): ViewerAttachment['status'] {
  const status = text(value);
  if (status === 'queued' || status === 'downloading' || status === 'ready' || status === 'failed' || status === 'expired') return status;
  throw new Error('Unexpected attachment status');
}

export interface ViewerMessageQuery {
  chatType: ChatType;
  chatId: string;
  /** 上一頁回傳的 olderCursor（該頁最舊一則的 message_id）；null 表示最新一頁。 */
  cursor: string | null;
  limit: number;
}

export class ViewerRepository {
  /** labels：每次讀取時取目前介面語言的摘要文字（切換語言後不用重建）。 */
  constructor(private readonly db: DatabaseSync, private readonly labels: () => PreviewLabels = () => ZH_TW_PREVIEW_LABELS) {}

  private all(sql: string, params: Record<string, SQLInputValue>): Row[] {
    return this.db.prepare(sql).all(params) as Row[];
  }

  private ownMid(): string | null {
    return new MetaRepository(this.db).getSelectedExternalSource()?.ownMid ?? null;
  }

  /** 左欄：全部聊天室，最新訊息在前（LINEJS 預設排序「收到的時間」）。 */
  listConversations(): ViewerConversation[] {
    const rows = this.all(
      `SELECT c.chat_type,
              c.chat_id,
              COALESCE(${CONVERSATION_TITLE_SQL}, '') AS title,
              c.unread_count,
              lm.occurred_at AS latest_occurred_at,
              lm.text_content AS latest_text,
              lm.kind AS latest_kind,
              lm.content AS latest_content,
              lm.raw AS latest_raw,
              (lm.message_id IS NOT NULL AND json_type(lm.raw, '$.sourceDeleted') IS NOT NULL) AS latest_source_deleted,
              (SELECT json_object('kind', a.kind, 'name', a.name, 'status', a.status)
               FROM attachments a
               WHERE a.chat_type = lm.chat_type AND a.chat_id = lm.chat_id AND a.message_id = lm.message_id
               ORDER BY a.created_at ASC, a.attachment_id ASC LIMIT 1) AS latest_attachment
       FROM conversations c
       ${PEER_CONTACT_JOIN}
       LEFT JOIN messages lm ON lm.rowid = (
         SELECT m.rowid FROM messages m
         WHERE m.chat_type = c.chat_type AND m.chat_id = c.chat_id AND ${MESSAGE_SCOPE_WHERE_SQL}
         ORDER BY m.occurred_at DESC, m.message_id DESC LIMIT 1)
       ORDER BY COALESCE(lm.occurred_at, 0) DESC, c.chat_type ASC, c.chat_id ASC`,
      {},
    );
    return rows.map((row) => {
      const hasLatest = row.latest_occurred_at !== null && row.latest_occurred_at !== undefined;
      const attachment = json(row.latest_attachment) as { kind: ViewerAttachment['kind']; name: string | null; status: unknown } | null;
      const raw = json(row.latest_raw);
      return {
        chatType: text(row.chat_type) as ChatType,
        chatId: text(row.chat_id),
        title: text(row.title),
        unreadCount: num(row.unread_count),
        latestMessageAt: hasLatest ? new Date(num(row.latest_occurred_at)).toISOString() : null,
        latestMessagePreview: hasLatest ? conversationPreview({
          text: textOrNull(row.latest_text),
          kind: textOrNull(row.latest_kind),
          content: content(row.latest_content),
          sourceDeleted: num(row.latest_source_deleted) === 1,
          postNotificationType: postNotificationSubtypeFromRaw(raw),
          attachment: attachment ? { kind: attachment.kind, name: attachment.name, status: attachmentStatus(attachment.status) } : null,
        }, this.labels()) : null,
      };
    });
  }

  /** 右欄：一頁訊息，由舊到新；olderCursor 是再往前一頁的位置。 */
  listMessages(input: ViewerMessageQuery): ViewerMessagePage {
    const limit = Math.max(1, Math.min(VIEWER_PAGE_LIMIT_MAX, Math.trunc(input.limit)));
    const ownMid = this.ownMid();
    const rows = this.all(
      `SELECT m.message_id, m.sender_id, m.text_content, m.content, m.occurred_at, m.kind, m.raw, m.mention_ranges,
              m.reply_to_message_id,
              (json_type(m.raw, '$.sourceDeleted') IS NOT NULL) AS source_deleted,
              CASE WHEN length(CAST(json_extract(m.raw, '$.recall.original') AS BLOB)) <= ${RECALL_ORIGINAL_MAX_BYTES}
                THEN json_extract(m.raw, '$.recall.original') END AS recall_original,
              COALESCE(${OWN_MESSAGE_SQL}, 0) AS is_own,
              ${SENDER_NAME_SQL} AS sender_name,
              (SELECT json_group_array(json_object(
                  'id', a.attachment_id,
                  'kind', a.kind,
                  'name', COALESCE(NULLIF(trim(a.name), ''), ''),
                  'mimeType', COALESCE(a.mime_type, 'application/octet-stream'),
                  'sizeBytes', COALESCE(a.size_bytes, 0),
                  'status', a.status
                ) ORDER BY a.created_at ASC, a.attachment_id ASC)
               FROM attachments a
               WHERE a.chat_type = m.chat_type AND a.chat_id = m.chat_id AND a.message_id = m.message_id) AS attachments
       FROM messages m
       ${ACCOUNT_JOIN}
       JOIN conversations c ON c.chat_type = m.chat_type AND c.chat_id = m.chat_id
       LEFT JOIN conversation_members cm ON cm.chat_type = m.chat_type AND cm.chat_id = m.chat_id AND cm.member_id = m.sender_id
       ${SENDER_CONTACT_JOIN}
       ${PEER_CONTACT_JOIN}
       WHERE m.chat_type = $chatType AND m.chat_id = $chatId AND ${MESSAGE_SCOPE_WHERE_SQL}
         AND ($before IS NULL OR (m.occurred_at, m.message_id) < (
           SELECT occurred_at, message_id FROM messages
           WHERE chat_type = $chatType AND chat_id = $chatId AND message_id = $before))
       ORDER BY m.occurred_at DESC, m.message_id DESC
       LIMIT $limit`,
      { ownMid, chatType: input.chatType, chatId: input.chatId, before: input.cursor, limit: limit + 1 },
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const olderCursor = rows.length > limit && last ? text(last.message_id) : null;
    const ids = page.map((row) => text(row.message_id));

    // 聊天事件（type 18）的成員名稱：一頁查一次。
    const raws = new Map(page.map((row) => [text(row.message_id), json(row.raw)] as const));
    const eventMids = [...new Set([...raws.values()].flatMap((raw) => liveChatEventMids(raw)))].slice(0, 10_500);
    const chatEventNames = eventMids.length > 0 ? loadChatEventNames(this.db, input.chatType, input.chatId, eventMids) : undefined;

    // reaction：一頁查一次名稱。
    const reactionsByMessage = new Map([...raws].map(([id, raw]) => [id, nativeReactions(raw)] as const).filter(([, list]) => list.length > 0));
    const reactorIds = [...new Set([...reactionsByMessage.values()].flatMap((list) => list.flatMap((group) => group.reactorIds)))];
    const reactorNames = reactorIds.length > 0 ? loadChatEventNames(this.db, input.chatType, input.chatId, reactorIds) : new Map<string, string>();
    const nameOf = (mid: string): string => reactorNames.get(mid) ?? `…${mid.slice(-4)}`;

    // 編輯紀錄：每則最新 EDIT_VERSIONS_MAX 個較早的版本，由舊到新。
    const revisionsByMessage = new Map<string, Array<{ text: string; until: number }>>();
    if (ids.length > 0) {
      const revisions = this.all(
        `SELECT message_id, text, revised_at FROM (
           SELECT r.message_id, substr(r.text_content, 1, ${EDIT_VERSION_TEXT_MAX}) AS text, r.revised_at, r.revision_id,
             row_number() OVER (PARTITION BY r.message_id ORDER BY r.revised_at DESC, r.revision_id DESC) AS rank_no
           FROM message_revisions r
           WHERE r.message_id IN (SELECT value FROM json_each($ids)) AND r.text_content IS NOT NULL) ranked
         WHERE rank_no <= ${EDIT_VERSIONS_MAX}
         ORDER BY revised_at ASC, revision_id ASC`,
        { ids: JSON.stringify(ids) },
      );
      for (const row of revisions) {
        const list = revisionsByMessage.get(text(row.message_id)) ?? [];
        list.push({ text: text(row.text), until: num(row.revised_at) });
        revisionsByMessage.set(text(row.message_id), list);
      }
    }

    // 回覆對象：一頁查一次。
    const replyIds = [...new Set(page.map((row) => textOrNull(row.reply_to_message_id)).filter((id): id is string => id !== null))];
    const replies = new Map<string, Row>();
    if (replyIds.length > 0) {
      const quoted = this.all(
        `SELECT m.message_id, m.sender_id, m.text_content, m.kind,
                COALESCE(${OWN_MESSAGE_SQL}, 0) AS is_own,
                ${SENDER_NAME_SQL} AS sender_name
         FROM messages m
         ${ACCOUNT_JOIN}
         JOIN conversations c ON c.chat_type = m.chat_type AND c.chat_id = m.chat_id
         LEFT JOIN conversation_members cm ON cm.chat_type = m.chat_type AND cm.chat_id = m.chat_id AND cm.member_id = m.sender_id
         ${SENDER_CONTACT_JOIN}
         ${PEER_CONTACT_JOIN}
         WHERE m.chat_type = $chatType AND m.chat_id = $chatId AND m.message_id IN (SELECT value FROM json_each($ids))`,
        { ownMid, chatType: input.chatType, chatId: input.chatId, ids: JSON.stringify(replyIds) },
      );
      for (const row of quoted) replies.set(text(row.message_id), row);
    }

    const messages = [...page].reverse().map((row): ViewerMessage => {
      const messageId = text(row.message_id);
      const raw = raws.get(messageId);
      const textContent = textOrNull(row.text_content);
      const sourceDeleted = num(row.source_deleted) === 1;
      const stored = content(row.content);
      const projected = chatEventNames && liveChatEventMids(raw).length > 0
        ? bridgeLiveMessage({ raw, names: chatEventNames })?.content ?? stored : stored;
      const kind = text(row.kind) as MessageKind;
      // Display-only original recovered from the stored pre-recall envelope; never written back to `content`.
      const recallOriginal = parseRecallOriginal(row.recall_original);
      const recalledBridge = recallOriginal ? bridgeNativeEnvelope(recallOriginal) : null;
      const recalledText = recallOriginal ? nativeMessageText(recallOriginal) : null;
      const recalledSticker = recallOriginal && recalledBridge?.kind === 'sticker' ? parseLineStickerDescriptor({ native: recallOriginal }) : null;
      const versions = editVersions(revisionsByMessage.get(messageId) ?? [], textContent);
      const own = num(row.is_own) === 1;
      const readCount = own ? nativeReadCount(raw) : null;
      const marker = messageEditMarkerFromRaw(raw);
      const lastVersion = versions.at(-1);
      const editedAt = marker.updatedTime !== null && Number.isFinite(marker.updatedTime) ? marker.updatedTime : lastVersion?.until ?? null;
      const reactions = reactionsByMessage.get(messageId);
      const replyToMessageId = textOrNull(row.reply_to_message_id);
      const quoted = replyToMessageId ? replies.get(replyToMessageId) : undefined;
      const attachments = (json(row.attachments) as Array<Record<string, unknown>> | null) ?? [];
      return {
        chatType: input.chatType,
        chatId: input.chatId,
        messageId,
        senderId: text(row.sender_id),
        senderName: textOrNull(row.sender_name) ?? text(row.sender_id),
        text: textContent?.trim() || !recalledText ? textContent : recalledText,
        occurredAt: new Date(num(row.occurred_at)).toISOString(),
        direction: num(row.is_own) === 1 ? 'outbound' : 'inbound',
        mentionRanges: normalizeMentionRanges(textContent, json(row.mention_ranges)),
        kind,
        content: projected,
        postNotificationType: postNotificationSubtypeFromRaw(raw),
        sticker: (kind === 'sticker' ? parseLineStickerDescriptor(raw) : null) ?? recalledSticker,
        replyToMessageId,
        replyTo: quoted ? (() => {
          const preview = textOrNull(quoted.text_content)?.trim();
          const characters = preview ? Array.from(preview) : [];
          return {
            messageId: text(quoted.message_id),
            senderId: text(quoted.sender_id),
            senderName: textOrNull(quoted.sender_name) ?? text(quoted.sender_id),
            direction: num(quoted.is_own) === 1 ? 'outbound' as const : 'inbound' as const,
            preview: preview
              ? characters.length > REPLY_PREVIEW_CHARS ? `${characters.slice(0, REPLY_PREVIEW_CHARS - 1).join('')}…` : preview
              : kindPreview(textOrNull(quoted.kind), this.labels()) ?? this.labels().messageContent,
          };
        })() : null,
        deleted: stored?.type === 'unsent' || sourceDeleted,
        deletedAtSource: sourceDeleted,
        ...(reactions ? { reactions: reactions.slice(0, REACTION_GROUPS_MAX).map((group) => ({
          kind: group.kind,
          ...(group.productId ? { productId: group.productId } : {}),
          ...(group.emojiId ? { emojiId: group.emojiId } : {}),
          count: Math.min(group.count, REACTION_COUNT_MAX),
          reactorNames: group.reactorIds.map(nameOf).slice(0, REACTOR_NAMES_MAX).map((name) => name.slice(0, REACTOR_NAME_CHARS_MAX)),
          ...(ownMid !== null && group.reactorIds.includes(ownMid) ? { own: true } : {}),
        })) } : {}),
        recalledContent: recalledBridge?.content?.type === 'unsent' ? null : recalledBridge?.content ?? null,
        recalledKind: recalledBridge?.kind ?? null,
        edited: versions.length === 0 && !marker.edited ? null : {
          editedAt: editedAt === null ? null : new Date(editedAt).toISOString(),
          versions: versions.map((version) => ({ text: version.text, until: new Date(version.until).toISOString() })),
        },
        attachments: attachments.map((attachment) => ({
          id: text(attachment.id),
          kind: text(attachment.kind) as ViewerAttachment['kind'],
          name: text(attachment.name),
          mimeType: text(attachment.mimeType),
          sizeBytes: num(attachment.sizeBytes),
          status: attachmentStatus(attachment.status),
        })),
        readCount: readCount !== null && readCount > 0 ? readCount : null,
      };
    });
    return { messages, olderCursor };
  }

  /** 上方搜尋：目前聊天室內符合文字的訊息，新到舊，最多 limit 則。 */
  search(input: ViewerSearchInput): ViewerSearchResult[] {
    const limit = Math.max(1, Math.min(VIEWER_SEARCH_LIMIT_MAX, Math.trunc(input.limit)));
    const rows = this.all(
      `SELECT m.chat_type, m.chat_id, m.message_id, m.sender_id,
              ${SENDER_NAME_SQL} AS sender_name,
              COALESCE(${OWN_MESSAGE_SQL}, 0) AS is_own,
              ${CONVERSATION_TITLE_SQL} AS conversation_title, ${AGENT_TEXT_SQL} AS text_content, m.occurred_at
       FROM messages m
       ${ACCOUNT_JOIN}
       LEFT JOIN conversations c ON c.chat_type = m.chat_type AND c.chat_id = m.chat_id
       LEFT JOIN conversation_members cm ON cm.chat_type = m.chat_type AND cm.chat_id = m.chat_id AND cm.member_id = m.sender_id
       ${SENDER_CONTACT_JOIN}
       ${PEER_CONTACT_JOIN}
       WHERE ${MESSAGE_SCOPE_WHERE_SQL}
         AND m.chat_type = $chatType
         AND m.chat_id = $chatId
         AND (instr(lb_lower(coalesce(${AGENT_TEXT_SQL}, '')), lb_lower($text)) > 0
           OR instr(lb_lower(coalesce(${SENDER_NAME_SQL}, '')), lb_lower($text)) > 0
           OR instr(lb_lower(coalesce(${CONVERSATION_TITLE_SQL}, '')), lb_lower($text)) > 0
           OR (m.chat_type NOT IN ('community', 'thread')
             AND (instr(lb_lower(coalesce(sender_contact.nickname, '')), lb_lower($text)) > 0
               OR instr(lb_lower(coalesce(sender_contact.display_name, '')), lb_lower($text)) > 0))
           OR instr(lb_lower(coalesce(peer_contact.nickname, '')), lb_lower($text)) > 0
           OR instr(lb_lower(coalesce(peer_contact.display_name, '')), lb_lower($text)) > 0)
       ORDER BY m.occurred_at DESC, m.message_id DESC LIMIT $limit`,
      { ownMid: this.ownMid(), chatType: input.chatType, chatId: input.chatId, text: input.text, limit },
    );
    return rows.map((row) => ({
      chatType: text(row.chat_type) as ChatType,
      chatId: text(row.chat_id),
      messageId: text(row.message_id),
      senderId: text(row.sender_id),
      senderName: textOrNull(row.sender_name),
      direction: num(row.is_own) === 1 ? 'outbound' : 'inbound',
      conversationTitle: textOrNull(row.conversation_title),
      text: textOrNull(row.text_content),
      occurredAt: new Date(num(row.occurred_at)).toISOString(),
    }));
  }
}
