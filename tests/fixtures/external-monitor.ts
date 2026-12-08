// 假資料產生器。plainEnvelope／dpapiEnvelope 來源：D:\LINEJS\packages\database\src\content-bridge\test-support.ts
// 所有 id、名稱、文字都是明顯的假值，不含任何真實聊天內容。
import { createHash } from 'node:crypto';
import type { NativeSourceEnvelope } from '../../src/shared/contracts/native-source.ts';
import type { ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import type { ImportRow } from '../../src/main/bridge/protocol.ts';

type PlainField = string | number | Buffer | null;

/** Builds the `format 2` plain envelope the native reader writes (cells tagged like NativeSourceCell.SourceJsonValue). */
export function plainEnvelope(fields: Record<string, PlainField>, table: '_message' = '_message'): Extract<NativeSourceEnvelope, { format: 2 }> {
  const columns = Object.keys(fields);
  const cells = columns.map((column) => {
    const value = fields[column] ?? null;
    if (value === null) return null;
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return { sqliteType: 'integer' as const, value: String(value) };
    return { sqliteType: 'blob' as const, encoding: 'base64' as const, data: value.toString('base64') };
  });
  return { format: 2, table, sourceDigest: createHash('sha256').update(JSON.stringify([columns, cells])).digest('hex'),
    encoding: 'plain', row: { columns, cells } };
}

/** A legacy DPAPI envelope (opaque to the bridge). */
export function dpapiEnvelope(sourceDigest: string): Extract<NativeSourceEnvelope, { format: 1 }> {
  return { format: 1, table: '_message', sourceDigest, encoding: 'dpapi', data: 'AAAA' };
}

export const FAKE_SOURCE_ID = 'fake-source-0001';
export const FAKE_GROUP_CHAT = 'cfake00000000000000000000000000001';
export const FAKE_DIRECT_CHAT = 'ufake00000000000000000000000000002';
export const FAKE_COMMUNITY_CHAT = 'mfake00000000000000000000000000003';
export const FAKE_SENDER = 'ufake0000000000000000000000000000a';
export const FAKE_OTHER_SENDER = 'ufake0000000000000000000000000000b';
/** 2026-01-01T00:00:00.000Z */
export const FAKE_BASE_TIME = 1_767_225_600_000;

/** Fake native message id: a LINE int64 decimal so it carries native identity. */
export function fakeMessageId(n: number): string {
  return String(9_000_000_000_000_000 + n);
}

export interface NativeTextOptions {
  n: number;
  text: string | null;
  chatType?: ExternalObservation['chatType'];
  chatId?: string;
  senderId?: string;
  occurredAt?: number;
  contentType?: number;
  metadata?: Record<string, unknown> | null;
  kind?: string;
  extra?: Partial<ExternalObservation>;
}

/** An observation carrying a plain native `_message` envelope, shaped like the bridge's ImportRow conversion. */
export function nativeObservation(options: NativeTextOptions): ExternalObservation {
  const id = fakeMessageId(options.n);
  const chatId = options.chatId ?? FAKE_GROUP_CHAT;
  const senderId = options.senderId ?? FAKE_SENDER;
  const occurredAt = options.occurredAt ?? FAKE_BASE_TIME + options.n * 1000;
  const contentType = options.contentType ?? 0;
  return {
    observationId: `official-line-db:${id}`,
    canonicalMessageId: id,
    nativeMessageId: id,
    chatType: options.chatType ?? 'group',
    chatId,
    senderId,
    kind: options.kind ?? 'text',
    text: options.text,
    nativeContentType: contentType,
    occurredAt: new Date(occurredAt).toISOString(),
    nativePayload: plainEnvelope({
      _id: id, _chatId: chatId, _from: senderId, _text: options.text, _contentType: contentType, _createdTime: occurredAt,
      _contentMetadata: options.metadata === undefined || options.metadata === null ? null : JSON.stringify(options.metadata),
    }),
    ...options.extra,
  };
}

/** A fake native reader row (ImportRow), shaped like the bridge's page rows; same ids and envelope as nativeObservation. */
export function fakeImportRow(n: number, text: string | null, extra: Partial<ImportRow> = {}): ImportRow {
  const id = fakeMessageId(n);
  const createdTime = FAKE_BASE_TIME + n * 1000;
  return {
    observationId: `official-line-db:${id}`,
    canonicalMessageId: null,
    nativeConversationKind: 'group',
    nativeConversationId: FAKE_GROUP_CHAT,
    nativeMessageId: id,
    chatType: 'group',
    chatId: FAKE_GROUP_CHAT,
    senderId: FAKE_SENDER,
    kind: 'text',
    createdTime: String(createdTime),
    text,
    readonlyForSending: false,
    nativeContentType: 0,
    nativePayload: { ...plainEnvelope({ _id: id, _chatId: FAKE_GROUP_CHAT, _from: FAKE_SENDER, _text: text, _contentType: 0,
      _createdTime: createdTime, _contentMetadata: null }), table: '_message' },
    ...extra,
  };
}

/** An archive-only observation without a native envelope or LINE int64 id (no native identity). */
export function legacyObservation(n: number, text: string): ExternalObservation {
  return {
    observationId: `official-line-db:legacy-fake-${n}`,
    canonicalMessageId: `legacy-fake-${n}`,
    chatType: 'group',
    chatId: FAKE_GROUP_CHAT,
    senderId: FAKE_SENDER,
    kind: 'text',
    text,
    occurredAt: new Date(FAKE_BASE_TIME + n * 1000).toISOString(),
  };
}

/** Fake `_reactionStatus` cells with the same shape as the official client writes. */
export const FAKE_REACTION_NICE = JSON.stringify({ reactionList: [{ PaidType: {}, PredefinedType: 2, createdAt: FAKE_BASE_TIME,
  reactor: 'ufake-reactor-a', type: 1, updatedAt: FAKE_BASE_TIME, cancel: false }], totalCount: 0, countByType: {} });
export const FAKE_REACTION_FUN = JSON.stringify({ reactionList: [{ reactor: 'ufake-reactor-b', type: 1, createdAt: FAKE_BASE_TIME,
  updatedAt: FAKE_BASE_TIME, PredefinedType: 4, PaidType: {} }], totalCount: 0, countByType: {} });
export const FAKE_PAID_PRODUCT = '0123456789abcdef01234567';
export const FAKE_REACTION_PAID = JSON.stringify({ reactionList: [{ reactor: 'ufake-reactor-c', type: 2, createdAt: FAKE_BASE_TIME,
  updatedAt: FAKE_BASE_TIME, PredefinedType: 0, PaidType: { emojiId: '004', productId: FAKE_PAID_PRODUCT, resourceType: 1, version: 2 } }],
totalCount: 0, countByType: {} });
