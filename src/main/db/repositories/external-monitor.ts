// 來源：D:\LINEJS\packages\database\src\external-monitor-repository.ts（改寫成 SQLite 同步版）
// 轉換規則見 docs/reference/migration-map.md 與 F1〈同步規則〉〈保存原文〉〈從 LINEJS 切除〉：
// - 移除 account_id；pg Pool 非同步 → DatabaseSync 同步，每個寫入方法包在 transaction()（BEGIN IMMEDIATE）。
// - Agent 回執／dispatch、schedule forward、task trigger、todo、download bridge、mode_revision、admin binding、
//   line_accounts／line_account_sources／account_control 權限檢查、系統登入路徑（livePayload）全部切除。
//   權限檢查改成只看 external_source_checkpoints 的 cursor／generation fence。
// - 改動 LINEJS 行為的地方以「LineBridge：」註解標出。
/* eslint-disable @typescript-eslint/no-non-null-assertion -- 照搬 LINEJS 原文，保留其非空斷言 */
import { createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { transaction } from '../connection.js';
import type { DatabaseSync, SQLInputValue, StatementSync } from '../sqlite.js';
import { upsertLineContacts } from './contacts.js';
import { withNativeReadCount } from './native-read-count.js';
import { bridgeNativeEnvelope, isRecalledNativeEnvelope, loadChatEventNames, messageEditMarkerFromNative, nativeChatEventMids,
  type MessageEditMarker } from './content-bridge.js';
import { ChatTypeSchema, NativeConversationMetadataSchema, type ChatType, type NativeConversationMetadata } from '../../../shared/contracts/account.js';
import { normalizeMentionRanges, type MentionRange, type MessageContent } from '../../../shared/contracts/line.js';
import { NativeAttachmentDescriptorSchema, NativeCatalogRecordSchema, NativeDirectoryRowSchema, NativeSourceEnvelopeSchema,
  NativeStickerMetadataSchema, normalizeNativePicturePath, type NativeAttachmentDescriptor, type NativeCatalogRecord,
  type NativeDirectoryRow, type NativeSourceEnvelope, type NativeStickerMetadata } from '../../../shared/contracts/native-source.js';
import { redactSensitiveString, redactSensitiveText, storedTextForKind } from '../../../shared/contracts/redaction.js';

const MAX_OBSERVATIONS = 100;
const MAX_INITIAL_IMPORT_OBSERVATIONS = 2000;
const MAX_BATCH_BYTES = 1_048_576;
const MAX_INITIAL_IMPORT_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_NATIVE_CATALOG_RECORDS = 1000;
const MAX_NATIVE_DIRECTORY_ROWS = 2000;
const MAX_NATIVE_CATALOG_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_CURSOR_BYTES = 16_384;
const MAX_EXTERNAL_MENTION_RANGES = 32;
const MAX_EXTERNAL_MENTION_USER_ID_LENGTH = 128;

export interface ExternalObservation {
  observationId: string;
  canonicalMessageId: string | null;
  nativeConversationKind?: string;
  nativeConversationId?: string;
  nativeMessageId?: string | null;
  chatType: ChatType;
  chatId: string;
  conversationTitle?: string | null;
  nativeMetadata?: NativeConversationMetadata;
  nativeContentType?: number | null;
  senderId: string;
  senderName?: string;
  senderPicturePath?: string | null;
  mentionIds?: string[];
  mentionRanges?: unknown;
  nativePayload?: NativeSourceEnvelope;
  nativeStickerMetadata?: NativeStickerMetadata;
  attachments?: NativeAttachmentDescriptor[];
  kind: string;
  text: string | null;
  occurredAt: string;
}
export interface ExternalObservationBatch {
  sourceId: string;
  generation: number;
  expectedCheckpoint: Record<string, unknown> | null;
  batchId: string;
  cursor: Record<string, unknown>;
  /** Tail repair preserves every checkpoint position except the tail marker. */
  tail?: { marker: Record<string, unknown> };
  observations: ExternalObservation[];
  /** Strict first-import pages fail and roll back if any row cannot be projected. */
  initialImport?: boolean;
  signal?: AbortSignal;
}

export interface ExternalBatchFence {
  expectedCheckpoint: Record<string, unknown> | null;
}

export interface ExternalBatchResult {
  staged: number;
  projected: number;
  conflicts: number;
  replayed: boolean;
  changedMessages: ExternalChangedMessage[];
}

export interface ExternalChangedMessage {
  chatType: ChatType;
  chatId: string;
  messageId: string;
}

export interface ExternalDirectPollInput {
  sourceId: string;
  generation: number;
  expectedCheckpoint: Record<string, unknown> | null;
  batchId: string;
  cursor: Record<string, unknown>;
  forwardObservations: ExternalObservation[];
  tailObservations: ExternalObservation[];
  /** Complete round-tail key range plus every source row id in it; source-deleted detection runs only when present. */
  tailWindow?: ExternalTailWindow;
  /** At most 4 presence windows (one chat's current source row ids in a time range); source-deleted detection for that chat and range only. */
  presenceWindows?: ExternalPresenceWindow[];
  /** LINE's own per-chat unread counts (counts above zero only). When present, conversations mirror it. */
  unreadCounts?: { entries: [string, number][] };
  /** 〔補強〕（0.1.20）Own messages from the last 7 days with LINE's _readCount above zero, as [messageId, count]. */
  readCounts?: { entries: [string, number][] };
  signal?: AbortSignal;
}

export interface ExternalTailCursor { createdTime: string; id: string }
export interface ExternalTailWindow {
  upper: ExternalTailCursor;
  /** Oldest tail row key when the tail is full; null means the range extends to the start of the table. */
  lower: ExternalTailCursor | null;
  ids: string[];
}
export interface ExternalPresenceWindow {
  chatId: string;
  upper: ExternalTailCursor;
  /** Exclusive lower time bound in epoch milliseconds. */
  lowerTime: string;
  ids: string[];
}

export interface ExternalDirectPollResult extends ExternalBatchResult {
  tailRepaired: number;
  /** Diagnostic count only: rows the presence windows found missing but the mass-missing guard left unmarked. */
  presenceGuardedMissing?: number;
  /** Conversations whose unread_count changed to mirror LINE. */
  unreadChanged: number;
  /** 〔補強〕（0.1.20）Own messages whose stored _readCount changed to mirror LINE. */
  readCountChanged?: number;
}

export interface ExternalInitialImportState {
  sourceId: string;
  generation: number;
  initialImportComplete: boolean;
  committedCount: string;
  highWater: Record<string, unknown> | null;
  eligibleCount: string | null;
  snapshotDigest: string | null;
  schemaVersion: string | null;
  cursor: Record<string, unknown>;
}

export interface NativeDirectoryPageResult {
  contacts: number;
  contactsChanged: number;
  conversationsChanged: number;
}

export interface NativeCatalogPageResult {
  stored: number;
  changed: number;
  replayed: boolean;
}

// ── SQLite 存取輔助 ───────────────────────────────────────────

type DbRow = Record<string, unknown>;
const NOW_MS = `CAST(unixepoch('subsec') * 1000 AS INTEGER)`;
const DEFAULT_NATIVE_METADATA = '{"midType":null,"parentChatId":null,"communityId":null}';
const statementCache = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

function prepared(db: DatabaseSync, sql: string): StatementSync {
  let cache = statementCache.get(db);
  if (!cache) { cache = new Map(); statementCache.set(db, cache); }
  let statement = cache.get(sql);
  if (!statement) { statement = db.prepare(sql); cache.set(sql, statement); }
  return statement;
}
function getRow(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): DbRow | undefined {
  return prepared(db, sql).get(...params) as DbRow | undefined;
}
function allRows(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): DbRow[] {
  return prepared(db, sql).all(...params) as DbRow[];
}
function runSql(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): number {
  return Number(prepared(db, sql).run(...params).changes);
}
function asText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Unexpected database value');
  return value;
}
function asTextOrNull(value: unknown): string | null { return value === null || value === undefined ? null : asText(value); }
/** readBigInts：INTEGER 讀成 bigint，比較與回傳前轉成 number。 */
function asNumber(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  throw new Error('Unexpected database value');
}
/** 列數比較（LINEJS 用 BigInt 比較 bigint 字串）保留完整精度。 */
function asBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error('Unexpected database value');
}
function parseJson<T>(value: unknown): T { return JSON.parse(asText(value)) as T; }
function parseJsonOrNull<T>(value: unknown): T | null { return value === null || value === undefined ? null : parseJson<T>(value); }
/** jsonb 的 IS DISTINCT FROM 是語意比較；TEXT 欄位改成解析後用 stableJson 比較。 */
function sameJson(stored: unknown, value: unknown): boolean { return stableJson(parseJsonOrNull<unknown>(stored)) === stableJson(value); }
function jsonIds(ids: readonly string[]): string { return JSON.stringify(ids); }

// ── 正規化與 digest ───────────────────────────────────────────

