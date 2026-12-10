// F4 讀取工具的查詢（list_targets、query_target_messages、query_target_messages_by_time、list_active_chats、read_message_attachment）。
// 來源：D:\LINEJS\packages\database\src\message-repository.ts
//   - listConversationTargets（約第 2555–2669 行）
//   - listActiveChats（約第 2886–2961 行）
//   - queryTargetMessages／queryTargetMessagePage／queryTargetMessageRows（約第 2963–3182 行）
//   - getReadableMessageAttachment（約第 2847–2862 行）
//   - AGENT_MASKED_SQL、AGENT_TEXT_SQL、MEMBER_EVENT_SQL、eventRawHasIdSql、eventLineHasNameSql、MESSAGE_DIRECTION_SQL、
//     messageScopeWhereSql、messageFilterWhereSql、ATTACHMENT_DISPLAY_NAME_SQL（約第 217–366 行）
// 以及 D:\LINEJS\packages\database\src\name-resolution.ts 的 SENDER_CONTACT_JOIN、PEER_CONTACT_JOIN、ownMessageSql、
// conversationTitleSql、senderNameSql、MEMBER_NAME_SQL、FULL_NAME_FRAGMENTS。
//
// 改寫成 SQLite 同步版，刪除 LineBridge 沒有的部分：
// - account_id、line_accounts、Agent lineage（expandAgentLineage、mergeLineageConversations、lineageOrder）：一台機器只有一個帳號。
//   la.own_mid 改由 meta 表的選定來源（MetaRepository.getSelectedExternalSource().ownMid）帶入；
//   la.display_name（帳號名稱）LineBridge 沒有保存，固定為 NULL。
// - conversationScope、extraConversationScopes（token 範圍）、ownLineNamesOnly（非管理者的名稱隱私；LineBridge 只有使用者本人，用 FULL 規則）。
// - '__local_agent_room__' 排除（LineBridge 沒有 Agent room）。
// - listConversationTargets 的 chatTypes、currentAccountOnly（只給 LINEJS 送出目標用）。
// PostgreSQL → SQLite 的對應（結果不變）：
// - position(lower(x) in lower(y)) > 0 → instr(lb_lower(y), lb_lower(x)) > 0。lb_lower 是 connection.ts 註冊的 Unicode 小寫函式
//   （PostgreSQL lower() 的語意；SQLite 內建 lower() 只轉 ASCII）。`~` 正規式改在 JS 判斷後以參數傳入。
// - jsonb ->>、?、jsonb_agg → json_extract、json_type、json_group_array；時間欄位是 ms 整數，回傳時轉成 ISO 字串。
// - 訊息的附件改用相關子查詢彙整（LINEJS 是 LEFT JOIN + GROUP BY），排序相同。
// LineBridge 新增：listConversationTargets、listActiveChats 的 offset（讀取工具過濾 hidden 聊天室後補足筆數用）；replyToMessageId；
// listMentionCandidates（F3〈標註〉，來源見該方法）。
import type { DatabaseSync, SQLInputValue } from '../sqlite.js';
import type { ChatType } from '../../../shared/contracts/account.js';
import type { McpActiveChat, McpMessageRecord, McpTargetSummary } from '../../../shared/mcp-schemas.js';
import { MetaRepository } from './meta.js';

type Row = Record<string, unknown>;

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
function iso(value: unknown): string { return new Date(num(value)).toISOString(); }

/** LINEJS 的 `~ '^[a-z][0-9a-f]{32}$'`（LINE id 的形狀）。 */
const LINE_ID_PATTERN = /^[a-z][0-9a-f]{32}$/;

/** 帳號資料（取代 LINEJS line_accounts la）：own_mid 由參數 $ownMid 帶入，display_name 沒有保存。 */
export const ACCOUNT_JOIN = 'CROSS JOIN (SELECT $ownMid AS own_mid, NULL AS display_name) la';

