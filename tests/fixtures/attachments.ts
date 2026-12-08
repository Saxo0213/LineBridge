// T2.4 附件測試的假資料。所有 id、檔名、位元組都是明顯的假值，不含任何真實聊天內容或快取檔。
import type { ExternalObservation } from '../../src/main/db/repositories/external-monitor.ts';
import { FAKE_GROUP_CHAT, FAKE_SENDER, fakeMessageId, plainEnvelope } from './external-monitor.ts';

/** 假的 PNG 位元組：8 bytes PNG 檔頭加上固定的假內容。 */
export const FAKE_PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-body-0001', 'utf8')]);
export const FAKE_ACCOUNT_MID = 'ufake0000000000000000000000000000c';

export interface FakeImageOptions {
  n: number;
  /** `_contentInfo` 的內容；null 表示沒有這一欄。 */
  contentInfo: Record<string, unknown> | null;
  occurredAt: number;
  sizeBytes?: number | null;
  name?: string | null;
  chatType?: ExternalObservation['chatType'];
  chatId?: string;
}

/** 一則外部監控的圖片訊息，帶一個附件描述與 plain native envelope。 */
export function fakeImageObservation(options: FakeImageOptions): ExternalObservation {
  const id = fakeMessageId(options.n);
  const chatId = options.chatId ?? FAKE_GROUP_CHAT;
  return {
    observationId: `official-line-db:${id}`,
    canonicalMessageId: id,
    nativeMessageId: id,
    chatType: options.chatType ?? 'group',
    chatId,
    senderId: FAKE_SENDER,
    kind: 'image',
    text: null,
    nativeContentType: 1,
    occurredAt: new Date(options.occurredAt).toISOString(),
    nativePayload: plainEnvelope({
      _id: id, _chatId: chatId, _from: FAKE_SENDER, _text: null, _contentType: 1, _createdTime: options.occurredAt,
      _contentMetadata: null, _contentInfo: options.contentInfo === null ? null : JSON.stringify(options.contentInfo),
    }),
    attachments: [{ id: `fake-attachment-${options.n}`, kind: 'image', name: options.name ?? null, mimeType: 'image/png',
      sizeBytes: options.sizeBytes === undefined ? FAKE_PNG_BYTES.length : options.sizeBytes, expiresAt: null }],
  };
}