function digest(value: string): string { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid external observation ${label}`);
  return value;
}
function normalizeObservation(value: ExternalObservation): ExternalObservation {
  const observationId = requiredText(value.observationId, 'id', 512);
  if (value.canonicalMessageId !== null) requiredText(value.canonicalMessageId, 'canonical message ID', 512);
  if (!ChatTypeSchema.safeParse(value.chatType).success) throw new Error('Invalid external observation chat type');
  const chatId = requiredText(value.chatId, 'chat ID', 512);
  const senderId = value.senderId === '' ? '' : requiredText(value.senderId, 'sender ID', 512);
  const kind = requiredText(value.kind, 'kind', 64);
  const nativeConversationKind = requiredText(value.nativeConversationKind ?? value.chatType, 'native conversation kind', 64);
  const nativeConversationId = requiredText(value.nativeConversationId ?? value.chatId, 'native conversation ID', 512);
  const suppliedNativeMessageId = value.nativeMessageId ?? null;
  if (value.nativeMessageId !== undefined && value.canonicalMessageId !== null && value.canonicalMessageId !== value.nativeMessageId) {
    throw new Error('Conflicting external native message IDs');
  }
  const nativeMessageId = suppliedNativeMessageId === null ? null
    : requiredText(suppliedNativeMessageId, 'native message ID', 512);
  const legacyMessageId = value.canonicalMessageId === null ? null : requiredText(value.canonicalMessageId, 'canonical message ID', 512);
  const conversationTitle = value.conversationTitle === undefined || value.conversationTitle === null ? null
    : typeof value.conversationTitle === 'string' && value.conversationTitle.length <= 256 ? value.conversationTitle
      : (() => { throw new Error('Invalid external observation conversation title'); })();
  const nativeMetadata = value.nativeMetadata === undefined ? undefined : NativeConversationMetadataSchema.parse(value.nativeMetadata);
  const nativePayload = value.nativePayload === undefined ? undefined : NativeSourceEnvelopeSchema.parse(value.nativePayload);
  if (nativePayload && nativePayload.table !== '_message') throw new Error('Invalid external native message payload table');
  // LineBridge：livePayload（系統登入路徑）隨登入功能切除，不再讀取。
  const nativeStickerMetadata = value.nativeStickerMetadata === undefined ? undefined
    : NativeStickerMetadataSchema.safeParse(value.nativeStickerMetadata).success
      ? NativeStickerMetadataSchema.parse(value.nativeStickerMetadata) : undefined;
  const attachments = value.attachments === undefined ? undefined
    : Array.isArray(value.attachments) && value.attachments.length <= 32
      ? value.attachments.map((item) => {
        const descriptor = NativeAttachmentDescriptorSchema.parse(item);
        // Same secret rules as the live path (name/mimeType), applied before the digest.
        return { ...descriptor,
          name: descriptor.name === null || descriptor.name === undefined ? descriptor.name : redactSensitiveString(descriptor.name),
          mimeType: descriptor.mimeType === null || descriptor.mimeType === undefined ? descriptor.mimeType : redactSensitiveString(descriptor.mimeType) };
      })
      : (() => { throw new Error('Invalid external native attachment descriptors'); })();
  const senderName = typeof value.senderName === 'string' && value.senderName.trim().length > 0 && value.senderName.length <= 256 && !value.senderName.includes('\0')
    ? value.senderName : undefined;
  const senderPicturePath = normalizeNativePicturePath(value.senderPicturePath);
  if (value.nativeContentType !== undefined && value.nativeContentType !== null
    && (!Number.isSafeInteger(value.nativeContentType) || value.nativeContentType < 0)) throw new Error('Invalid external observation native content type');
  if (value.text !== null && typeof value.text !== 'string') throw new Error('Invalid external observation text');
  const date = new Date(value.occurredAt);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid external observation timestamp');
  const sourceText = value.text?.replace(/\0/gu, '\uFFFD') ?? null;
  // Shared storage contract (packages/contracts redaction.ts): in-place secret replacement with
  // recomputed mention ranges, and a text body only for kind 'text'.
  const sourceRanges = normalizeExternalMentionRanges(sourceText, value.mentionRanges);
  const redaction = sourceText === null ? null : redactSensitiveText(sourceText, sourceRanges ?? []);
  const text = storedTextForKind(kind, redaction?.text ?? null);
  const mentionRanges = sourceRanges === undefined ? undefined
    : text === null ? [] : normalizeMentionRanges(text, redaction!.mentionRanges);
  const mentionIds = value.mentionIds === undefined ? undefined : (() => {
    if (!Array.isArray(value.mentionIds) || value.mentionIds.length > 128
      || value.mentionIds.some((id) => typeof id !== 'string' || !id || id.length > 512)) {
      throw new Error('Invalid external observation mention IDs');
    }
    return [...new Set(value.mentionIds)];
  })();
  return { observationId, canonicalMessageId: nativeMessageId ?? (legacyMessageId
    ? externalArchiveKey(nativeConversationKind, nativeConversationId, legacyMessageId) : null),
    nativeConversationKind, nativeConversationId, nativeMessageId: nativeMessageId ?? legacyMessageId,
    chatType: value.chatType, chatId, conversationTitle, ...(nativeMetadata === undefined ? {} : { nativeMetadata }),
    nativeContentType: value.nativeContentType ?? null, senderId, ...(senderName === undefined ? {} : { senderName }),
    ...(senderPicturePath === null ? {} : { senderPicturePath }),
    ...(mentionIds === undefined ? {} : { mentionIds }),
    ...(mentionRanges === undefined ? {} : { mentionRanges }), ...(nativePayload === undefined ? {} : { nativePayload }),
    ...(nativeStickerMetadata === undefined ? {} : { nativeStickerMetadata }), ...(attachments === undefined ? {} : { attachments }),
    kind, text, occurredAt: date.toISOString() };
}

function normalizeExternalMentionRanges(sourceText: string | null, value: unknown): MentionRange[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_EXTERNAL_MENTION_RANGES) return undefined;
  const sourceRanges = normalizeMentionRanges(sourceText, value);
  if (sourceRanges.length !== value.length || sourceRanges.some((range) => range.userId.length > MAX_EXTERNAL_MENTION_USER_ID_LENGTH)) return undefined;
  return sourceRanges;
}

function externalArchiveKey(conversationKind: string, conversationId: string, messageId: string): string {
  const hash = createHash('sha256');
  for (const value of ['official-line-db', conversationKind, conversationId, messageId]) {
    const bytes = Buffer.from(value, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    hash.update(length).update(bytes);
  }
  return `ext1:${hash.digest('hex')}`;
}
function canonicalDigest(observation: ExternalObservation): string {
  return digest(stableJson({ messageId: observation.canonicalMessageId, chatType: observation.chatType, chatId: observation.chatId,
    conversationTitle: observation.conversationTitle, nativeMetadata: observation.nativeMetadata,
    nativeContentType: observation.nativeContentType, senderId: observation.senderId, kind: observation.kind,
    ...(observation.nativePayload === undefined ? {} : { nativeSourceDigest: observation.nativePayload.sourceDigest }),
    ...(observation.nativeStickerMetadata === undefined ? {} : { nativeStickerMetadata: observation.nativeStickerMetadata }),
    ...(observation.attachments === undefined ? {} : { attachments: observation.attachments }),
    text: observation.text, occurredAt: observation.occurredAt }));
}

function isLineInt64(id: string): boolean {
  return /^(?:0|[1-9][0-9]{0,18})$/.test(id) && BigInt(id) <= 9223372036854775807n;
}

// PC LINE local row of a message that is still sending; the real row comes with the LINE id.
function isLocalSendingRow(observation: ExternalObservation): boolean {
  return observation.nativePayload !== undefined
    && (observation.chatType === 'direct' || observation.chatType === 'group' || observation.chatType === 'room')
    && typeof observation.nativeMessageId === 'string' && !isLineInt64(observation.nativeMessageId);
}

/**
 * An unchanged source digest keeps the stored envelope (Layer 1 is write-once per source row). The one exception: a
 * stored `dpapi` envelope is replaced by the same row's `plain` envelope even when the digest is equal, so the
 * bridge can read it.
 */
function keepsStoredEnvelope(stored: NativeSourceEnvelope | undefined, incoming: NativeSourceEnvelope): stored is NativeSourceEnvelope {
  return stored !== undefined && stored.sourceDigest === incoming.sourceDigest
    && !(stored.encoding === 'dpapi' && incoming.encoding === 'plain');
}

function mergeStoredNativeFields(incoming: ExternalObservation, stored: ExternalObservation | null | undefined,
  archivedNativePayload?: unknown): ExternalObservation {
  const archivedParsed = NativeSourceEnvelopeSchema.safeParse(archivedNativePayload);
  const archived = archivedParsed.success && archivedParsed.data.table === '_message' ? archivedParsed.data : undefined;
  const prior = stored?.nativePayload;
  let nativePayload = incoming.nativePayload;
  if (incoming.nativePayload) {
    if (keepsStoredEnvelope(archived, incoming.nativePayload)) nativePayload = archived;
    else if (keepsStoredEnvelope(prior, incoming.nativePayload)) nativePayload = prior;
  } else nativePayload = archived ?? prior;
  const nativeStickerMetadata = incoming.nativeStickerMetadata ?? stored?.nativeStickerMetadata;
  const attachments = mergeAttachmentDescriptors(incoming.attachments, stored?.attachments);
  return { ...incoming, ...(nativePayload === undefined ? {} : { nativePayload }),
    ...(nativeStickerMetadata === undefined ? {} : { nativeStickerMetadata }), ...(attachments === undefined ? {} : { attachments }) };
}

function mergeAttachmentDescriptors(incoming: ExternalObservation['attachments'], stored: ExternalObservation['attachments']) {
  if (incoming === undefined) return stored;
  const storedById = new Map((stored ?? []).map((item) => [item.id, item]));
  const merged = new Map((stored ?? []).map((item) => [item.id, item]));
  for (const item of incoming) {
    const prior = storedById.get(item.id);
    merged.set(item.id, prior ? { ...prior, ...item,
      name: item.name ?? prior.name, mimeType: item.mimeType ?? prior.mimeType,
      sizeBytes: item.sizeBytes ?? prior.sizeBytes, expiresAt: item.expiresAt ?? prior.expiresAt } : item);
  }
  return [...merged.values()];
}

function nativeFieldsDiffer(left: ExternalObservation | null | undefined, right: ExternalObservation): boolean {
  return stableJson(left?.nativePayload ?? null) !== stableJson(right.nativePayload ?? null)
    || stableJson(left?.nativeStickerMetadata ?? null) !== stableJson(right.nativeStickerMetadata ?? null)
    || stableJson(left?.attachments ?? null) !== stableJson(right.attachments ?? null);
}

function normalizeUnreadCounts(value: { entries: [string, number][] } | undefined): [string, number][] | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.entries) || value.entries.length > 2000) {
    throw new Error('Invalid external unread counts');
  }
  const seen = new Set<string>();
  const entries: [string, number][] = [];
  for (const entry of value.entries as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error('Invalid external unread counts');
    const [chatId, count] = entry as [unknown, unknown];
    if (typeof chatId !== 'string' || !chatId || chatId.length > 512 || seen.has(chatId)
      || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 1_000_000) {
      throw new Error('Invalid external unread counts');
    }
    seen.add(chatId);
    entries.push([chatId, count]);
  }
  return entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function requireSourceGeneration(sourceId: string, generation: number): void {
  requiredText(sourceId, 'source ID', 64);
  if (!Number.isSafeInteger(generation) || generation < 1) throw new Error('Invalid external source generation');
}

// ── 觀察列讀取 ───────────────────────────────────────────────

interface StoredObservation {
  observation_id: string;
  normalized_digest: string;
  status: string;
  canonical_message_id: string | null;
  normalized_payload: ExternalObservation;
  /** LINEJS `m.raw->'native'`：在應用層從 raw 取出。 */
  raw_native_payload: unknown;
}
function toStoredObservation(row: DbRow): StoredObservation {
  const raw = parseJsonOrNull<unknown>(row.message_raw);
  const rawNative = isPlainRecord(raw) ? raw.native : undefined;
  return { observation_id: asText(row.observation_id), normalized_digest: asText(row.normalized_digest), status: asText(row.status),
    canonical_message_id: asTextOrNull(row.canonical_message_id),
    normalized_payload: restoreNativePayload(parseJson<Record<string, unknown>>(row.normalized_payload), rawNative),
    raw_native_payload: rawNative };
}

// ── 〔補強〕觀察列不重複存原始資料 ─────────────────────────────
// PROJECTED 的觀察列，nativePayload 與訊息 raw.native 完全相同時，觀察列只留 nativePayloadRef（sourceDigest、encoding）。
// 讀取時從訊息補回；訊息的 raw.native 已經不是同一份（digest 或 encoding 不同）時不補，視為觀察列沒有存。

const NATIVE_PAYLOAD_REF = 'nativePayloadRef';
/** 背景整理舊資料的進度（migration 006 建立 `{"afterRowId":0}`，整理完刪除）。 */
const OBSERVATION_COMPACTION_META_KEY = 'observation_payload_compaction';

/** 讀取時補回 nativePayload；沒有 ref 的列原樣回傳。 */
function restoreNativePayload(payload: Record<string, unknown>, rawNative: unknown): ExternalObservation {
  const ref = payload[NATIVE_PAYLOAD_REF];
  if (ref === undefined) return payload as unknown as ExternalObservation;
  const { [NATIVE_PAYLOAD_REF]: _ref, ...rest } = payload;
  void _ref;
  const matches = isPlainRecord(ref) && isPlainRecord(rawNative)
    && rawNative.sourceDigest === ref.sourceDigest && rawNative.encoding === ref.encoding;
  return (matches ? { ...rest, nativePayload: rawNative } : rest) as unknown as ExternalObservation;
}

/** nativePayload 與訊息 raw.native 相同時，回傳拿掉 nativePayload 的 JSON；不能拿掉時回傳 null。 */
export function compactObservationPayload(payloadJson: string, status: string, messageRaw: unknown): string | null {
  if (status !== 'PROJECTED') return null;
  const payload = parseJsonOrNull<unknown>(payloadJson);
  if (!isPlainRecord(payload) || !isPlainRecord(payload.nativePayload)) return null;
  const raw = typeof messageRaw === 'string' ? parseJsonOrNull<unknown>(messageRaw) : null;
  if (!isPlainRecord(raw) || !isPlainRecord(raw.native) || stableJson(raw.native) !== stableJson(payload.nativePayload)) return null;
  const { nativePayload, ...rest } = payload;
  return stableJson({ ...rest, [NATIVE_PAYLOAD_REF]: { sourceDigest: nativePayload.sourceDigest, encoding: nativePayload.encoding } });
}

const COMPACTION_SELECT_SQL = `SELECT o.rowid AS row_id,o.status,o.normalized_payload,m.raw AS message_raw
  FROM external_source_observations o LEFT JOIN messages m ON m.message_id=o.canonical_message_id`;

function writeCompactedRows(db: DatabaseSync, rows: DbRow[]): number {
  let compacted = 0;
  for (const row of rows) {
    const next = compactObservationPayload(asText(row.normalized_payload), asText(row.status), row.message_raw);
    if (next === null) continue;
    compacted += runSql(db, 'UPDATE external_source_observations SET normalized_payload=? WHERE rowid=?', next, asNumber(row.row_id));
  }
  return compacted;
}

/** 這次交易寫過的觀察列（訊息已投影之後）拿掉重複的 nativePayload。 */
function compactWrittenObservations(db: DatabaseSync, sourceId: string, generation: number, observationIds: readonly string[]): void {
  if (observationIds.length === 0) return;
  writeCompactedRows(db, allRows(db, `${COMPACTION_SELECT_SQL}
    WHERE o.source_id=? AND o.generation=? AND o.observation_id IN (SELECT value FROM json_each(?))`,
  sourceId, generation, jsonIds([...observationIds])));
}
const STORED_OBSERVATION_SQL = `SELECT o.observation_id,o.normalized_digest,o.status,o.normalized_payload,o.canonical_message_id,m.raw AS message_raw
  FROM external_source_observations o LEFT JOIN messages m ON m.message_id=o.canonical_message_id`;
function readStoredObservation(db: DatabaseSync, sourceId: string, generation: number, observationId: string): StoredObservation | undefined {
  const row = getRow(db, `${STORED_OBSERVATION_SQL} WHERE o.source_id=? AND o.generation=? AND o.observation_id=?`,
    sourceId, generation, observationId);
  return row ? toStoredObservation(row) : undefined;
}

/** Inserts a STAGED copy; false when the observation id already exists (LINEJS `ON CONFLICT DO NOTHING RETURNING`). */
function insertStagedObservation(db: DatabaseSync, sourceId: string, generation: number, batchId: string,
  observation: ExternalObservation, normalizedDigest: string, normalizedJson: string): boolean {
  return getRow(db, `INSERT INTO external_source_observations(source_id,generation,observation_id,batch_id,
      canonical_message_id,normalized_digest,normalized_payload,status) VALUES (?,?,?,?,?,?,?,'STAGED')
    ON CONFLICT (source_id,generation,observation_id) DO NOTHING RETURNING observation_id`,
  sourceId, generation, observation.observationId, batchId, observation.canonicalMessageId, normalizedDigest, normalizedJson) !== undefined;
}

function insertSourceConflict(db: DatabaseSync, sourceId: string, generation: number, batchId: string, observation: ExternalObservation,
  normalizedDigest: string, normalizedJson: string, reason: 'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST' | 'CANONICAL_ARCHIVE_MISMATCH'): void {
  runSql(db, `INSERT INTO external_source_conflicts(source_id,generation,observation_id,batch_id,
      canonical_message_id,normalized_digest,normalized_payload,conflict_reason)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
  sourceId, generation, observation.observationId, batchId, observation.canonicalMessageId, normalizedDigest, normalizedJson, reason);
}

function insertProvenanceIfMissing(db: DatabaseSync, sourceId: string, generation: number, observation: ExternalObservation): void {
  runSql(db, `INSERT INTO message_source_provenance(message_id,source_id,generation,observation_id,origin,redacted)
    VALUES (?,?,?,?,'EXTERNAL_MONITOR',1) ON CONFLICT DO NOTHING`,
  observation.canonicalMessageId, sourceId, generation, observation.observationId);
}

function markProjected(db: DatabaseSync, sourceId: string, generation: number, observationId: string): void {
  runSql(db, `UPDATE external_source_observations SET status='PROJECTED'
    WHERE source_id=? AND generation=? AND observation_id=?`, sourceId, generation, observationId);
}

/**
 * Projects a staged copy with the canonical source conversion. Caller owns the transaction.
 * LineBridge：origin 固定 EXTERNAL_MONITOR（系統登入路徑切除）。
 */
function projectStagedSourceObservation(db: DatabaseSync, input: {
  sourceId: string; generation: number; observation: ExternalObservation;
}): boolean {
  const observation = input.observation;
  if (!observation.canonicalMessageId) return false;
  const changed = upsertCanonicalLineMessage(db, input.sourceId, observation);
  runSql(db, `INSERT INTO message_source_provenance(message_id,source_id,generation,observation_id,origin,redacted)
    VALUES (?,?,?,?,'EXTERNAL_MONITOR',1) ON CONFLICT(source_id,generation,observation_id)
    DO UPDATE SET origin=CASE WHEN message_source_provenance.origin='SYSTEM_LOGIN_LIVE'
      AND excluded.origin='SYSTEM_LOGIN_HISTORY' THEN message_source_provenance.origin ELSE excluded.origin END`,
  observation.canonicalMessageId, input.sourceId, input.generation, observation.observationId);
  markProjected(db, input.sourceId, input.generation, observation.observationId);
  return changed;
}