// ── name-resolution.ts（FULL_NAME_FRAGMENTS）──
export const SENDER_CONTACT_JOIN = 'LEFT JOIN line_contacts sender_contact ON sender_contact.mid = m.sender_id';
export const PEER_CONTACT_JOIN = `LEFT JOIN line_contacts peer_contact ON c.chat_type = 'direct' AND peer_contact.mid = c.chat_id`;
export const CONVERSATION_TITLE_SQL = `COALESCE(NULLIF(c.title, ''), NULLIF(peer_contact.nickname, ''), NULLIF(peer_contact.display_name, ''))`;
export const SENDER_NAME_SQL = `CASE
     WHEN la.own_mid IS NOT NULL AND m.sender_id = la.own_mid THEN NULLIF(la.display_name, '')
     WHEN m.chat_type IN ('community', 'thread') THEN NULLIF(cm.display_name, '')
     ELSE COALESCE(NULLIF(sender_contact.nickname, ''), NULLIF(sender_contact.display_name, ''),
       NULLIF(cm.display_name, ''), CASE WHEN m.chat_type = 'direct' THEN ${CONVERSATION_TITLE_SQL} END)
   END`;
const MEMBER_NAME_SQL = `COALESCE(NULLIF(member_contact.nickname, ''), NULLIF(member_contact.display_name, ''), NULLIF(cm.display_name, ''))`;
const nickname = (alias: string): string => `coalesce(${alias}.nickname, '')`;

/**
 * ownMessageSql：這個帳號送出的訊息，包括 sender_id 不是 own_mid 的官方社群列（raw.native 的 _status 為 2 或 4）
 * 與來源標記為自己的 Square 列（raw.square.own）。
 */
export const OWN_MESSAGE_SQL = `((la.own_mid IS NOT NULL AND m.sender_id = la.own_mid)
    OR json_type(m.raw, '$.square.own') = 'true'
    OR (json_type(m.raw, '$.square.own') = 'text' AND json_extract(m.raw, '$.square.own') = 'true')
    OR COALESCE((
      SELECT CAST(json_extract(m.raw, '$.native.row.cells[' || col.key || '].value') AS TEXT) IN ('2', '4')
      FROM json_each(CASE WHEN json_type(m.raw, '$.native.row.columns') = 'array'
        THEN json_extract(m.raw, '$.native.row.columns') ELSE '[]' END) col
      WHERE col.value = '_status' LIMIT 1
    ), 0))`;

// ── message-repository.ts ──
/** Recalled and source-deleted messages: MCP reads return their stored content with recalled: true. */
const AGENT_MASKED_SQL = `(json_extract(m.content, '$.type') = 'unsent' OR json_type(m.raw, '$.sourceDeleted') IS NOT NULL)`;
/** The text an Agent read shows: text_content, or for an event row with no text_content the system line in content.text. */
export const AGENT_TEXT_SQL = `CASE WHEN m.kind = 'event' AND coalesce(m.text_content, '') = '' THEN coalesce(json_extract(m.content, '$.text'), m.text_content) ELSE m.text_content END`;
/** Member system events only: type 0 (community join and removal lines) and type 18 (group chat events). */
const MEMBER_EVENT_SQL = `(m.kind = 'event' AND CAST(json_extract(m.content, '$.nativeContentType') AS TEXT) IN ('0', '18'))`;
/** A member system event names a member in its event data (raw). Only an input with the shape of a LINE id matches（$shaped 由 JS 判斷）. */
const eventRawHasIdSql = (value: string, shaped: string): string =>
  `CASE WHEN ${MEMBER_EVENT_SQL} AND ${shaped} = 1 THEN instr(m.raw, ${value}) > 0 ELSE 0 END`;
/** A member system event names a member in its event line. */
const eventLineHasNameSql = (value: string): string =>
  `(${MEMBER_EVENT_SQL} AND instr(lb_lower(coalesce(json_extract(m.content, '$.text'), '')), lb_lower(${value})) > 0)`;
