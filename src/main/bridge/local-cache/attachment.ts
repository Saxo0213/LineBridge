// LineBridge：LINEJS @line-agent/database 的 Attachment 型別有 accountId；LineBridge 的 attachments 表沒有 account_id，
// 由 attachment-collector.ts 補上（一台機器一個帳號，值是官方 LINE 帳號的 MID）。
// 存放路徑規則（attachment-store.ts 的 accounts/<id>/…）與縮圖金鑰的帳號比對都使用這個值。
import type { AttachmentRecord } from '../../db/index.js';

export type CollectorAttachment = AttachmentRecord & { accountId: string };