interface CheckpointRow {
  generation: number;
  cursor: Record<string, unknown>;
  initial_import_complete: boolean;
  committed_count: bigint;
  high_water: Record<string, unknown> | null;
  eligible_count: bigint | null;
  snapshot_digest: string | null;
  import_schema_version: string | null;
}
function readCheckpoint(db: DatabaseSync, sourceId: string): CheckpointRow | undefined {
  const row = getRow(db, `SELECT generation,cursor,initial_import_complete,committed_count,high_water,eligible_count,snapshot_digest,import_schema_version
    FROM external_source_checkpoints WHERE source_id=?`, sourceId);
  if (!row) return undefined;
  return { generation: asNumber(row.generation), cursor: parseJson<Record<string, unknown>>(row.cursor),
    initial_import_complete: asNumber(row.initial_import_complete) === 1, committed_count: asBigInt(row.committed_count),
    high_water: parseJsonOrNull<Record<string, unknown>>(row.high_water),
    eligible_count: row.eligible_count === null ? null : asBigInt(row.eligible_count),
    snapshot_digest: asTextOrNull(row.snapshot_digest), import_schema_version: asTextOrNull(row.import_schema_version) };
}

/**
 * LineBridge：取代 LINEJS 的 assertExternalSourceAuthority／noAgentAuthority（line_accounts、line_account_sources 已刪除）。
 * 只檢查 external_source_checkpoints：已有 checkpoint 且 generation 不同時拒絕。
 */
function assertSourceGeneration(db: DatabaseSync, sourceId: string, generation: number): void {
  const checkpoint = getRow(db, 'SELECT generation FROM external_source_checkpoints WHERE source_id=?', sourceId);
  if (checkpoint && asNumber(checkpoint.generation) !== generation) throw new Error('External source generation is stale');
}

function readBatch(db: DatabaseSync, sourceId: string, generation: number, batchId: string): { payload_digest: string; result: unknown } | undefined {
  const row = getRow(db, 'SELECT payload_digest,result FROM external_source_batches WHERE source_id=? AND generation=? AND batch_id=?',
    sourceId, generation, batchId);
  return row ? { payload_digest: asText(row.payload_digest), result: parseJson<unknown>(row.result) } : undefined;
}
function insertBatch(db: DatabaseSync, sourceId: string, generation: number, batchId: string, payloadDigest: string): void {
  runSql(db, `INSERT INTO external_source_batches(source_id,generation,batch_id,payload_digest,result) VALUES (?,?,?,?,'{}')`,
    sourceId, generation, batchId, payloadDigest);
}
function storeBatchResult(db: DatabaseSync, sourceId: string, generation: number, batchId: string, result: unknown): void {
  runSql(db, 'UPDATE external_source_batches SET result=? WHERE source_id=? AND generation=? AND batch_id=?',
    JSON.stringify(result), sourceId, generation, batchId);
}

