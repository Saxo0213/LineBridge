// message-inspect 測試的假資料：記憶體 DB 的假聊天室、訊息、修訂、附件與預期的檢視結果。不含任何真實使用者資料。

export const FAKE_INSPECT_CHAT = { chatType: 'group', chatId: 'cfake-group' } as const;

/** 寫入 messages 的假訊息（時間欄位是 ms 整數）。 */
export const FAKE_INSPECT_MESSAGE = {
  messageId: 'mfake-1', eventId: 'efake-1', senderId: 'ufake-1', kind: 'text', textContent: '原文', ingestionSource: 'live',
  occurredAt: 1000, raw: '{}', recalledAt: 5000, createdAt: 2000,
} as const;

export const FAKE_INSPECT_REVISION = {
  revisionId: 'rfake-1', textContent: '編輯前', reason: 'edit', digest: 'dfake-1', revisedAt: 3000,
} as const;

export const FAKE_INSPECT_ATTACHMENT = {
  attachmentId: 'afake-1', externalAttachmentId: 'xfake-1', kind: 'image', status: 'queued', createdAt: 4000, updatedAt: 4500,
} as const;

export const FAKE_INSPECT_SOURCE = { sourceStatus: 'not_cached', checkedAt: 6000, createdAt: 6000, updatedAt: 6000 } as const;

export const UNKNOWN_INSPECT_MESSAGE_ID = 'mfake-none';

/** inspectMessage(FAKE_INSPECT_MESSAGE.messageId) 的完整預期結果。 */
export const EXPECTED_INSPECTION = {
  message: {
    message_id: 'mfake-1', chat_type: 'group', chat_id: 'cfake-group', sender_id: 'ufake-1', kind: 'text', text_content: '原文',
    content: null, occurred_at: new Date(1000).toISOString(), recalled_at: new Date(5000).toISOString(),
    created_at: new Date(2000).toISOString(),
  },
  revisions: [{
    revision_id: 'rfake-1', reason: 'edit', text_content: '編輯前', content: null, digest: 'dfake-1',
    revised_at: new Date(3000).toISOString(),
  }],
  attachments: [{
    attachment_id: 'afake-1', kind: 'image', name: null, mime_type: null, size_bytes: null, status: 'queued', relative_path: null,
    sha256: null, error: null, created_at: new Date(4000).toISOString(), updated_at: new Date(4500).toISOString(),
  }],
  attachmentSources: [{
    attachment_id: 'afake-1', source_kind: null, source_status: 'not_cached', thumbnail_relative_path: null,
    checked_at: new Date(6000).toISOString(),
  }],
};

export const EXPECTED_EMPTY_INSPECTION = { message: null, revisions: [], attachments: [], attachmentSources: [] };