/** The direction of a stored message as an MCP record reports it; the direction filter compares against this same expression. */
const MESSAGE_DIRECTION_SQL = `CASE WHEN ${OWN_MESSAGE_SQL} THEN 'outbound' ELSE 'inbound' END`;
/** messageScopeWhereSql 去掉帳號、token 範圍、Agent room、lineage 後剩下的條件。 */
export const MESSAGE_SCOPE_WHERE_SQL = `(m.kind <> 'event' OR m.content IS NOT NULL)`;
/** Filters shared by query_target_messages_by_time and list_active_chats. A null value turns a filter off. */
const MESSAGE_FILTER_WHERE_SQL = `($chatType IS NULL OR m.chat_type = $chatType)
         AND ($from IS NULL OR m.occurred_at >= $from)
         AND ($to IS NULL OR m.occurred_at <= $to)
         AND ($excludeChatIds IS NULL OR m.chat_id NOT IN (SELECT value FROM json_each($excludeChatIds)))
         AND ($direction IS NULL OR ${MESSAGE_DIRECTION_SQL} = $direction)
         AND ($kinds IS NULL OR m.kind IN (SELECT value FROM json_each($kinds)))
         AND ($excludeKinds IS NULL OR m.kind NOT IN (SELECT value FROM json_each($excludeKinds)))`;
const ATTACHMENT_DISPLAY_NAME_SQL = `COALESCE(NULLIF(trim(a.name), ''), CASE a.kind
  WHEN 'image' THEN '圖片' WHEN 'video' THEN '影片' WHEN 'audio' THEN '語音' ELSE '檔案' END)`;

/** Optional filters of the by-time read; arrays that are absent or empty are off. */
export interface MessageFilterInput {
  excludeChatIds?: readonly string[];
  direction?: McpMessageRecord['direction'];
  kinds?: readonly McpMessageRecord['kind'][];
  excludeKinds?: readonly McpMessageRecord['kind'][];
}

function messageFilterValues(input: MessageFilterInput): Record<string, SQLInputValue> {
  const list = (values: readonly string[] | undefined): string | null => (values && values.length > 0 ? JSON.stringify([...values]) : null);
  return { excludeChatIds: list(input.excludeChatIds), direction: input.direction ?? null, kinds: list(input.kinds),
    excludeKinds: list(input.excludeKinds) };
}

/** ISO 時間界線轉成 occurred_at 的 ms 整數。 */
function boundMs(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error('Invalid time bound');
  return parsed;
}

export interface ConversationTargetQuery {
  chatType?: ChatType;
  query?: string;
  limit?: number;
  /** LineBridge 新增：跳過前面幾列（讀取工具過濾 hidden 後補足筆數）。 */
  offset?: number;
}

export interface ActiveChatQuery extends MessageFilterInput {
  chatType?: ChatType;
  /** 正規化後的 ISO 時間。 */
  from: string;
  to?: string;
  limit: number;
  /** LineBridge 新增：跳過前面幾列。 */
  offset?: number;
}

export interface TargetMessageQuery extends MessageFilterInput {
  target?: string;
  chatType?: ChatType;
  chatId?: string;
  conversationTitle?: string;
  senderId?: string;
  senderName?: string;
  text?: string;
  /** 正規化後的 ISO 時間。 */
  from?: string;
  to?: string;
  limit?: number;
  /** Sort direction on (occurred_at, message_id); default newest first. */
  order?: 'asc' | 'desc';
  /** Keyset position: only rows strictly after this (occurredAt microsecond ISO, messageId) in `order` are returned. */
  after?: { occurredAt: string; messageId: string };
}

export interface TargetMessageRow {
  record: McpMessageRecord;
  /** cursor 位置：occurredAt 為微秒格式 `YYYY-MM-DDTHH:MM:SS.ffffffZ`（LINEJS occurred_key）。 */
  key: { occurredAt: string; messageId: string };
}