export class ExternalMonitorRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** Read the source's current checkpoint before asking its reader for another bounded page. */
  readBatchFence(input: { sourceId: string; generation: number; signal?: AbortSignal }): ExternalBatchFence {
    requireSourceGeneration(input.sourceId, input.generation);
    input.signal?.throwIfAborted();
    const row = getRow(this.db, 'SELECT cursor FROM external_source_checkpoints WHERE source_id=? AND generation=?',
      input.sourceId, input.generation);
    return { expectedCheckpoint: row ? parseJson<Record<string, unknown>>(row.cursor) : null };
  }

  /**
   * LineBridge：取代 LINEJS bindVerifiedExternalSource 建立初次匯入 checkpoint 的那一段（帳號綁定本身已切除）。
   * 同一個 source 已有同 generation 的 checkpoint 時不動（與 LINEJS 相同）；generation 不同時拒絕。
   */
  beginInitialImport(input: { sourceId: string; generation: number; snapshotDigest: string; schemaVersion: string;
    highWater: Record<string, unknown> | null; eligibleCount: string | null; signal?: AbortSignal }): void {
    requireSourceGeneration(input.sourceId, input.generation);
    if (!/^[a-f0-9]{64}$/.test(input.snapshotDigest)
      || !requiredText(input.schemaVersion, 'schema version', 64)
      || (input.eligibleCount !== null && !/^(0|[1-9]\d*)$/.test(input.eligibleCount))
      || (input.highWater !== null && (!input.highWater || typeof input.highWater !== 'object'
        || Array.isArray(input.highWater)
        || Buffer.byteLength(stableJson(input.highWater), 'utf8') > MAX_CURSOR_BYTES))) throw new Error('Invalid external initial import metadata');
    input.signal?.throwIfAborted();
    transaction(this.db, () => {
      const existing = getRow(this.db, 'SELECT generation FROM external_source_checkpoints WHERE source_id=?', input.sourceId);
      if (existing) {
        if (asNumber(existing.generation) !== input.generation) throw new Error('External source generation is stale');
        return;
      }
      runSql(this.db, `INSERT INTO external_source_checkpoints(source_id,generation,cursor,initial_import_complete,
          committed_count,high_water,eligible_count,snapshot_digest,import_schema_version,updated_at)
        VALUES (?,?,'{}',0,0,?,?,?,?,${NOW_MS})`,
      input.sourceId, input.generation, input.highWater === null ? null : stableJson(input.highWater), input.eligibleCount,
      input.snapshotDigest, input.schemaVersion);
    });
  }

  getInitialImportState(input: { sourceId: string; generation: number; signal?: AbortSignal }): ExternalInitialImportState | null {
    input.signal?.throwIfAborted();
    const row = readCheckpoint(this.db, input.sourceId);
    if (!row || row.generation !== input.generation) return null;
    return { sourceId: input.sourceId, generation: input.generation,
      initialImportComplete: row.initial_import_complete, committedCount: String(row.committed_count),
      highWater: row.high_water, eligibleCount: row.eligible_count === null ? null : String(row.eligible_count),
      snapshotDigest: row.snapshot_digest, schemaVersion: row.import_schema_version, cursor: row.cursor };
  }

  resetUnfinishedInitialImport(input: { sourceId: string; generation: number; expectedCheckpoint: Record<string, unknown>;
    snapshotDigest: string; schemaVersion: string; highWater: Record<string, unknown> | null; eligibleCount: string | null;
    signal?: AbortSignal }): void {
    if (!/^[a-f0-9]{64}$/.test(input.snapshotDigest)
      || !requiredText(input.schemaVersion, 'schema version', 64)
      || (input.eligibleCount !== null && !/^(0|[1-9]\d*)$/.test(input.eligibleCount))) throw new Error('Invalid external import reset metadata');
    input.signal?.throwIfAborted();
    transaction(this.db, () => {
      const current = readCheckpoint(this.db, input.sourceId);
      if (!current || current.generation !== input.generation || current.initial_import_complete
        || stableJson(current.cursor) !== stableJson(input.expectedCheckpoint)) {
        throw new Error('Completed or changed imports cannot be reset');
      }
      runSql(this.db, 'DELETE FROM external_source_observations WHERE source_id=? AND generation=?', input.sourceId, input.generation);
      runSql(this.db, 'DELETE FROM external_source_conflicts WHERE source_id=? AND generation=?', input.sourceId, input.generation);
      runSql(this.db, 'DELETE FROM external_source_batches WHERE source_id=? AND generation=?', input.sourceId, input.generation);
      runSql(this.db, `UPDATE external_source_checkpoints SET cursor='{}',committed_count=0,high_water=?,
        eligible_count=?,snapshot_digest=?,import_schema_version=?,initial_import_complete=0,updated_at=${NOW_MS}
        WHERE source_id=? AND generation=?`,
      input.highWater === null ? null : stableJson(input.highWater), input.eligibleCount, input.snapshotDigest, input.schemaVersion,
      input.sourceId, input.generation);
    });
  }

  /**
   * 〔補強〕初次匯入直接讀 LINE 的資料庫：第一輪讀到最後一頁就標記完成。不核對筆數與快照；
   * checkpoint 的 cursor 必須還是呼叫端讀到的那一個。已完成時不動，回傳 false。
   */
  completeDirectInitialImport(input: { sourceId: string; generation: number; expectedCheckpoint: Record<string, unknown>;
    signal?: AbortSignal }): boolean {
    input.signal?.throwIfAborted();
    return transaction(this.db, () => {
      const current = readCheckpoint(this.db, input.sourceId);
      if (!current || current.generation !== input.generation || stableJson(current.cursor) !== stableJson(input.expectedCheckpoint)) {
        throw new Error('External initial import checkpoint is stale');
      }
      if (current.initial_import_complete) return false;
      runSql(this.db, `UPDATE external_source_checkpoints SET initial_import_complete=1,updated_at=${NOW_MS}
        WHERE source_id=? AND generation=? AND initial_import_complete=0`, input.sourceId, input.generation);
      return true;
    });
  }

  completeInitialImport(input: { sourceId: string; generation: number; expectedCheckpoint: Record<string, unknown>;
    finalCursor: Record<string, unknown> | null; highWater: Record<string, unknown> | null; signal?: AbortSignal }): void {
    input.signal?.throwIfAborted();
    transaction(this.db, () => {
      const current = readCheckpoint(this.db, input.sourceId);
      if (!current || current.generation !== input.generation || current.initial_import_complete
        || stableJson(current.cursor) !== stableJson(input.expectedCheckpoint)
        || stableJson(current.cursor) !== stableJson(input.finalCursor) || stableJson(current.high_water) !== stableJson(input.highWater)) {
        throw new Error('External initial import checkpoint is stale');
      }
      if (current.eligible_count !== null && current.eligible_count !== current.committed_count) {
        throw new Error('External initial import row count mismatch');
      }
      const pending = getRow(this.db, `SELECT 1 AS found FROM external_source_observations WHERE source_id=? AND generation=? AND status IN ('STAGED','CONFLICT') LIMIT 1`,
        input.sourceId, input.generation);
      if (pending) throw new Error('External initial import has unprojected observations');
      runSql(this.db, `UPDATE external_source_checkpoints SET initial_import_complete=1,updated_at=${NOW_MS}
        WHERE source_id=? AND generation=? AND initial_import_complete=0`, input.sourceId, input.generation);
    });
  }

  stageAndProjectBatch(input: ExternalObservationBatch): ExternalBatchResult {
    requireSourceGeneration(input.sourceId, input.generation);
    requiredText(input.batchId, 'batch ID', 512);
    if (!Array.isArray(input.observations) || input.observations.length > (input.initialImport === true ? MAX_INITIAL_IMPORT_OBSERVATIONS : MAX_OBSERVATIONS)) {
      throw new Error('External observation batch exceeds limit');
    }
    if (input.initialImport !== undefined && input.initialImport !== true) throw new Error('Invalid initial import page mode');
    if (!input.cursor || typeof input.cursor !== 'object' || Array.isArray(input.cursor)) throw new Error('Invalid external source cursor');
    const cursorJson = stableJson(input.cursor);
    if (Buffer.byteLength(cursorJson, 'utf8') > MAX_CURSOR_BYTES) throw new Error('External source cursor exceeds limit');
    if (input.expectedCheckpoint !== null && (!input.expectedCheckpoint || typeof input.expectedCheckpoint !== 'object'
      || Array.isArray(input.expectedCheckpoint))) throw new Error('Invalid external predecessor checkpoint');
    const expectedCheckpointJson = input.expectedCheckpoint === null ? null : stableJson(input.expectedCheckpoint);
    if (expectedCheckpointJson !== null && Buffer.byteLength(expectedCheckpointJson, 'utf8') > MAX_CURSOR_BYTES) {
      throw new Error('External predecessor checkpoint exceeds limit');
    }
    const observations = input.observations.map(normalizeObservation);
    if (input.initialImport && observations.some((observation) => observation.canonicalMessageId === null)) {
      throw new Error('External initial import page contains a row without a canonical message ID');
    }
    if (input.initialImport && new Set(observations.map((observation) => observation.observationId)).size !== observations.length) {
      throw new Error('External initial import page contains a duplicate observation');
    }
    if (input.tail && (!input.tail.marker || typeof input.tail.marker !== 'object'
      || Array.isArray(input.tail.marker))) throw new Error('Invalid external tail checkpoint');
    if (input.tail && input.expectedCheckpoint === null) throw new Error('External tail repair requires an existing checkpoint');
    if (input.tail && Buffer.byteLength(stableJson(input.tail), 'utf8') > MAX_CURSOR_BYTES) {
      throw new Error('External tail checkpoint exceeds limit');
    }
    if (input.tail && Buffer.byteLength(stableJson({ ...(input.expectedCheckpoint ?? {}), tail: input.tail.marker }), 'utf8') > MAX_CURSOR_BYTES) {
      throw new Error('External checkpoint exceeds limit');
    }
    // LineBridge：payload 不再包含 expectedModeRevision（mode_revision 已切除）。
    const payloadJson = stableJson({ expectedCheckpoint: input.expectedCheckpoint,
      initialImport: input.initialImport === true,
      cursor: input.cursor, tail: input.tail ?? null, observations });
    const batchLimit = input.initialImport === true ? MAX_INITIAL_IMPORT_BATCH_BYTES : MAX_BATCH_BYTES;
    if (Buffer.byteLength(payloadJson, 'utf8') > batchLimit) throw new Error('External observation batch exceeds limit');
    const payloadDigest = digest(payloadJson);
    input.signal?.throwIfAborted();
    const db = this.db;
    return transaction(db, () => {
      const priorBatch = readBatch(db, input.sourceId, input.generation, input.batchId);
      if (priorBatch) {
        if (priorBatch.payload_digest !== payloadDigest) throw new Error('External batch replay digest mismatch');
        const result = priorBatch.result as ExternalBatchResult;
        return { ...result, changedMessages: result.changedMessages ?? [], replayed: true };
      }
      const checkpointRow = readCheckpoint(db, input.sourceId);
      if (input.expectedCheckpoint === null ? checkpointRow !== undefined
        : !checkpointRow || checkpointRow.generation !== input.generation
          || stableJson(checkpointRow.cursor) !== expectedCheckpointJson) {
        throw new Error('External predecessor checkpoint mismatch');
      }
      if (input.initialImport) {
        if (!checkpointRow || checkpointRow.initial_import_complete) throw new Error('External initial import is no longer active');
      }
      let committedCursor = input.cursor;
      if (input.tail) committedCursor = { ...(input.expectedCheckpoint ?? {}), tail: input.tail.marker };
      insertBatch(db, input.sourceId, input.generation, input.batchId, payloadDigest);

      let projected = 0;
      let newlyProjected = 0;
      let conflicts = 0;
      const changedMessages: ExternalChangedMessage[] = [];
      if (input.initialImport && !input.tail && observations.length > 0 && supportsInitialPageBulkWrite(observations)) {
        const bulk = projectInitialPageBulk(db, input, observations);
        projected = bulk.projected;
        newlyProjected = bulk.newlyProjected;
        changedMessages.push(...bulk.changedMessages);
      } else {
        const nameCandidates: ExternalObservation[] = [];
        for (const observation of observations) {
          const normalizedJson = stableJson(observation);
          const normalizedDigest = canonicalDigest(observation);
          const staged = insertStagedObservation(db, input.sourceId, input.generation, input.batchId, observation, normalizedDigest, normalizedJson);
          if (!staged) {
            const prior = readStoredObservation(db, input.sourceId, input.generation, observation.observationId);
            const effectiveObservation = mergeStoredNativeFields(observation, prior?.normalized_payload, prior?.raw_native_payload);
            const effectiveJson = stableJson(effectiveObservation);
            const effectiveDigest = canonicalDigest(effectiveObservation);
            const nativeIdentityMatches = prior?.status === 'PROJECTED'
              && prior.canonical_message_id === effectiveObservation.canonicalMessageId
              && Boolean(prior.normalized_payload?.nativePayload || effectiveObservation.nativePayload);
            if (prior?.normalized_digest !== effectiveDigest && nativeIdentityMatches) {
              runSql(db, `UPDATE external_source_observations SET batch_id=?,canonical_message_id=?,
                normalized_digest=?,normalized_payload=?,conflict_reason=NULL
                WHERE source_id=? AND generation=? AND observation_id=?`,
              input.batchId, effectiveObservation.canonicalMessageId, effectiveDigest, effectiveJson,
              input.sourceId, input.generation, observation.observationId);
              nameCandidates.push(effectiveObservation);
              if (upsertCanonicalLineMessage(db, input.sourceId, effectiveObservation)) {
                changedMessages.push({ chatType: effectiveObservation.chatType, chatId: effectiveObservation.chatId,
                  messageId: effectiveObservation.canonicalMessageId! });
              }
              projected++;
            } else if (prior?.normalized_digest !== effectiveDigest) {
              insertSourceConflict(db, input.sourceId, input.generation, input.batchId, effectiveObservation, effectiveDigest, effectiveJson,
                'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST');
              conflicts++;
            } else if (prior?.status === 'CONFLICT') conflicts++;
            else if (input.initialImport && prior?.status !== 'PROJECTED') throw new Error('External initial import found a staged observation');
            else if (prior?.status === 'PROJECTED') {
              if (nativeFieldsDiffer(prior.normalized_payload, effectiveObservation)) {
                runSql(db, `UPDATE external_source_observations SET batch_id=?,normalized_payload=?
                  WHERE source_id=? AND generation=? AND observation_id=?`,
                input.batchId, effectiveJson, input.sourceId, input.generation, observation.observationId);
              }
              if (input.tail && prior.normalized_digest === effectiveDigest) {
                const repair = this.repairProjectedObservation(input, effectiveObservation);
                if (repair.status === 'CONFLICT') {
                  insertSourceConflict(db, input.sourceId, input.generation, input.batchId, effectiveObservation, effectiveDigest, effectiveJson,
                    'CANONICAL_ARCHIVE_MISMATCH');
                  conflicts++;
                }
                else {
                  nameCandidates.push(effectiveObservation);
                  if (repair.changed) changedMessages.push({ chatType: effectiveObservation.chatType, chatId: effectiveObservation.chatId,
                    messageId: effectiveObservation.canonicalMessageId! });
                  projected++;
                }
              } else {
                nameCandidates.push(effectiveObservation);
                if (effectiveObservation.nativePayload || effectiveObservation.nativeStickerMetadata) {
                  if (upsertCanonicalLineMessage(db, input.sourceId, effectiveObservation)) {
                    changedMessages.push({ chatType: effectiveObservation.chatType, chatId: effectiveObservation.chatId,
                      messageId: effectiveObservation.canonicalMessageId! });
                  }
                }
                projected++;
              }
            }
            continue;
          }
          if (!observation.canonicalMessageId) continue;
          nameCandidates.push(observation);
          const changed = projectStagedSourceObservation(db, { sourceId: input.sourceId, generation: input.generation, observation });
          if (changed && observation.canonicalMessageId) changedMessages.push({ chatType: observation.chatType, chatId: observation.chatId, messageId: observation.canonicalMessageId });
          projected++;
          newlyProjected++;
        }
        const updatedNames = upsertCommunityMemberNames(db, nameCandidates);
        addNameChangedMessages(changedMessages, nameCandidates, updatedNames);
        addUniqueChangedMessages(changedMessages, updateExternalMentionRanges(db, nameCandidates));
      }
      if (input.initialImport && conflicts > 0) throw new Error('External initial import page contains a conflict');
      compactWrittenObservations(db, input.sourceId, input.generation, observations.map((row) => row.observationId));
      const result: ExternalBatchResult ={ staged: observations.length, projected, conflicts, replayed: false, changedMessages };
      runSql(db, `INSERT INTO external_source_checkpoints(source_id,generation,cursor,committed_count,updated_at)
        VALUES (?,?,?,?,${NOW_MS}) ON CONFLICT(source_id) DO UPDATE SET generation=excluded.generation,
          cursor=excluded.cursor,committed_count=external_source_checkpoints.committed_count+excluded.committed_count,updated_at=${NOW_MS}`,
      input.sourceId, input.generation, stableJson(committedCursor), input.initialImport ? newlyProjected : 0);
      storeBatchResult(db, input.sourceId, input.generation, input.batchId, result);
      return result;
    });
  }

  /** Commits one bounded native catalog page without moving message progress. */
  storeNativeCatalogPage(input: { sourceId: string; generation: number;
    expectedCheckpoint: Record<string, unknown> | null; snapshotDigest: string; batchId: string;
    records: readonly NativeCatalogRecord[]; signal?: AbortSignal }): NativeCatalogPageResult {
    requireSourceGeneration(input.sourceId, input.generation);
    if (!/^[a-f0-9]{64}$/.test(input.snapshotDigest)) throw new Error('Invalid external snapshot digest');
    if (!input.batchId.startsWith('catalog:')) throw new Error('Native catalog batch ID must use the catalog prefix');
    requiredText(input.batchId, 'catalog batch ID', 512);
    if (!Array.isArray(input.records) || input.records.length > MAX_NATIVE_CATALOG_RECORDS) throw new Error('Native catalog page exceeds record limit');
    if (input.expectedCheckpoint !== null && (!isPlainRecord(input.expectedCheckpoint)
      || Buffer.byteLength(stableJson(input.expectedCheckpoint), 'utf8') > MAX_CURSOR_BYTES)) {
      throw new Error('Invalid external predecessor checkpoint');
    }
    const parsedRecords = input.records.map((record) => NativeCatalogRecordSchema.parse(record));
    const uniqueRecords = new Map<string, NativeCatalogRecord>();
    for (const record of parsedRecords) {
      const key = stableJson([record.tableName, record.recordKey]);
      const prior = uniqueRecords.get(key);
      if (prior && prior.nativePayload.sourceDigest !== record.nativePayload.sourceDigest) {
        throw new Error('Native catalog page contains a duplicate key with different source data');
      }
      if (!prior) uniqueRecords.set(key, record);
    }
    const records = [...uniqueRecords.values()];
    // LineBridge：payload 不再包含 expectedModeRevision。
    const payloadJson = stableJson({ expectedCheckpoint: input.expectedCheckpoint,
      snapshotDigest: input.snapshotDigest, records: parsedRecords });
    if (Buffer.byteLength(payloadJson, 'utf8') > MAX_NATIVE_CATALOG_PAGE_BYTES) throw new Error('Native catalog page exceeds byte limit');
    const payloadDigest = digest(payloadJson);
    input.signal?.throwIfAborted();
    const db = this.db;
    return transaction(db, () => {
      const prior = readBatch(db, input.sourceId, input.generation, input.batchId);
      if (prior) {
        if (prior.payload_digest !== payloadDigest) throw new Error('External batch replay digest mismatch');
        return { ...(prior.result as NativeCatalogPageResult), replayed: true };
      }
      const current = readCheckpoint(db, input.sourceId);
      if (!current || current.generation !== input.generation
        || stableJson(current.cursor) !== stableJson(input.expectedCheckpoint) || current.snapshot_digest !== input.snapshotDigest) {
        throw new Error('External predecessor checkpoint mismatch');
      }
      insertBatch(db, input.sourceId, input.generation, input.batchId, payloadDigest);
      let changed = 0;
      for (const record of records) {
        const upserted = getRow(db, `INSERT INTO native_source_catalog_records(
            source_id,generation,table_name,record_key,source_digest,native_payload) VALUES (?,?,?,?,?,?)
          ON CONFLICT(source_id,generation,table_name,record_key) DO UPDATE SET
            source_digest=excluded.source_digest,native_payload=excluded.native_payload,updated_at=${NOW_MS}
          WHERE native_source_catalog_records.source_digest IS NOT excluded.source_digest
          RETURNING record_key`,
        input.sourceId, input.generation, record.tableName, record.recordKey, record.nativePayload.sourceDigest,
        JSON.stringify(record.nativePayload));
        if (upserted) changed++;
      }
      const result: NativeCatalogPageResult = { stored: records.length, changed, replayed: false };
      storeBatchResult(db, input.sourceId, input.generation, input.batchId, result);
      return result;
    });
  }

  /**
   * Commits one bounded native directory page (friend names and computed conversation titles) in a
   * single transaction. Idempotent upserts; it never moves message progress. A computed title
   * overwrites a stale one, but an empty computed title never blanks an existing title.
   */
  storeNativeDirectoryPage(input: { sourceId: string; generation: number;
    rows: readonly NativeDirectoryRow[]; signal?: AbortSignal }): NativeDirectoryPageResult {
    requireSourceGeneration(input.sourceId, input.generation);
    if (!Array.isArray(input.rows) || input.rows.length > MAX_NATIVE_DIRECTORY_ROWS) throw new Error('Native directory page exceeds row limit');
    const rows = input.rows.map((row) => NativeDirectoryRowSchema.parse(row));
    const contacts = rows.flatMap((row) => row.kind === 'contact'
      ? [{ mid: row.mid, displayName: row.displayName, nickname: row.nickname,
        ...(row.picturePath === undefined ? {} : { picturePath: row.picturePath }), nativeType: row.type, nativeStatus: row.status }] : []);
    const contactPictures = new Map(contacts.map((contact) => [contact.mid, normalizeNativePicturePath(contact.picturePath)]));
    const conversations = new Map<string, { chat_type: ChatType; chat_id: string; title: string | null; picture_path: string | null; native_metadata: NativeConversationMetadata }>();
    for (const row of rows) {
      if (row.kind !== 'conversation') continue;
      conversations.set(stableJson([row.chatType, row.chatId]), { chat_type: row.chatType, chat_id: row.chatId,
        title: row.title, picture_path: row.chatType === 'direct' ? contactPictures.get(row.chatId) ?? null : normalizeNativePicturePath(row.picturePath),
        native_metadata: NativeConversationMetadataSchema.parse(row.nativeMetadata) });
    }
    const conversationRows = [...conversations.values()];
    input.signal?.throwIfAborted();
    const db = this.db;
    return transaction(db, () => {
      assertSourceGeneration(db, input.sourceId, input.generation);
      const contactsChanged = upsertLineContacts(db, contacts);
      const directPeerIds = [...new Set(conversationRows.filter((row) => row.chat_type === 'direct').map((row) => row.chat_id))];
      const persistedPictures = new Map<string, string | null>();
      if (directPeerIds.length > 0) {
        const persisted = allRows(db, 'SELECT mid,picture_path FROM line_contacts WHERE mid IN (SELECT value FROM json_each(?))', jsonIds(directPeerIds));
        for (const contact of persisted) persistedPictures.set(asText(contact.mid), asTextOrNull(contact.picture_path));
      }
      for (const row of conversationRows) {
        if (row.chat_type !== 'direct') continue;
        row.picture_path = contactPictures.get(row.chat_id) ?? persistedPictures.get(row.chat_id) ?? null;
      }
      let conversationsChanged = 0;
      for (const row of conversationRows) {
        const existing = getRow(db, 'SELECT title,native_metadata,picture_path FROM conversations WHERE chat_type=? AND chat_id=?',
          row.chat_type, row.chat_id);
        if (!existing) {
          runSql(db, 'INSERT INTO conversations(chat_type,chat_id,title,native_metadata,picture_path) VALUES (?,?,?,?,?)',
            row.chat_type, row.chat_id, row.title ?? '', JSON.stringify(row.native_metadata), row.picture_path);
          conversationsChanged++;
          continue;
        }
        const nextPicture = row.picture_path ?? asTextOrNull(existing.picture_path);
        if ((row.title !== null && existing.title !== row.title)
          || !sameJson(existing.native_metadata, row.native_metadata)
          || asTextOrNull(existing.picture_path) !== nextPicture) {
          runSql(db, `UPDATE conversations SET title=COALESCE(?,title),native_metadata=?,picture_path=?,updated_at=${NOW_MS}
            WHERE chat_type=? AND chat_id=?`, row.title, JSON.stringify(row.native_metadata), nextPicture, row.chat_type, row.chat_id);
          conversationsChanged++;
        }
      }
      return { contacts: contacts.length, contactsChanged, conversationsChanged };
    });
  }

  /** Commits one live forward page and its bounded tail reconciliation atomically. */
  commitDirectPoll(input: ExternalDirectPollInput): ExternalDirectPollResult {
    requireSourceGeneration(input.sourceId, input.generation);
    requiredText(input.batchId, 'batch ID', 512);
    if (!input.cursor || typeof input.cursor !== 'object' || Array.isArray(input.cursor)
      || Buffer.byteLength(stableJson(input.cursor), 'utf8') > MAX_CURSOR_BYTES) throw new Error('Invalid external source cursor');
    if (input.expectedCheckpoint !== null && (!input.expectedCheckpoint || typeof input.expectedCheckpoint !== 'object'
      || Array.isArray(input.expectedCheckpoint) || Buffer.byteLength(stableJson(input.expectedCheckpoint), 'utf8') > MAX_CURSOR_BYTES)) {
      throw new Error('Invalid external predecessor checkpoint');
    }
    if (!Array.isArray(input.forwardObservations) || input.forwardObservations.length > MAX_OBSERVATIONS) {
      throw new Error('External forward page exceeds limit');
    }
    if (!Array.isArray(input.tailObservations) || input.tailObservations.length > MAX_TAIL_OBSERVATIONS) throw new Error('External live tail exceeds limit');
    const tailWindow = input.tailWindow === undefined ? undefined : normalizeTailWindow(input.tailWindow);
    const presenceWindows = input.presenceWindows === undefined ? undefined : normalizePresenceWindows(input.presenceWindows);
    if (presenceWindows !== undefined && tailWindow === undefined) throw new Error('External presence windows require a tail window');
    const forward = input.forwardObservations.map(normalizeObservation);
    const tail = input.tailObservations.map(normalizeObservation);
    if (forward.some((row) => row.canonicalMessageId === null) || tail.some((row) => row.canonicalMessageId === null)) {
      throw new Error('External direct poll contains a row without a canonical message ID');
    }
    if (new Set(forward.map((row) => row.observationId)).size !== forward.length
      || new Set(tail.map((row) => row.observationId)).size !== tail.length) throw new Error('External direct poll contains duplicate observations');
    const unreadEntries = normalizeUnreadCounts(input.unreadCounts);
    const readCountEntries = normalizeUnreadCounts(input.readCounts);
    const expectedCheckpointJson = input.expectedCheckpoint === null ? null : stableJson(input.expectedCheckpoint);
    // LineBridge：payload 不再包含 expectedModeRevision、dispatchEligible（Agent dispatch 已切除）。
    const payloadJson = stableJson({ expectedCheckpoint: input.expectedCheckpoint,
      cursor: input.cursor, forwardObservations: forward, tailObservations: tail,
      ...(tailWindow === undefined ? {} : { tailWindow }),
      ...(presenceWindows === undefined ? {} : { presenceWindows }),
      ...(unreadEntries === undefined ? {} : { unreadCounts: unreadEntries }),
      ...(readCountEntries === undefined ? {} : { readCounts: readCountEntries }) });
    if (Buffer.byteLength(payloadJson, 'utf8') > MAX_BATCH_BYTES) throw new Error('External observation batch exceeds limit');
    const payloadDigest = digest(payloadJson);
    input.signal?.throwIfAborted();
    const db = this.db;

    return transaction(db, () => {
      const priorBatch = readBatch(db, input.sourceId, input.generation, input.batchId);
      if (priorBatch) {
        if (priorBatch.payload_digest !== payloadDigest) throw new Error('External batch replay digest mismatch');
        return { ...(priorBatch.result as ExternalDirectPollResult), changedMessages: [], unreadChanged: 0, replayed: true };
      }

      const checkpointRow = readCheckpoint(db, input.sourceId);
      if (input.expectedCheckpoint === null ? checkpointRow !== undefined
        : !checkpointRow || checkpointRow.generation !== input.generation
          || stableJson(checkpointRow.cursor) !== expectedCheckpointJson) throw new Error('External predecessor checkpoint mismatch');

      const changed = new Map<string, ExternalChangedMessage>();
      let projected = 0;
      let conflicts = 0;
      let tailRepaired = 0;
      let receiptWritten = false;
      const ensureBatchReceipt = () => {
        if (receiptWritten) return;
        insertBatch(db, input.sourceId, input.generation, input.batchId, payloadDigest);
        receiptWritten = true;
      };
      const rememberChanged = (row: ExternalObservation) => {
        if (row.canonicalMessageId) changed.set(stableJson([row.chatType, row.chatId, row.canonicalMessageId]),
          { chatType: row.chatType, chatId: row.chatId, messageId: row.canonicalMessageId });
      };

      const nameCandidates: ExternalObservation[] = [];
      if (forward.length) {
        ensureBatchReceipt();
        for (const incomingObservation of forward) {
          if (isLocalSendingRow(incomingObservation)) continue;
          let observation = incomingObservation;
          let normalizedJson = stableJson(observation);
          let normalizedDigest = canonicalDigest(observation);
          const staged = insertStagedObservation(db, input.sourceId, input.generation, input.batchId, observation, normalizedDigest, normalizedJson);
          // LineBridge：LINEJS 在這裡建立 Agent dispatch 回執（external_monitor_agent_receipts），已切除。
          if (!staged) {
            const row = readStoredObservation(db, input.sourceId, input.generation, observation.observationId);
            observation = mergeStoredNativeFields(incomingObservation, row?.normalized_payload, row?.raw_native_payload);
            normalizedJson = stableJson(observation);
            normalizedDigest = canonicalDigest(observation);
            if (row?.normalized_digest !== normalizedDigest && row?.status === 'PROJECTED'
              && row.canonical_message_id === observation.canonicalMessageId) {
              runSql(db, `UPDATE external_source_observations SET batch_id=?,canonical_message_id=?,
                normalized_digest=?,normalized_payload=?,conflict_reason=NULL
                WHERE source_id=? AND generation=? AND observation_id=?`,
              input.batchId, observation.canonicalMessageId, normalizedDigest, normalizedJson,
              input.sourceId, input.generation, observation.observationId);
              nameCandidates.push(observation);
              if (upsertCanonicalLineMessage(db, input.sourceId, observation)) rememberChanged(observation);
              insertProvenanceIfMissing(db, input.sourceId, input.generation, observation);
              projected++;
              continue;
            }
            if (row?.normalized_digest !== normalizedDigest) {
              insertSourceConflict(db, input.sourceId, input.generation, input.batchId, observation, normalizedDigest, normalizedJson,
                'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST');
              conflicts++;
              continue;
            }
            if (row?.status === 'CONFLICT') { conflicts++; continue; }
            if (row?.status === 'PROJECTED' && nativeFieldsDiffer(row.normalized_payload, observation)) {
              runSql(db, `UPDATE external_source_observations SET batch_id=?,normalized_payload=?
                WHERE source_id=? AND generation=? AND observation_id=?`,
              input.batchId, normalizedJson, input.sourceId, input.generation, observation.observationId);
            }
          }
          nameCandidates.push(observation);
          if (upsertCanonicalLineMessage(db, input.sourceId, observation)) rememberChanged(observation);
          // LineBridge：LINEJS 在這裡做 schedule forward、task trigger、todo capture，已切除。
          insertProvenanceIfMissing(db, input.sourceId, input.generation, observation);
          markProjected(db, input.sourceId, input.generation, observation.observationId);
          projected++;
        }
        // 〔補強〕committed_count 加上這一頁寫入的筆數（初次匯入直接讀時當作進度）。
        runSql(db, `INSERT INTO external_source_checkpoints(source_id,generation,cursor,committed_count,updated_at)
          VALUES (?,?,?,?,${NOW_MS}) ON CONFLICT(source_id) DO UPDATE SET generation=excluded.generation,
            cursor=excluded.cursor,committed_count=external_source_checkpoints.committed_count+excluded.committed_count,updated_at=${NOW_MS}`,
        input.sourceId, input.generation, stableJson(input.cursor), projected);
      }

      for (const incomingObservation of tail) {
        if (isLocalSendingRow(incomingObservation)) continue;
        const row = readStoredObservation(db, input.sourceId, input.generation, incomingObservation.observationId);
        const observation = mergeStoredNativeFields(incomingObservation, row?.normalized_payload, row?.raw_native_payload);
        if (row && row.canonical_message_id !== observation.canonicalMessageId) {
          throw new Error('External live tail observation identity mismatch');
        }
        if (row?.status === 'CONFLICT') throw new Error('External live tail observation is in conflict');
        const provenance = getRow(db, 'SELECT message_id FROM message_source_provenance WHERE source_id=? AND generation=? AND observation_id=?',
          input.sourceId, input.generation, observation.observationId);
        if (provenance && provenance.message_id !== observation.canonicalMessageId) throw new Error('External live tail provenance identity mismatch');
        const normalizedDigest = canonicalDigest(observation);
        const canonicalMatches = canonicalLineMessageMatches(db, observation);
        const needsProjection = !row || row.status !== 'PROJECTED' || row.normalized_digest !== normalizedDigest
          || !canonicalMatches || !provenance || nativeFieldsDiffer(row.normalized_payload, observation);
        if (needsProjection) ensureBatchReceipt();
        if (!row) {
          runSql(db, `INSERT INTO external_source_observations(source_id,generation,observation_id,batch_id,
            canonical_message_id,normalized_digest,normalized_payload,status) VALUES (?,?,?,?,?,?,?,'STAGED')`,
          input.sourceId, input.generation, observation.observationId, input.batchId,
          observation.canonicalMessageId, normalizedDigest, stableJson(observation));
        } else if (needsProjection) {
          runSql(db, `UPDATE external_source_observations SET batch_id=?,canonical_message_id=?,
            normalized_digest=?,normalized_payload=?,status='STAGED',conflict_reason=NULL
            WHERE source_id=? AND generation=? AND observation_id=?`,
          input.batchId, observation.canonicalMessageId, normalizedDigest, stableJson(observation),
          input.sourceId, input.generation, observation.observationId);
        }
        nameCandidates.push(observation);
        const wasChanged = upsertCanonicalLineMessage(db, input.sourceId, observation);
        if (!provenance) insertProvenanceIfMissing(db, input.sourceId, input.generation, observation);
        if (needsProjection) markProjected(db, input.sourceId, input.generation, observation.observationId);
        if (needsProjection) tailRepaired++;
        if (wasChanged) rememberChanged(observation);
      }

      if (tailWindow !== undefined) {
        const marks = reconcileSourceDeletions(db, input, tailWindow, tail, forward);
        if (marks.length > 0) ensureBatchReceipt();
        for (const row of marks) changed.set(stableJson([row.chatType, row.chatId, row.messageId]), row);
      }
      let presenceGuardedMissing = 0;
      for (const window of presenceWindows ?? []) {
        const presence = reconcilePresenceWindow(db, input, window, tail, forward);
        presenceGuardedMissing += presence.guardedMissing;
        if (presence.marks.length > 0) ensureBatchReceipt();
        for (const row of presence.marks) changed.set(stableJson([row.chatType, row.chatId, row.messageId]), row);
      }
      const updatedNames = upsertCommunityMemberNames(db, nameCandidates);
      const updatedMentions = updateExternalMentionRanges(db, nameCandidates);
      if (updatedNames.size > 0 && !receiptWritten) ensureBatchReceipt();
      if (updatedMentions.length > 0 && !receiptWritten) ensureBatchReceipt();
      for (const observation of nameCandidates) {
        const memberKey = communityMemberKey(observation);
        if (!observation.canonicalMessageId || memberKey === null || !updatedNames.has(memberKey)) continue;
        changed.set(stableJson([observation.chatType, observation.chatId, observation.canonicalMessageId]), {
          chatType: observation.chatType, chatId: observation.chatId, messageId: observation.canonicalMessageId });
      }
      for (const row of updatedMentions) changed.set(stableJson([row.chatType, row.chatId, row.messageId]), row);

      // LINE's _chat._unreadCount is the only authority: listed chats take that count, every other conversation
      // becomes 0. Only rows whose value changes are written (updated_at is left alone to keep list order).
      // LineBridge：LINEJS 排除 '__local_agent_room__'（Agent 平台的本機聊天室），已切除。
      let unreadChanged = 0;
      if (unreadEntries !== undefined) {
        const wanted = new Map(unreadEntries);
        for (const conversation of allRows(db, 'SELECT chat_type,chat_id,unread_count FROM conversations')) {
          const count = wanted.get(asText(conversation.chat_id)) ?? 0;
          if (asNumber(conversation.unread_count) === count) continue;
          unreadChanged += runSql(db, 'UPDATE conversations SET unread_count=? WHERE chat_type=? AND chat_id=?',
            count, asText(conversation.chat_type), asText(conversation.chat_id));
        }
        if (unreadChanged > 0) ensureBatchReceipt();
      }

      // 〔補強〕（0.1.20）自己訊息的已讀數照 LINE 的 _readCount（只寫有變的列；raw 的這一格是易變欄，不產生編輯版本）。
      let readCountChanged = 0;
      if (readCountEntries !== undefined) {
        for (const [messageId, count] of readCountEntries) {
          const row = getRow(db, 'SELECT chat_type,chat_id,message_id,raw FROM messages WHERE message_id=?', messageId);
          if (!row) continue;
          const next = withNativeReadCount(parseJsonOrNull<Record<string, unknown>>(row.raw), count);
          if (next === null) continue;
          readCountChanged += runSql(db, 'UPDATE messages SET raw=? WHERE message_id=?', JSON.stringify(next), messageId);
          changed.set(stableJson([asText(row.chat_type), asText(row.chat_id), messageId]),
            { chatType: asText(row.chat_type) as ExternalChangedMessage['chatType'], chatId: asText(row.chat_id), messageId });
        }
        if (readCountChanged > 0) ensureBatchReceipt();
      }

      compactWrittenObservations(db, input.sourceId, input.generation, [...forward, ...tail].map((row) => row.observationId));
      const result: ExternalDirectPollResult = { staged: forward.length, projected, conflicts, replayed: false,
        changedMessages: [...changed.values()], tailRepaired, unreadChanged, readCountChanged,
        ...(presenceGuardedMissing > 0 ? { presenceGuardedMissing } : {}) };
      if (receiptWritten) storeBatchResult(db, input.sourceId, input.generation, input.batchId, result);
      return result;
    });
  }

  /**
   * 〔補強〕舊資料的背景整理：從 meta 記錄的 rowid 往後讀 limit 列觀察列，拿掉與訊息 raw.native 相同的 nativePayload，
   * 再把進度寫回 meta，三件事在同一個交易。meta 沒有進度（沒有要整理的資料）或已讀到結尾時回傳 done。
   */
  compactNextObservationPage(input: { limit: number }): { done: boolean; compacted: number } {
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 1000) throw new Error('Invalid compaction page limit');
    const db = this.db;
    return transaction(db, () => {
      const progressRow = getRow(db, 'SELECT value FROM meta WHERE key=?', OBSERVATION_COMPACTION_META_KEY);
      const progress = progressRow ? parseJsonOrNull<unknown>(progressRow.value) : null;
      if (!isPlainRecord(progress) || !Number.isSafeInteger(progress.afterRowId)) return { done: true, compacted: 0 };
      const rows = allRows(db, `${COMPACTION_SELECT_SQL} WHERE o.rowid > ? ORDER BY o.rowid LIMIT ?`,
        progress.afterRowId as number, input.limit);
      if (rows.length === 0) {
        runSql(db, 'DELETE FROM meta WHERE key=?', OBSERVATION_COMPACTION_META_KEY);
        return { done: true, compacted: 0 };
      }
      const compacted = writeCompactedRows(db, rows);
      runSql(db, 'UPDATE meta SET value=? WHERE key=?',
        JSON.stringify({ afterRowId: asNumber(rows[rows.length - 1]!.row_id) }), OBSERVATION_COMPACTION_META_KEY);
      return { done: false, compacted };
    });
  }

  private repairProjectedObservation(input: ExternalObservationBatch,
    observation: ExternalObservation): { status: 'OK' | 'CONFLICT'; changed: boolean } {
    if (!observation.canonicalMessageId) return { status: 'OK', changed: false };
    const provenance = getRow(this.db, 'SELECT message_id FROM message_source_provenance WHERE source_id=? AND generation=? AND observation_id=?',
      input.sourceId, input.generation, observation.observationId);
    if (provenance && provenance.message_id !== observation.canonicalMessageId) return { status: 'CONFLICT', changed: false };
    const changed = upsertCanonicalLineMessage(this.db, input.sourceId, observation);
    if (!provenance) runSql(this.db, `INSERT INTO message_source_provenance(message_id,source_id,generation,observation_id,origin,redacted)
      VALUES (?,?,?,?,'EXTERNAL_MONITOR',1)`,
    observation.canonicalMessageId, input.sourceId, input.generation, observation.observationId);
    return { status: 'OK', changed };
  }
}

const MAX_TAIL_IDS = 50;
const MAX_TAIL_OBSERVATIONS = 100;
const MAX_PRESENCE_MISSING = 20;
const MAX_PRESENCE_WINDOWS = 4;
const MAX_PRESENCE_IDS = 500;
function normalizePresenceWindows(value: ExternalPresenceWindow[]): ExternalPresenceWindow[] {
  if (!Array.isArray(value) || value.length > MAX_PRESENCE_WINDOWS) throw new Error('Invalid external presence windows');
  return value.map((window) => {
    if (!isPlainRecord(window) || typeof window.chatId !== 'string' || !window.chatId || window.chatId.length > 512
      || typeof window.lowerTime !== 'string' || !/^\d{1,16}$/.test(window.lowerTime)
      || !Array.isArray(window.ids) || window.ids.length > MAX_PRESENCE_IDS
      || window.ids.some((id) => typeof id !== 'string' || !id || id.length > 512) || new Set(window.ids).size !== window.ids.length) {
      throw new Error('Invalid external presence window');
    }
    return { chatId: window.chatId, upper: normalizeTailCursor(window.upper), lowerTime: window.lowerTime, ids: [...window.ids] };
  });
}

/**
 * Marks messages of one chat whose original row is missing from a presence window (deleted at the source). Same rule as
 * reconcileSourceDeletions, limited to that chat and to the window's time range (lowerTime exclusive). Marks nothing when more than
 * MAX_PRESENCE_MISSING rows are missing. A window without ids is valid: every stored row in its range is missing.
 * LineBridge：PostgreSQL 改寫成 SQLite（同 reconcileSourceDeletions 的改法）：沒有 account_id；occurred_at 已是整數毫秒；
 * LIKE 改 GLOB；normalized_payload 是 JSON 文字，用 json_extract；交易內不需要 FOR UPDATE。
 */