export interface ReadableMessageAttachment {
  attachmentId: string;
  chatType: ChatType;
  chatId: string;
  name: string;
}

/** ms 整數 → LINEJS occurred_key（微秒；SQLite 只存到 ms，後三位補 0）。 */
function occurredKey(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 23)}000Z`;
}

/** occurred_key → ms 整數。 */
function occurredKeyMs(key: string): number {
  const parsed = Date.parse(`${key.slice(0, 23)}Z`);
  if (!Number.isFinite(parsed)) throw new Error('Invalid cursor time');
  return parsed;
}

function isoFromText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export class MessageQueryRepository {
  constructor(private readonly db: DatabaseSync) {}

  private all(sql: string, params: Record<string, SQLInputValue>): Row[] {
    return this.db.prepare(sql).all(params) as Row[];
  }

  private ownMid(): string | null {
    return new MetaRepository(this.db).getSelectedExternalSource()?.ownMid ?? null;
  }

  listConversationTargets(input: ConversationTargetQuery): McpTargetSummary[] {
    const limit = Math.max(1, Math.min(200, Math.trunc(input.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const search = input.query?.trim() ? input.query.trim() : null;
    const rows = this.all(
      `SELECT c.chat_type,
              c.chat_id,
              ${CONVERSATION_TITLE_SQL} AS conversation_title,
              json_group_array(
                json_object('memberId', cm.member_id, 'displayName', ${MEMBER_NAME_SQL}) ORDER BY cm.member_id ASC
              ) FILTER (WHERE cm.member_id IS NOT NULL) AS members
       FROM conversations c
       ${PEER_CONTACT_JOIN}
       LEFT JOIN conversation_members cm
         ON cm.chat_type = c.chat_type
        AND cm.chat_id = c.chat_id
       LEFT JOIN line_contacts member_contact
         ON c.chat_type NOT IN ('community', 'thread')
        AND member_contact.mid = cm.member_id
       WHERE ($chatType IS NULL OR c.chat_type = $chatType)
         AND (
           $query IS NULL
           OR instr(lb_lower(coalesce(${CONVERSATION_TITLE_SQL}, '')), lb_lower($query)) > 0
           OR instr(lb_lower(${nickname('peer_contact')}), lb_lower($query)) > 0
           OR instr(lb_lower(coalesce(peer_contact.display_name, '')), lb_lower($query)) > 0
           OR instr(lb_lower(c.chat_id), lb_lower($query)) > 0
           OR EXISTS (
             SELECT 1 FROM conversation_members cm_match
             LEFT JOIN line_contacts match_contact
               ON cm_match.chat_type NOT IN ('community', 'thread')
              AND match_contact.mid = cm_match.member_id
             WHERE cm_match.chat_type = c.chat_type
               AND cm_match.chat_id = c.chat_id
               AND (
                 instr(lb_lower(coalesce(cm_match.display_name, '')), lb_lower($query)) > 0
                 OR instr(lb_lower(${nickname('match_contact')}), lb_lower($query)) > 0
                 OR instr(lb_lower(coalesce(match_contact.display_name, '')), lb_lower($query)) > 0
                 OR instr(lb_lower(cm_match.member_id), lb_lower($query)) > 0
               )
           )
         )
       GROUP BY c.chat_type, c.chat_id
       ORDER BY c.updated_at DESC, c.chat_type ASC, c.chat_id ASC
       LIMIT $limit OFFSET $offset`,
      { chatType: input.chatType ?? null, query: search, limit, offset },
    );
    return rows.map((row) => ({
      chatType: text(row.chat_type) as ChatType,
      chatId: text(row.chat_id),
      conversationTitle: textOrNull(row.conversation_title),
      members: (JSON.parse(text(row.members ?? '[]')) as Array<{ memberId: string; displayName: string | null }>)
        .map((member) => ({ memberId: member.memberId, displayName: member.displayName ?? null })),
    }));
  }

  /**
   * LineBridge 新寫（T5.2，F4〈系統元件〉「讀取工具的查詢」）：名稱完全相同的聊天室，供權限判斷把 find_chat_window 的名稱對應到聊天室。
   * 任一個名稱欄位（conversations.title、1:1 對象的 nickname、display_name）和 `name` 完全相同就列出，寧可多列：
   * LINE 清單顯示的名稱可能是其中任何一個，多列只會讓權限判斷更嚴格（任一個 hidden 就拒絕）。
   */
  listTargetsByExactName(name: string): Array<{ chatType: ChatType; chatId: string }> {
    const rows = this.all(
      `SELECT c.chat_type, c.chat_id
       FROM conversations c
       ${PEER_CONTACT_JOIN}
       WHERE c.title = $name OR peer_contact.nickname = $name OR peer_contact.display_name = $name
       ORDER BY c.chat_type ASC, c.chat_id ASC`,
      { name },
    );
    return rows.map((row) => ({ chatType: text(row.chat_type) as ChatType, chatId: text(row.chat_id) }));
  }

  /** F9：這個聊天室最近一則通話事件（content.nativeContentType 6，例如「群組語音通話已開始。」）的時間；沒有時回 null。 */
  latestCallEventAt(chatType: ChatType, chatId: string): number | null {
    const rows = this.all(
      `SELECT max(m.occurred_at) AS at FROM messages m
       WHERE m.chat_type = $chatType AND m.chat_id = $chatId AND m.kind = 'event'
         AND CAST(json_extract(m.content, '$.nativeContentType') AS TEXT) = '6'`,
      { chatType, chatId },
    );
    const at = rows[0]?.at;
    return typeof at === 'number' || typeof at === 'bigint' ? Number(at) : null;
  }

  /**
   * Chats that have messages in the window, with counts, from the same row set queryTargetMessageRows returns for the same
   * filters (MESSAGE_SCOPE_WHERE_SQL, MESSAGE_FILTER_WHERE_SQL). Newest chat activity first.
   * LINEJS 多查一列判斷 truncated；LineBridge 由讀取工具在過濾 hidden 後判斷，這裡只回傳 limit 列。
   */
  listActiveChats(input: ActiveChatQuery): McpActiveChat[] {
    const limit = Math.max(1, Math.min(501, Math.trunc(input.limit)));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const rows = this.all(
      `WITH visible AS (
         SELECT m.chat_type, m.chat_id, m.sender_id, m.occurred_at,
                ${CONVERSATION_TITLE_SQL} AS conversation_title
         FROM messages m
         ${ACCOUNT_JOIN}
         LEFT JOIN conversations c
           ON c.chat_type = m.chat_type
          AND c.chat_id = m.chat_id
         ${PEER_CONTACT_JOIN}
         WHERE ${MESSAGE_SCOPE_WHERE_SQL}
           AND ${MESSAGE_FILTER_WHERE_SQL}
       )
       SELECT chat_type,
              chat_id,
              max(conversation_title) AS conversation_title,
              count(*) AS message_count,
              count(DISTINCT sender_id) AS sender_count,
              max(occurred_at) AS last_message_at
       FROM visible
       GROUP BY chat_type, chat_id
       ORDER BY max(occurred_at) DESC, chat_type ASC, chat_id ASC
       LIMIT $limit OFFSET $offset`,
      {
        ownMid: this.ownMid(),
        chatType: input.chatType ?? null,
        from: boundMs(input.from),
        to: boundMs(input.to),
        ...messageFilterValues(input),
        limit,
        offset,
      },
    );
    return rows.map((row) => ({
      chatType: text(row.chat_type) as ChatType,
      chatId: text(row.chat_id),
      conversationTitle: textOrNull(row.conversation_title),
      messageCount: num(row.message_count),
      senderCount: num(row.sender_count),
      lastMessageAt: iso(row.last_message_at),
    }));
  }

  /** LineBridge 新增（delete_message 組回覆訊息的預期 Name）：訊息回覆的對象 messageId；不是回覆或找不到回 null。 */
  /**
   * F3〈標註〉的成員名單。來源：D:\LINEJS\packages\database\src\agent-repository.ts mentionRows（MEMBER_DISPLAY_NAME_SQL），
   * 改寫成 SQLite；line_accounts 換成 $ownMid（同檔頭），community_own_members LineBridge 沒有，社群的自己固定為 NULL；
   * thread 不合併上層社群的成員（LineBridge 沒有 resolveThreadParentChatId）。
   * LineBridge 新增：conversation_members 只有社群會寫入（官方 DB 沒有群組成員名單），所以另外加上這個聊天室訊息的發話者
   * （名稱同 SENDER_NAME_SQL 的好友暱稱、好友名稱、成員名稱）。沒發過言的群組成員對不到。
   */
  listMentionCandidates(chatType: ChatType, chatId: string): { members: { mid: string; name: string }[]; selfMid: string | null } {
    const rows = this.all(`SELECT cm.member_id AS mid,
         COALESCE(NULLIF(lc.nickname, ''), NULLIF(lc.display_name, ''), NULLIF(cm.display_name, '')) AS name
       FROM conversation_members cm
       LEFT JOIN line_contacts lc ON lc.mid = cm.member_id
       WHERE cm.chat_type = $chatType AND cm.chat_id = $chatId
       UNION
       SELECT m.sender_id AS mid,
         COALESCE(NULLIF(lc.nickname, ''), NULLIF(lc.display_name, ''), NULLIF(cm.display_name, '')) AS name
       FROM (SELECT DISTINCT sender_id FROM messages WHERE chat_type = $chatType AND chat_id = $chatId AND sender_id IS NOT NULL) m
       LEFT JOIN line_contacts lc ON lc.mid = m.sender_id
       LEFT JOIN conversation_members cm ON cm.chat_type = $chatType AND cm.chat_id = $chatId AND cm.member_id = m.sender_id`,
    { chatType, chatId });
    const ownMid = this.ownMid();
    return {
      members: rows.flatMap((row) => typeof row.mid === 'string' && typeof row.name === 'string' && row.name ? [{ mid: row.mid, name: row.name }] : []),
      selfMid: chatType === 'community' || chatType === 'thread' ? null : ownMid,
    };
  }

  replyToMessageId(chatType: ChatType, chatId: string, messageId: string): string | null {
    const row = this.db.prepare('SELECT reply_to_message_id FROM messages WHERE chat_type = ? AND chat_id = ? AND message_id = ?')
      .get(chatType, chatId, messageId) as Row | undefined;
    return row ? textOrNull(row.reply_to_message_id) : null;
  }

  /** queryTargetMessageRows：一頁訊息列與各列的 cursor 位置。limit 上限 201（LINEJS：多查一列判斷 hasMore）。 */
  queryTargetMessageRows(input: TargetMessageQuery): TargetMessageRow[] {
    const limit = Math.max(1, Math.min(201, Math.trunc(input.limit ?? 50)));
    const ascending = input.order === 'asc';
    const trimmed = (value: string | undefined): string | null => (value?.trim() ? value.trim() : null);
    const target = trimmed(input.target);
    const senderId = trimmed(input.senderId);
    const rows = this.all(
      `SELECT m.chat_type,
              m.chat_id,
              ${CONVERSATION_TITLE_SQL} AS conversation_title,
              m.message_id,
              m.sender_id,
              ${SENDER_NAME_SQL} AS sender_name,
              ${MESSAGE_DIRECTION_SQL} AS direction,
              m.kind,
              COALESCE(${AGENT_MASKED_SQL}, 0) AS recalled,
              -- recalled_at is the time the system first stored the recall (detection time), not a LINE server time.
              CASE WHEN json_extract(m.content, '$.type') = 'unsent' THEN m.recalled_at END AS recalled_at_ms,
              CASE WHEN json_extract(m.content, '$.type') IS NOT 'unsent' AND json_type(m.raw, '$.sourceDeleted') IS NOT NULL
                THEN json_extract(m.raw, '$.sourceDeleted.detectedAt') END AS source_deleted_at,
              ${AGENT_TEXT_SQL} AS text_content,
              m.occurred_at,
              (SELECT json_group_array(json_object(
                  'attachmentId', a.attachment_id,
                  'kind', a.kind,
                  'name', ${ATTACHMENT_DISPLAY_NAME_SQL},
                  'mimeType', a.mime_type,
                  'sizeBytes', a.size_bytes,
                  'status', a.status
                ) ORDER BY a.created_at ASC, a.attachment_id ASC)
               FROM attachments a
               WHERE a.chat_type = m.chat_type
                 AND a.chat_id = m.chat_id
                 AND a.message_id = m.message_id) AS attachments
       FROM messages m
       ${ACCOUNT_JOIN}
       LEFT JOIN conversations c
         ON c.chat_type = m.chat_type
        AND c.chat_id = m.chat_id
       LEFT JOIN conversation_members cm
         ON cm.chat_type = m.chat_type
        AND cm.chat_id = m.chat_id
        AND cm.member_id = m.sender_id
       ${SENDER_CONTACT_JOIN}
       ${PEER_CONTACT_JOIN}
       WHERE ${MESSAGE_SCOPE_WHERE_SQL}
         AND ${MESSAGE_FILTER_WHERE_SQL}
         AND ($chatId IS NULL OR m.chat_id = $chatId)
         AND ($conversationTitle IS NULL OR instr(lb_lower(coalesce(${CONVERSATION_TITLE_SQL}, '')), lb_lower($conversationTitle)) > 0)
         AND ($senderId IS NULL OR m.sender_id = $senderId OR ${eventRawHasIdSql('$senderId', '$senderIdShaped')})
         AND (
           $senderName IS NULL
           OR instr(lb_lower(coalesce(${SENDER_NAME_SQL}, '')), lb_lower($senderName)) > 0
           OR ${eventLineHasNameSql('$senderName')}
         )
         AND (
           $target IS NULL
           OR instr(lb_lower(coalesce(${CONVERSATION_TITLE_SQL}, '')), lb_lower($target)) > 0
           OR lb_lower(m.chat_id) = lb_lower($target)
           OR lb_lower(m.sender_id) = lb_lower($target)
           OR ${eventRawHasIdSql('$target', '$targetShaped')}
           OR ${eventLineHasNameSql('$target')}
           OR instr(lb_lower(coalesce(cm.display_name, '')), lb_lower($target)) > 0
           OR (m.chat_type NOT IN ('community', 'thread')
             AND (instr(lb_lower(${nickname('sender_contact')}), lb_lower($target)) > 0
               OR instr(lb_lower(coalesce(sender_contact.display_name, '')), lb_lower($target)) > 0))
           OR instr(lb_lower(${nickname('peer_contact')}), lb_lower($target)) > 0
           OR instr(lb_lower(coalesce(peer_contact.display_name, '')), lb_lower($target)) > 0
           OR EXISTS (
             SELECT 1 FROM conversation_members cm_any
             LEFT JOIN line_contacts any_contact
               ON cm_any.chat_type NOT IN ('community', 'thread')
              AND any_contact.mid = cm_any.member_id
             WHERE cm_any.chat_type = m.chat_type
               AND cm_any.chat_id = m.chat_id
               AND (
                 instr(lb_lower(coalesce(cm_any.display_name, '')), lb_lower($target)) > 0
                 OR instr(lb_lower(${nickname('any_contact')}), lb_lower($target)) > 0
                 OR instr(lb_lower(coalesce(any_contact.display_name, '')), lb_lower($target)) > 0
                 OR lb_lower(cm_any.member_id) = lb_lower($target)
               )
           )
         )
         AND ($text IS NULL OR instr(lb_lower(coalesce(${AGENT_TEXT_SQL}, '')), lb_lower($text)) > 0)
         AND ($afterTime IS NULL OR (m.occurred_at, m.message_id) ${ascending ? '>' : '<'} ($afterTime, $afterId))
       ORDER BY m.occurred_at ${ascending ? 'ASC' : 'DESC'}, m.message_id ${ascending ? 'ASC' : 'DESC'}
       LIMIT $limit`,
      {
        ownMid: this.ownMid(),
        chatType: input.chatType ?? null,
        chatId: trimmed(input.chatId),
        conversationTitle: trimmed(input.conversationTitle),
        senderId,
        senderIdShaped: senderId !== null && LINE_ID_PATTERN.test(senderId) ? 1 : 0,
        senderName: trimmed(input.senderName),
        target,
        targetShaped: target !== null && LINE_ID_PATTERN.test(target) ? 1 : 0,
        text: trimmed(input.text),
        from: boundMs(input.from),
        to: boundMs(input.to),
        afterTime: input.after ? occurredKeyMs(input.after.occurredAt) : null,
        afterId: input.after?.messageId ?? null,
        ...messageFilterValues(input),
        limit,
      },
    );
    return rows.map((row) => {
      const recalled = num(row.recalled) === 1;
      const recalledAt = row.recalled_at_ms !== null && row.recalled_at_ms !== undefined ? iso(row.recalled_at_ms)
        : isoFromText(row.source_deleted_at);
      const occurredMs = num(row.occurred_at);
      const attachments = JSON.parse(text(row.attachments ?? '[]')) as Array<Record<string, unknown>>;
      return {
        key: { occurredAt: occurredKey(occurredMs), messageId: text(row.message_id) },
        record: {
          chatType: text(row.chat_type) as ChatType,
          chatId: text(row.chat_id),
          conversationTitle: textOrNull(row.conversation_title),
          messageId: text(row.message_id),
          senderId: text(row.sender_id),
          senderName: textOrNull(row.sender_name),
          direction: text(row.direction) as McpMessageRecord['direction'],
          kind: text(row.kind) as McpMessageRecord['kind'],
          text: textOrNull(row.text_content),
          recalled,
          recalledAt: recalled && recalledAt ? recalledAt : null,
          occurredAt: new Date(occurredMs).toISOString(),
          attachments: attachments.map((att) => ({
            attachmentId: text(att.attachmentId),
            kind: text(att.kind) as McpMessageRecord['attachments'][number]['kind'],
            name: textOrNull(att.name),
            mimeType: textOrNull(att.mimeType),
            sizeBytes: att.sizeBytes === null || att.sizeBytes === undefined ? null : Number(att.sizeBytes),
            status: text(att.status) as McpMessageRecord['attachments'][number]['status'],
          })),
        },
      };
    });
  }

  /**
   * One attachment that an MCP read may see: the owning message must pass the same rules as every MCP message read
   * (MESSAGE_SCOPE_WHERE_SQL). Null when unknown or not visible, so a caller cannot tell which.
   * LineBridge：多回傳聊天室（chatType、chatId），讓讀取工具用權限等級過濾 hidden。
   */
  getReadableMessageAttachment(attachmentId: string): ReadableMessageAttachment | null {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attachmentId)) return null;
    const row = this.all(
      `SELECT a.attachment_id, a.chat_type, a.chat_id, ${ATTACHMENT_DISPLAY_NAME_SQL} AS name
       FROM attachments a
       JOIN messages m ON m.chat_type = a.chat_type AND m.chat_id = a.chat_id AND m.message_id = a.message_id
       WHERE a.attachment_id = $attachmentId
         AND ${MESSAGE_SCOPE_WHERE_SQL}`,
      { attachmentId },
    )[0];
    return row ? { attachmentId: text(row.attachment_id), chatType: text(row.chat_type) as ChatType, chatId: text(row.chat_id),
      name: text(row.name) } : null;
  }
}