function reconcilePresenceWindow(db: DatabaseSync, input: ExternalDirectPollInput, window: ExternalPresenceWindow,
  tail: readonly ExternalObservation[], forward: readonly ExternalObservation[]): { marks: ExternalChangedMessage[]; guardedMissing: number } {
  const present = [...window.ids.map((id) => `official-line-db:${id}`), ...tail.map((row) => row.observationId),
    ...forward.map((row) => row.observationId)];
  const changed: ExternalChangedMessage[] = [];
  // Rows of this window that are visible again lose their mark (same rule as reconcileSourceDeletions for tail rows).
  if (window.ids.length > 0) {
    const cleared = allRows(db,
      `UPDATE messages SET raw=json_remove(raw,'$.sourceDeleted') WHERE json_type(raw,'$.sourceDeleted') IS NOT NULL AND message_id IN (
         SELECT p.message_id FROM message_source_provenance p
         WHERE p.source_id=? AND p.generation=? AND p.observation_id IN (SELECT value FROM json_each(?)))
       RETURNING chat_type,chat_id,message_id`,
      input.sourceId, input.generation, jsonIds(window.ids.map((id) => `official-line-db:${id}`)));
    for (const row of cleared) changed.push({ chatType: asText(row.chat_type) as ChatType, chatId: asText(row.chat_id), messageId: asText(row.message_id) });
  }
  const missing = allRows(db,
    `SELECT m.chat_type,m.chat_id,m.message_id FROM messages m
     WHERE m.chat_type IN ('direct','group','room','community','thread') AND m.chat_id=?
      AND m.occurred_at > ? AND m.occurred_at <= ?
      AND json_type(m.raw,'$.sourceDeleted') IS NULL AND m.message_id IN (
       SELECT p.message_id FROM message_source_provenance p
       JOIN external_source_observations o ON o.source_id=p.source_id AND o.generation=p.generation AND o.observation_id=p.observation_id
        AND json_extract(o.normalized_payload,'$.nativeConversationId')=?
       WHERE p.source_id=? AND p.generation=? AND p.observation_id GLOB 'official-line-db:*'
        AND p.observation_id NOT IN (SELECT value FROM json_each(?)))
     ORDER BY m.occurred_at DESC,m.message_id DESC LIMIT ${MAX_PRESENCE_IDS}`,
    window.chatId, BigInt(window.lowerTime), BigInt(window.upper.createdTime), window.chatId,
    input.sourceId, input.generation, jsonIds(present));
  if (missing.length === 0) return { marks: changed, guardedMissing: 0 };
  if (missing.length > MAX_PRESENCE_MISSING) return { marks: changed, guardedMissing: missing.length };
  runSql(db, `UPDATE messages SET raw=json_set(COALESCE(raw,'{}'),'$.sourceDeleted',json_object('detectedAt',?))
    WHERE message_id IN (SELECT value FROM json_each(?))`,
  new Date().toISOString(), jsonIds(missing.map((row) => asText(row.message_id))));
  for (const row of missing) changed.push({ chatType: asText(row.chat_type) as ChatType, chatId: asText(row.chat_id), messageId: asText(row.message_id) });
  return { marks: changed, guardedMissing: 0 };
}

function normalizeTailCursor(value: unknown): ExternalTailCursor {
  if (!isPlainRecord(value) || typeof value.createdTime !== 'string' || !/^\d{1,16}$/.test(value.createdTime)
    || typeof value.id !== 'string' || !value.id || value.id.length > 512) throw new Error('Invalid external tail window cursor');
  return { createdTime: value.createdTime, id: value.id };
}
function normalizeTailWindow(value: ExternalTailWindow): ExternalTailWindow {
  if (!isPlainRecord(value) || !Array.isArray(value.ids) || value.ids.length > MAX_TAIL_IDS
    || value.ids.some((id) => typeof id !== 'string' || !id || id.length > 512) || new Set(value.ids).size !== value.ids.length) {
    throw new Error('Invalid external tail window ids');
  }
  return { upper: normalizeTailCursor(value.upper), lower: value.lower === null ? null : normalizeTailCursor(value.lower),
    ids: [...value.ids] };
}

/**
 * Marks messages of this source whose original row is missing from a complete round tail (deleted at the source) and clears
 * the mark of tail rows that are visible again. Touches only `messages.raw.sourceDeleted`; the exact lower-boundary
 * millisecond is never judged.
 */
function reconcileSourceDeletions(db: DatabaseSync, input: ExternalDirectPollInput, window: ExternalTailWindow,
  tail: readonly ExternalObservation[], forward: readonly ExternalObservation[]): ExternalChangedMessage[] {
  const present = [...window.ids.map((id) => `official-line-db:${id}`), ...tail.map((row) => row.observationId)];
  for (const row of forward) present.push(row.observationId);
  // occurred_at 已是整數毫秒，對應 LINEJS 的 round(extract(epoch from date_trunc('milliseconds', ...)) * 1000)。
  // LIKE 在 SQLite 不分大小寫，改用 GLOB 維持 PostgreSQL LIKE 的大小寫敏感。
  const missing = allRows(db,
    `SELECT m.chat_type,m.chat_id,m.message_id FROM messages m
     WHERE json_type(m.raw,'$.sourceDeleted') IS NULL AND m.message_id IN (
       SELECT p.message_id FROM message_source_provenance p
       WHERE p.source_id=? AND p.generation=? AND p.observation_id GLOB 'official-line-db:*'
        AND p.observation_id NOT IN (SELECT value FROM json_each(?)))
      AND m.occurred_at <= ? AND (? IS NULL OR m.occurred_at > ?)
     ORDER BY m.occurred_at DESC,m.message_id DESC LIMIT 50`,
    input.sourceId, input.generation, jsonIds(present), BigInt(window.upper.createdTime),
    window.lower === null ? null : BigInt(window.lower.createdTime), window.lower === null ? null : BigInt(window.lower.createdTime));
  const changed: ExternalChangedMessage[] = [];
  if (missing.length > 0) {
    runSql(db, `UPDATE messages SET raw=json_set(COALESCE(raw,'{}'),'$.sourceDeleted',json_object('detectedAt',?))
      WHERE message_id IN (SELECT value FROM json_each(?))`,
    new Date().toISOString(), jsonIds(missing.map((row) => asText(row.message_id))));
    for (const row of missing) changed.push({ chatType: asText(row.chat_type) as ChatType, chatId: asText(row.chat_id), messageId: asText(row.message_id) });
  }
  const ids = tail.map((row) => row.canonicalMessageId).filter((id): id is string => id !== null);
  if (ids.length > 0) {
    const cleared = allRows(db, `UPDATE messages SET raw=json_remove(raw,'$.sourceDeleted')
      WHERE message_id IN (SELECT value FROM json_each(?)) AND json_type(raw,'$.sourceDeleted') IS NOT NULL
      RETURNING chat_type,chat_id,message_id`, jsonIds(ids));
    for (const row of cleared) changed.push({ chatType: asText(row.chat_type) as ChatType, chatId: asText(row.chat_id), messageId: asText(row.message_id) });
  }
  return changed;
}

type StoredProjection = { content: MessageContent | null; content_rule_version: number; reply_to_message_id: string | null };
type BridgeProjection = { kind: string; content: MessageContent | null; version: number; replyToMessageId: string | null };
interface StoredMessage extends StoredProjection {
  message_id: string;
  chat_type: string;
  chat_id: string;
  sender_id: string;
  kind: string;
  text_content: string | null;
  occurred_at: number;
  raw: Record<string, unknown> | null;
}
const STORED_MESSAGE_SQL = `SELECT message_id,chat_type,chat_id,sender_id,kind,text_content,content,content_rule_version,reply_to_message_id,occurred_at,raw
  FROM messages`;
function toStoredMessage(row: DbRow): StoredMessage {
  return { message_id: asText(row.message_id), chat_type: asText(row.chat_type), chat_id: asText(row.chat_id), sender_id: asText(row.sender_id),
    kind: asText(row.kind), text_content: asTextOrNull(row.text_content), content: parseJsonOrNull<MessageContent>(row.content),
    content_rule_version: asNumber(row.content_rule_version), reply_to_message_id: asTextOrNull(row.reply_to_message_id),
    occurred_at: asNumber(row.occurred_at), raw: parseJsonOrNull<Record<string, unknown>>(row.raw) };
}
function readStoredMessage(db: DatabaseSync, messageId: string): StoredMessage | undefined {
  const row = getRow(db, `${STORED_MESSAGE_SQL} WHERE message_id=?`, messageId);
  return row ? toStoredMessage(row) : undefined;
}

function canonicalLineMessageMatches(db: DatabaseSync, observation: ExternalObservation): boolean {
  if (!observation.canonicalMessageId) return false;
  const prior = readStoredMessage(db, observation.canonicalMessageId);
  const projection = bridgeProjection(observation, prior, chatEventNames(db, observation));
  return Boolean(prior && prior.chat_type === observation.chatType && prior.chat_id === observation.chatId
    && prior.sender_id === observation.senderId && prior.kind === projection.kind
    && (projection.content?.type === 'unsent' || prior.text_content === observation.text)
    && projectionMatches(prior, projection)
    && prior.occurred_at === new Date(observation.occurredAt).getTime()
    && stableJson(prior.raw ?? {}) === stableJson(buildExternalMessageRaw(prior.raw ?? {}, observation)));
}

/** Names for a type-18 chat event's MIDs; undefined (no query) for every other row. */
function chatEventNames(db: DatabaseSync, observation: ExternalObservation): ReadonlyMap<string, string> | undefined {
  const mids = nativeChatEventMids(observation.nativePayload);
  return mids.length === 0 ? undefined : loadChatEventNames(db, observation.chatType, observation.chatId, mids);
}

/**
 * Layer 2 at write time: converts the observation's plaintext Layer-1 row with the content bridge, inside the caller's
 * insert transaction. A `dpapi` envelope (or none) cannot be read, so the stored projection stays unchanged.
 * LineBridge：livePayload 分支（bridgeLiveMessage）隨系統登入路徑切除。
 */
function bridgeProjection(observation: ExternalObservation, prior: StoredProjection | null | undefined,
  names?: ReadonlyMap<string, string>): BridgeProjection {
  const bridged = bridgeNativeEnvelope(observation.nativePayload, undefined, names);
  if (bridged) return { kind: bridged.kind, content: bridged.content, version: bridged.version, replyToMessageId: bridged.replyToMessageId };
  return { kind: observation.kind, content: prior?.content ?? null, version: prior?.content_rule_version ?? 0,
    replyToMessageId: prior?.reply_to_message_id ?? null };
}
function projectionMatches(prior: StoredProjection, projection: BridgeProjection): boolean {
  return stableJson(prior.content ?? null) === stableJson(projection.content) && prior.content_rule_version === projection.version
    && (prior.reply_to_message_id ?? null) === projection.replyToMessageId;
}

/** LineBridge：livePayload 分支隨系統登入路徑切除；其餘照搬。 */
function buildExternalMessageRaw(existing: Record<string, unknown>, observation: ExternalObservation): Record<string, unknown> {
  const previousMessage = isPlainRecord(existing.message) ? existing.message : {};
  const previousMetadata = isPlainRecord(previousMessage.contentMetadata) ? previousMessage.contentMetadata : {};
  const retainedStickerMetadata = NativeStickerMetadataSchema.safeParse({
    ...(typeof previousMetadata.STKID === 'string' ? { STKID: previousMetadata.STKID } : {}),
    ...(typeof previousMetadata.STKPKGID === 'string' ? { STKPKGID: previousMetadata.STKPKGID } : {}),
    ...(typeof previousMetadata.STKVER === 'string' ? { STKVER: previousMetadata.STKVER } : {}),
    ...(typeof previousMetadata.STKTXT === 'string' ? { STKTXT: previousMetadata.STKTXT } : {}),
    ...(previousMetadata.STKOPT === 'A' ? { STKOPT: previousMetadata.STKOPT } : {}),
  });
  if (observation.nativePayload === undefined && observation.nativeStickerMetadata === undefined
    && existing.native === undefined && !retainedStickerMetadata.success) return existing;
  const contentMetadata: Record<string, unknown> = retainedStickerMetadata.success ? retainedStickerMetadata.data : {};
  if (observation.nativeStickerMetadata !== undefined) {
    if (typeof contentMetadata.STKID === 'string' && observation.nativeStickerMetadata.STKID !== contentMetadata.STKID) {
      delete contentMetadata.STKPKGID;
      delete contentMetadata.STKVER;
      delete contentMetadata.STKTXT;
      delete contentMetadata.STKOPT;
    }
    Object.assign(contentMetadata, observation.nativeStickerMetadata);
  }
  const message: Record<string, unknown> = {
    id: observation.canonicalMessageId,
    from: observation.senderId,
    contentType: observation.nativeContentType,
    createdTime: new Date(observation.occurredAt).getTime(),
    text: observation.text,
  };
  if (Object.keys(contentMetadata).length > 0) message.contentMetadata = contentMetadata;
  else delete message.contentMetadata;
  const native = observation.nativePayload
    ? (isPlainRecord(existing.native) && existing.native.sourceDigest === observation.nativePayload.sourceDigest
        && !(existing.native.encoding === 'dpapi' && observation.nativePayload.encoding === 'plain')
      ? existing.native : observation.nativePayload)
    : existing.native;
  // Keep the pre-recall Layer-1 snapshot once: only on the plain-not-recalled -> plain-recalled transition, never overwritten.
  const recall = existing.recall === undefined && observation.nativePayload !== undefined && existing.native !== undefined
    && !isRecalledNativeEnvelope(existing.native) && isNativePlainMessage(existing.native)
    && isRecalledNativeEnvelope(observation.nativePayload)
    ? { original: existing.native, recalledAt: new Date().toISOString() } : undefined;
  return { ...existing, message, ...(native === undefined ? {} : { native }), ...(recall === undefined ? {} : { recall }) };
}

type RevisionReason = 'edit' | 'recall' | 'content_change' | 'reproject';
type MessageRevisionRow = {
  message_id: string; text_content: string | null; content: MessageContent | null; raw: Record<string, unknown> | null;
  reason: RevisionReason; revised_ms: number | null;
};

/** Edit marker of the new observation: the native `_message` row. LineBridge：live raw 的 marker 隨 livePayload 切除。 */
function observationEditMarker(observation: ExternalObservation): MessageEditMarker {
  return messageEditMarkerFromNative(observation.nativePayload);
}

/**
 * 〔補強〕S1／S2（F2〈補強〉）：LINEJS 只在有編輯 marker、新舊文字都存在且不同時保存舊版本，其他變動直接覆蓋。
 * LineBridge 改成：已存的訊息在 text_content、content、raw 任何一欄會被改掉時，先保存舊版本（舊的 raw.native 也一起保存）。
 * 三欄都不變就不寫，同一份內容重複處理不會產生 revision。
 * reason：第一次轉成收回 → recall；有編輯 marker 且文字不同（含一邊是 null）→ edit；文字與 raw.native 都沒變、只有投影不同 → reproject；其他 → content_change。
 */
function messageRevisionRow(prior: StoredMessage | null | undefined, observation: ExternalObservation,
  projection: BridgeProjection, raw: Record<string, unknown>): MessageRevisionRow | null {
  if (!prior || !observation.canonicalMessageId) return null;
  const recalled = projection.content?.type === 'unsent';
  // 和 writeMessage 相同：收回時保留原本的 text_content。
  const nextText = recalled ? prior.text_content : observation.text;
  const priorComparable = revisionComparableRaw(prior.raw ?? {}) as Record<string, unknown>;
  const nextComparable = revisionComparableRaw(raw) as Record<string, unknown>;
  if (prior.text_content === nextText && stableJson(prior.content ?? null) === stableJson(projection.content)
    && stableJson(priorComparable) === stableJson(nextComparable)) return null;
  const marker = observationEditMarker(observation);
  const textChanged = prior.text_content !== observation.text;
  const reason: RevisionReason = recalled && prior.content?.type !== 'unsent' ? 'recall'
    : marker.edited && !recalled && textChanged ? 'edit'
      : !textChanged && stableJson(priorComparable.native ?? null) === stableJson(nextComparable.native ?? null) ? 'reproject'
        : 'content_change';
  return { message_id: observation.canonicalMessageId, text_content: prior.text_content, content: prior.content ?? null,
    raw: prior.raw ?? null, reason, revised_ms: reason === 'edit' ? marker.updatedTime : null };
}

/**
 * 〔補強〕S1／S2 的修正（2026-12-09）：官方 `_message` 列裡會隨時間變的狀態欄（已讀數、反應）不是訊息內容。
 * 只有這些欄變了不算「內容改變」，不存舊版本；否則每次有人讀了自己的訊息，就會多一個版本，檢視器誤標「已編輯」。
 * raw 本身照樣更新（新的已讀數、反應要顯示）。只處理 plain 列（format 2）；dpapi 列讀不到欄位，維持原比較。
 */
const VOLATILE_NATIVE_COLUMNS: ReadonlySet<string> = new Set(['_readCount', '_reactionStatus', '_reactions']);

export function revisionComparableRaw(raw: unknown): unknown {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.native)) return raw;
  const native = raw.native;
  const row = native.row;
  if (native.format !== 2 || !isPlainRecord(row) || !Array.isArray(row.columns) || !Array.isArray(row.cells)) return raw;
  const columns = row.columns as unknown[];
  const cells = (row.cells as unknown[]).map((cell, index) => (VOLATILE_NATIVE_COLUMNS.has(String(columns[index])) ? null : cell));
  // sourceDigest 是整列的 digest，狀態欄一變它就變，所以比較時也拿掉。
  return { ...raw, native: { ...native, sourceDigest: null, row: { ...row, cells } } };
}

/** digest = sha256(stableJson({ text_content, content, raw }))；UNIQUE (message_id, digest) 讓同一份舊版本只存一次。 */
function insertMessageRevisions(db: DatabaseSync, rows: readonly MessageRevisionRow[]): void {
  for (const row of rows) {
    runSql(db, `INSERT INTO message_revisions(revision_id,message_id,text_content,content,raw,reason,digest,revised_at)
      VALUES (?,?,?,?,?,?,?,COALESCE(?,${NOW_MS})) ON CONFLICT(message_id,digest) DO NOTHING`,
    randomUUID(), row.message_id, row.text_content, row.content === null ? null : JSON.stringify(row.content),
    row.raw === null ? null : JSON.stringify(row.raw), row.reason,
    digest(stableJson({ text_content: row.text_content, content: row.content, raw: row.raw })), row.revised_ms);
  }
}

function isNativePlainMessage(envelope: unknown): boolean {
  return isPlainRecord(envelope) && envelope.format === 2 && envelope.encoding === 'plain' && envelope.table === '_message';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function supportsInitialPageBulkWrite(observations: ExternalObservation[]): boolean {
  if (new Set(observations.map((row) => row.canonicalMessageId)).size !== observations.length) return false;
  const conversationMetadata = new Map<string, { title: string | null; nativeMetadata: string | null }>();
  for (const row of observations) {
    const key = stableJson([row.chatType, row.chatId]);
    const prior = conversationMetadata.get(key);
    const title = row.conversationTitle ?? null;
    const nativeMetadata = row.nativeMetadata === undefined ? null : stableJson(row.nativeMetadata);
    if (prior && ((title !== null && prior.title !== null && title !== prior.title)
      || (nativeMetadata !== null && prior.nativeMetadata !== null && nativeMetadata !== prior.nativeMetadata))) return false;
    conversationMetadata.set(key, { title: title ?? prior?.title ?? null,
      nativeMetadata: nativeMetadata ?? prior?.nativeMetadata ?? null });
  }
  return true;
}

function projectInitialPageBulk(db: DatabaseSync, input: ExternalObservationBatch,
  observations: ExternalObservation[]): { projected: number; newlyProjected: number; changedMessages: ExternalChangedMessage[] } {
  const ids = observations.map((row) => row.observationId);
  const priorRows = allRows(db, `${STORED_OBSERVATION_SQL}
      WHERE o.source_id=? AND o.generation=? AND o.observation_id IN (SELECT value FROM json_each(?))`,
  input.sourceId, input.generation, jsonIds(ids)).map(toStoredObservation);
  const priorById = new Map(priorRows.map((row) => [row.observation_id, row]));
  observations = observations.map((observation) => mergeStoredNativeFields(observation,
    priorById.get(observation.observationId)?.normalized_payload, priorById.get(observation.observationId)?.raw_native_payload));
  const newObservations: ExternalObservation[] = [];
  let projected = 0;
  for (const observation of observations) {
    const prior = priorById.get(observation.observationId);
    if (!prior) {
      newObservations.push(observation);
      continue;
    }
    const priorPayload = prior.normalized_payload ?? {};
    const allowedNativeRefresh = Boolean(observation.nativePayload || observation.nativeStickerMetadata
      || priorPayload.nativePayload || priorPayload.nativeStickerMetadata)
      && prior.canonical_message_id === observation.canonicalMessageId;
    if ((prior.normalized_digest !== canonicalDigest(observation) && !allowedNativeRefresh) || prior.status === 'CONFLICT') {
      throw new Error('External initial import page contains a conflict');
    }
    if (prior.status !== 'PROJECTED') throw new Error('External initial import found a staged observation');
    if (allowedNativeRefresh && (prior.normalized_digest !== canonicalDigest(observation)
      || nativeFieldsDiffer(priorPayload, observation))) {
      runSql(db, `UPDATE external_source_observations SET batch_id=?,normalized_digest=?,normalized_payload=?
        WHERE source_id=? AND generation=? AND observation_id=?`,
      input.batchId, canonicalDigest(observation), stableJson(observation), input.sourceId, input.generation, observation.observationId);
    }
    projected++;
  }
  if (newObservations.length === 0) {
    const updatedNames = upsertCommunityMemberNames(db, observations);
    const changedMessages = upsertExternalMessagePage(db, input.sourceId, observations);
    changedMessages.push(...observations
      .filter((row) => {
        const key = communityMemberKey(row);
        return row.canonicalMessageId && key !== null && updatedNames.has(key);
      })
      .map((row) => ({ chatType: row.chatType, chatId: row.chatId, messageId: row.canonicalMessageId! })));
    addUniqueChangedMessages(changedMessages, updateExternalMentionRanges(db, observations));
    return { projected, newlyProjected: 0, changedMessages };
  }

  let stagedCount = 0;
  for (const observation of newObservations) {
    if (insertStagedObservation(db, input.sourceId, input.generation, input.batchId, observation,
      canonicalDigest(observation), stableJson(observation))) stagedCount++;
  }
  if (stagedCount !== newObservations.length) throw new Error('External initial import observation changed during page write');

  const conversations = new Map<string, { chat_type: string; chat_id: string; title: string | null; native_metadata: NativeConversationMetadata | null }>();
  for (const observation of newObservations) {
    const key = stableJson([observation.chatType, observation.chatId]);
    const row = conversations.get(key) ?? { chat_type: observation.chatType, chat_id: observation.chatId, title: null, native_metadata: null };
    if (observation.conversationTitle != null) row.title = observation.conversationTitle;
    if (observation.nativeMetadata !== undefined) row.native_metadata = observation.nativeMetadata;
    conversations.set(key, row);
  }
  const changedConversationKeys = new Set<string>();
  for (const row of conversations.values()) {
    const inserted = getRow(db, `INSERT INTO conversations(chat_type,chat_id,title,native_metadata) VALUES (?,?,?,?)
      ON CONFLICT(chat_type,chat_id) DO NOTHING RETURNING chat_type`,
    row.chat_type, row.chat_id, row.title ?? '', row.native_metadata === null ? DEFAULT_NATIVE_METADATA : JSON.stringify(row.native_metadata));
    if (inserted) { changedConversationKeys.add(stableJson([row.chat_type, row.chat_id])); continue; }
    if (row.title === null && row.native_metadata === null) continue;
    const existing = getRow(db, 'SELECT title,native_metadata FROM conversations WHERE chat_type=? AND chat_id=?', row.chat_type, row.chat_id);
    if (!existing) continue;
    if ((row.title !== null && existing.title !== row.title)
      || (row.native_metadata !== null && !sameJson(existing.native_metadata, row.native_metadata))) {
      runSql(db, `UPDATE conversations SET title=COALESCE(?,title),native_metadata=COALESCE(?,native_metadata),updated_at=${NOW_MS}
        WHERE chat_type=? AND chat_id=?`,
      row.title, row.native_metadata === null ? null : JSON.stringify(row.native_metadata), row.chat_type, row.chat_id);
      changedConversationKeys.add(stableJson([row.chat_type, row.chat_id]));
    }
  }

  const updatedNames = upsertCommunityMemberNames(db, observations);

  const messageChanged = upsertExternalMessagePage(db, input.sourceId, observations);
  const changedMentionMessages = updateExternalMentionRanges(db, observations);
  for (const row of newObservations) insertProvenanceIfMissing(db, input.sourceId, input.generation, row);
  let projectedRows = 0;
  for (const row of newObservations) {
    projectedRows += runSql(db, `UPDATE external_source_observations SET status='PROJECTED'
      WHERE source_id=? AND generation=? AND observation_id=? AND status='STAGED'`, input.sourceId, input.generation, row.observationId);
  }
  if (projectedRows !== newObservations.length) throw new Error('External initial import observation projection changed during page write');
  const changedMessageKeys = new Set(messageChanged.map((row) => stableJson([row.chatType, row.chatId, row.messageId])));
  const changed: ExternalChangedMessage[] = observations.flatMap((observation) => {
    const key = stableJson([observation.chatType, observation.chatId, observation.canonicalMessageId]);
    if (!observation.canonicalMessageId || (!changedMessageKeys.has(key)
      && !changedConversationKeys.has(stableJson([observation.chatType, observation.chatId])))) return [];
    return [{ chatType: observation.chatType, chatId: observation.chatId, messageId: observation.canonicalMessageId }];
  });
  addNameChangedMessages(changed, observations, updatedNames);
  addUniqueChangedMessages(changed, changedMentionMessages);
  return { projected: projected + newObservations.length, newlyProjected: newObservations.length, changedMessages: changed };
}

interface MessageWrite {
  message_id: string;
  observation_id: string;
  chat_type: ChatType;
  chat_id: string;
  sender_id: string;
  kind: string;
  text_content: string | null;
  content: MessageContent | null;
  content_rule_version: number;
  reply_to_message_id: string | null;
  occurred_at: string;
  raw: Record<string, unknown>;
}

/** LINEJS `INSERT ... ON CONFLICT (account_id,message_id) DO UPDATE`；收回時保留原本的 text_content。 */
function writeMessage(db: DatabaseSync, sourceId: string, row: MessageWrite): void {
  runSql(db, `INSERT INTO messages(message_id,event_id,chat_type,chat_id,sender_id,kind,text_content,content,content_rule_version,
      reply_to_message_id,mention_ids,mention_ranges,ingestion_source,occurred_at,raw)
    VALUES (?,?,?,?,?,?,?,?,?,?,'[]','[]','history',?,?)
    ON CONFLICT (message_id) DO UPDATE SET chat_type=excluded.chat_type,chat_id=excluded.chat_id,
      sender_id=excluded.sender_id,kind=excluded.kind,
      text_content=CASE WHEN json_extract(excluded.content,'$.type')='unsent' THEN messages.text_content ELSE excluded.text_content END,
      content=excluded.content,content_rule_version=excluded.content_rule_version,reply_to_message_id=excluded.reply_to_message_id,
      occurred_at=excluded.occurred_at,raw=excluded.raw`,
  row.message_id, `external:${sourceId}:${row.observation_id}`, row.chat_type, row.chat_id, row.sender_id, row.kind, row.text_content,
  row.content === null ? null : JSON.stringify(row.content), row.content_rule_version, row.reply_to_message_id,
  new Date(row.occurred_at).getTime(), JSON.stringify(row.raw));
}

function upsertExternalMessagePage(db: DatabaseSync, sourceId: string,
  observations: ExternalObservation[]): ExternalChangedMessage[] {
  const eligible = observations.filter((row) => row.canonicalMessageId !== null);
  if (eligible.length === 0) return [];
  const ids = eligible.map((row) => row.canonicalMessageId!);
  const existing = allRows(db, `${STORED_MESSAGE_SQL} WHERE message_id IN (SELECT value FROM json_each(?))`, jsonIds(ids)).map(toStoredMessage);
  const priorById = new Map(existing.map((row) => [row.message_id, row]));
  const eventNames = new Map<string, ReadonlyMap<string, string> | undefined>();
  for (const observation of eligible) eventNames.set(observation.canonicalMessageId!, chatEventNames(db, observation));
  const revisions: MessageRevisionRow[] = [];
  const writes = eligible.flatMap((observation): MessageWrite[] => {
    const prior = priorById.get(observation.canonicalMessageId!);
    const raw = buildExternalMessageRaw(prior?.raw ?? {}, observation);
    const projection = bridgeProjection(observation, prior, eventNames.get(observation.canonicalMessageId!));
    const changed = !prior || prior.chat_type !== observation.chatType || prior.chat_id !== observation.chatId
      || prior.sender_id !== observation.senderId || prior.kind !== projection.kind || prior.text_content !== observation.text
      || !projectionMatches(prior, projection)
      || prior.occurred_at !== new Date(observation.occurredAt).getTime()
      || stableJson(prior.raw ?? {}) !== stableJson(raw);
    const revision = changed ? messageRevisionRow(prior, observation, projection, raw) : null;
    if (revision) revisions.push(revision);
    return changed ? [{ message_id: observation.canonicalMessageId!, observation_id: observation.observationId,
      chat_type: observation.chatType, chat_id: observation.chatId, sender_id: observation.senderId,
      kind: projection.kind, text_content: observation.text, content: projection.content,
      content_rule_version: projection.version, reply_to_message_id: projection.replyToMessageId,
      occurred_at: observation.occurredAt, raw }] : [];
  });
  insertMessageRevisions(db, revisions);
  for (const row of writes) writeMessage(db, sourceId, row);
  upsertExternalAttachments(db, eligible);
  return writes.map((row) => ({ chatType: row.chat_type, chatId: row.chat_id, messageId: row.message_id }));
}

/**
 * LINEJS 的 externalSource 參數在 LineBridge 恆為 true（只有 EXTERNAL_MONITOR 來源），error 照 LINEJS 寫入
 * 'EXTERNAL_SOURCE_DOWNLOAD_UNAVAILABLE'。attachment_id 由應用層 randomUUID() 產生（001 無 DEFAULT）。
 */
function upsertExternalAttachments(db: DatabaseSync, observations: ExternalObservation[]): void {
  const rows = observations.flatMap((row) => row.canonicalMessageId && row.attachments
    ? row.attachments.map((attachment) => ({ message_id: row.canonicalMessageId!, chat_type: row.chatType,
      chat_id: row.chatId, external_attachment_id: attachment.id, kind: attachment.kind,
      name: attachment.name, mime_type: attachment.mimeType, size_bytes: attachment.sizeBytes })) : []);
  for (const row of rows) {
    runSql(db, `INSERT INTO attachments(attachment_id,external_attachment_id,chat_type,chat_id,message_id,kind,name,mime_type,size_bytes,error)
      VALUES (?,?,?,?,?,?,?,?,?,'EXTERNAL_SOURCE_DOWNLOAD_UNAVAILABLE')
      ON CONFLICT(chat_type,chat_id,message_id,external_attachment_id) DO UPDATE SET
        kind=excluded.kind,name=COALESCE(excluded.name,attachments.name),mime_type=COALESCE(excluded.mime_type,attachments.mime_type),
        size_bytes=CASE WHEN attachments.status='ready' THEN attachments.size_bytes ELSE COALESCE(excluded.size_bytes,attachments.size_bytes) END,
        updated_at=${NOW_MS}
      WHERE attachments.kind IS NOT excluded.kind OR (excluded.name IS NOT NULL AND attachments.name IS NOT excluded.name)
        OR (excluded.mime_type IS NOT NULL AND attachments.mime_type IS NOT excluded.mime_type)
        OR (attachments.status<>'ready' AND excluded.size_bytes IS NOT NULL AND attachments.size_bytes IS NOT excluded.size_bytes)`,
    randomUUID(), row.external_attachment_id, row.chat_type, row.chat_id, row.message_id, row.kind, row.name, row.mime_type, row.size_bytes);
  }
}

function communityMemberKey(observation: ExternalObservation): string | null {
  if ((observation.chatType !== 'community' && observation.chatType !== 'thread') || !observation.senderId
    || ((!observation.senderName || observation.senderName.length > 256 || observation.senderName.trim().length === 0
      || observation.senderName.includes('\0')) && !normalizeNativePicturePath(observation.senderPicturePath))) return null;
  return stableJson([observation.chatType, observation.chatId, observation.senderId]);
}

export function upsertCommunityMemberNames(db: DatabaseSync, observations: ExternalObservation[]): Set<string> {
  const names = new Map<string, { chat_type: string; chat_id: string; member_id: string; display_name: string | null; picture_path: string | null }>();
  for (const observation of observations) {
    const key = communityMemberKey(observation);
    if (!key) continue;
    names.set(key, { chat_type: observation.chatType, chat_id: observation.chatId,
      member_id: observation.senderId, display_name: observation.senderName ?? null,
      picture_path: normalizeNativePicturePath(observation.senderPicturePath) });
  }
  const updated = new Set<string>();
  for (const row of names.values()) {
    const written = getRow(db, `INSERT INTO conversation_members(chat_type,chat_id,member_id,display_name,picture_path)
      VALUES (?,?,?,?,?)
      ON CONFLICT(chat_type,chat_id,member_id) DO UPDATE SET
        display_name=COALESCE(excluded.display_name,conversation_members.display_name),
        picture_path=COALESCE(excluded.picture_path,conversation_members.picture_path),updated_at=${NOW_MS}
        WHERE conversation_members.display_name IS NOT COALESCE(excluded.display_name,conversation_members.display_name)
          OR conversation_members.picture_path IS NOT COALESCE(excluded.picture_path,conversation_members.picture_path)
      RETURNING chat_type,chat_id,member_id`, row.chat_type, row.chat_id, row.member_id, row.display_name, row.picture_path);
    if (written) updated.add(stableJson([written.chat_type, written.chat_id, written.member_id]));
  }
  return updated;
}

function addNameChangedMessages(target: ExternalChangedMessage[], observations: ExternalObservation[],
  updatedNames: Set<string>): void {
  const changed = new Set(target.map((row) => stableJson([row.chatType, row.chatId, row.messageId])));
  for (const observation of observations) {
    const memberKey = communityMemberKey(observation);
    if (!observation.canonicalMessageId || memberKey === null || !updatedNames.has(memberKey)) continue;
    const key = stableJson([observation.chatType, observation.chatId, observation.canonicalMessageId]);
    if (changed.has(key)) continue;
    target.push({ chatType: observation.chatType, chatId: observation.chatId, messageId: observation.canonicalMessageId });
    changed.add(key);
  }
}

function updateExternalMentionRanges(db: DatabaseSync, observations: ExternalObservation[]): ExternalChangedMessage[] {
  const updates = new Map<string, { chat_type: ChatType; chat_id: string; message_id: string;
    mention_ranges: MentionRange[]; mention_ids: string[] }>();
  for (const observation of observations) {
    if (!observation.canonicalMessageId || (!Array.isArray(observation.mentionRanges) && observation.mentionIds === undefined)) continue;
    const mentionRanges = Array.isArray(observation.mentionRanges) ? observation.mentionRanges as MentionRange[] : [];
    const key = stableJson([observation.chatType, observation.chatId, observation.canonicalMessageId]);
    updates.set(key, { chat_type: observation.chatType, chat_id: observation.chatId, message_id: observation.canonicalMessageId,
      mention_ranges: mentionRanges, mention_ids: observation.mentionIds ?? [...new Set(mentionRanges.map((range) => range.userId))] });
  }
  const changed: ExternalChangedMessage[] = [];
  for (const row of updates.values()) {
    const current = getRow(db, 'SELECT mention_ranges,mention_ids FROM messages WHERE chat_type=? AND chat_id=? AND message_id=?',
      row.chat_type, row.chat_id, row.message_id);
    if (!current || (sameJson(current.mention_ranges, row.mention_ranges) && sameJson(current.mention_ids, row.mention_ids))) continue;
    runSql(db, 'UPDATE messages SET mention_ranges=?,mention_ids=? WHERE chat_type=? AND chat_id=? AND message_id=?',
      JSON.stringify(row.mention_ranges), JSON.stringify(row.mention_ids), row.chat_type, row.chat_id, row.message_id);
    changed.push({ chatType: row.chat_type, chatId: row.chat_id, messageId: row.message_id });
  }
  return changed;
}

function addUniqueChangedMessages(target: ExternalChangedMessage[], additions: ExternalChangedMessage[]): void {
  const changed = new Set(target.map((row) => stableJson([row.chatType, row.chatId, row.messageId])));
  for (const row of additions) {
    const key = stableJson([row.chatType, row.chatId, row.messageId]);
    if (changed.has(key)) continue;
    target.push(row);
    changed.add(key);
  }
}

/** LINEJS 的 conversation upsert（title／native_metadata 只在提供且不同時更新）；jsonb 比較改在應用層做。 */
function upsertObservationConversation(db: DatabaseSync, observation: ExternalObservation): boolean {
  const title = observation.conversationTitle ?? null;
  const nativeMetadata = observation.nativeMetadata ?? null;
  const existing = getRow(db, 'SELECT title,native_metadata FROM conversations WHERE chat_type=? AND chat_id=?',
    observation.chatType, observation.chatId);
  if (!existing) {
    runSql(db, 'INSERT INTO conversations(chat_type,chat_id,title,native_metadata) VALUES (?,?,?,?)',
      observation.chatType, observation.chatId, title ?? '', nativeMetadata === null ? DEFAULT_NATIVE_METADATA : JSON.stringify(nativeMetadata));
    return true;
  }
  const titleChanged = title !== null && existing.title !== title;
  const metadataChanged = nativeMetadata !== null && !sameJson(existing.native_metadata, nativeMetadata);
  if (!titleChanged && !metadataChanged) return false;
  runSql(db, `UPDATE conversations SET title=COALESCE(?,title),native_metadata=COALESCE(?,native_metadata),updated_at=${NOW_MS}
    WHERE chat_type=? AND chat_id=?`,
  title, nativeMetadata === null ? null : JSON.stringify(nativeMetadata), observation.chatType, observation.chatId);
  return true;
}

function upsertCanonicalLineMessage(db: DatabaseSync, sourceId: string, observation: ExternalObservation): boolean {
  if (!observation.canonicalMessageId) throw new Error('External observation has no canonical message ID');
  const conversationChanged = upsertObservationConversation(db, observation);
  if (canonicalLineMessageMatches(db, observation)) {
    upsertExternalAttachments(db, [observation]);
    const mentionChanged = updateExternalMentionRanges(db, [observation]);
    return conversationChanged || mentionChanged.length > 0;
  }
  const existing = readStoredMessage(db, observation.canonicalMessageId);
  const raw = buildExternalMessageRaw(existing?.raw ?? {}, observation);
  const projection = bridgeProjection(observation, existing, chatEventNames(db, observation));
  const revision = messageRevisionRow(existing, observation, projection, raw);
  if (revision) insertMessageRevisions(db, [revision]);
  writeMessage(db, sourceId, { message_id: observation.canonicalMessageId, observation_id: observation.observationId,
    chat_type: observation.chatType, chat_id: observation.chatId, sender_id: observation.senderId, kind: projection.kind,
    text_content: observation.text, content: projection.content, content_rule_version: projection.version,
    reply_to_message_id: projection.replyToMessageId, occurred_at: observation.occurredAt, raw });
  upsertExternalAttachments(db, [observation]);
  updateExternalMentionRanges(db, [observation]);
  return true;
}
