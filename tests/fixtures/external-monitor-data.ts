// external-monitor 測試的假資料：observation、batch id、cursor、種子值、預期結果與錯誤訊息。不含任何真實使用者資料。
import type { ExternalObservation, ExternalPresenceWindow, ExternalTailWindow } from '../../src/main/db/repositories/external-monitor.ts';
import {
  FAKE_BASE_TIME, FAKE_COMMUNITY_CHAT, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, FAKE_SOURCE_ID,
  dpapiEnvelope, fakeMessageId, legacyObservation, nativeObservation,
} from './external-monitor.ts';

/** 假的 batch cursor：第 n 則假訊息的建立時間與 id。 */
export function fakeCursor(n: number): { createdTime: string; id: string } {
  return { createdTime: String(FAKE_BASE_TIME + n * 1000), id: fakeMessageId(n) };
}

export const EM_GENERATION = 1;
export const EM_MESSAGE_1 = fakeMessageId(1);
export const EM_MESSAGE_2 = fakeMessageId(2);
export const EM_CURSOR_1 = fakeCursor(1);
export const EM_CURSOR_2 = fakeCursor(2);
export const EM_CURSOR_9 = fakeCursor(9);
export const EM_TAIL = { marker: { round: 1 } };
/** 第一個批次：沒有先前的 checkpoint。 */
export const EM_NO_CHECKPOINT = null;
/** 沒有 forward 或 tail observation 的批次。 */
export const EM_NO_OBSERVATIONS: ExternalObservation[] = [];

export const EM_ERRORS = {
  replayDigest: 'External batch replay digest mismatch',
  checkpointMismatch: 'External predecessor checkpoint mismatch',
  tailNeedsCheckpoint: 'External tail repair requires an existing checkpoint',
  invalidUnread: 'Invalid external unread counts',
} as const;

const GROUP_CHANGE_1 = { chatType: 'group', chatId: FAKE_GROUP_CHAT, messageId: EM_MESSAGE_1 };
const TEXT_ONE = 'fake text one';
const TEXT_TWO = 'fake text two';
const TEXT_ORIGINAL = 'fake original';
const TEXT_EDITED = 'fake edited';
const TEXT_CHANGED = 'fake changed';
const TEXT_TAMPERED = 'fake tampered';

// ── stageAndProjectBatch：新增與 replay ──

export const insertCase = {
  batchId: 'batch-1',
  observation: nativeObservation({ n: 1, text: TEXT_ONE }),
  cursor: EM_CURSOR_1,
  messageId: EM_MESSAGE_1,
  result: { staged: 1, projected: 1, conflicts: 0, replayed: false, changedMessages: [GROUP_CHANGE_1] },
  row: { chat_type: 'group', chat_id: FAKE_GROUP_CHAT, kind: 'text', text_content: TEXT_ONE, content: null, content_rule_version: 2n,
    ingestion_source: 'history', occurred_at: BigInt(FAKE_BASE_TIME + 1000),
    event_id: `external:${FAKE_SOURCE_ID}:official-line-db:${EM_MESSAGE_1}`, recalled_at: null },
  rawMessage: { id: EM_MESSAGE_1, text: TEXT_ONE, contentType: 0, createdTime: FAKE_BASE_TIME + 1000 },
  observationRows: [{ status: 'PROJECTED', canonical_message_id: EM_MESSAGE_1 }],
  provenanceRows: [{ message_id: EM_MESSAGE_1, origin: 'EXTERNAL_MONITOR', redacted: 1n }],
  conversationRows: [{ chat_type: 'group', chat_id: FAKE_GROUP_CHAT, title: '',
    native_metadata: '{"midType":null,"parentChatId":null,"communityId":null}' }],
  checkpointRow: { generation: 1n, cursor: JSON.stringify(EM_CURSOR_1), committed_count: 0n },
};

const replayObservations = [nativeObservation({ n: 1, text: TEXT_ONE }), nativeObservation({ n: 2, text: TEXT_TWO })];
export const replayCase = {
  batchId: 'batch-1',
  observations: replayObservations,
  mismatchedObservations: replayObservations.slice(0, 1),
  cursor: EM_CURSOR_2,
  replayedOverride: { replayed: true },
  /** messages、external_source_observations、external_source_batches、message_source_provenance 的列數。 */
  counts: [2, 2, 1, 2],
};

export const unchangedResendCase = {
  batchIds: ['batch-1', 'batch-2'] as const,
  observation: nativeObservation({ n: 1, text: TEXT_ONE }),
  cursor: EM_CURSOR_1,
  result: { staged: 1, projected: 1, conflicts: 0, replayed: false, changedMessages: [] },
  messageCount: 1,
};

export const checkpointMismatchCase = {
  seed: { batchId: 'batch-1', observation: nativeObservation({ n: 1, text: TEXT_ONE }), cursor: EM_CURSOR_1 },
  wrongExpected: { batchId: 'batch-2', observation: nativeObservation({ n: 2, text: TEXT_TWO }), expected: EM_CURSOR_9, cursor: EM_CURSOR_2 },
  otherGeneration: { generation: 2, batchId: 'batch-3', expected: EM_CURSOR_1, cursor: EM_CURSOR_2, observations: [] as ExternalObservation[] },
  /** messages、external_source_batches 的列數。 */
  counts: [1, 1],
  fenceGeneration1: { expectedCheckpoint: EM_CURSOR_1 },
  fenceGeneration2: { expectedCheckpoint: null },
};

const localSending = nativeObservation({ n: 1, text: 'fake sending' });
export const localRowCase = {
  batchId: 'poll-1',
  observation: { ...localSending, canonicalMessageId: 'local-fake-1', nativeMessageId: 'local-fake-1',
    observationId: 'official-line-db:local-fake-1' } satisfies ExternalObservation,
  cursor: EM_CURSOR_1,
  result: { staged: 1, projected: 0 },
  messageCount: 0,
};

// ── stageAndProjectBatch：編輯、內容變動、收回 ──

export const editSeed = { batchId: 'batch-1', observation: nativeObservation({ n: 1, text: TEXT_ORIGINAL }), cursor: EM_CURSOR_1 };

const editedAt = FAKE_BASE_TIME + 5000;
export const editCase = {
  edited: { batchId: 'batch-2', observation: nativeObservation({ n: 1, text: TEXT_EDITED, metadata: { UPDATED_TIME: String(editedAt) } }) },
  result: { projected: 1, conflicts: 0, changedMessages: [{ messageId: EM_MESSAGE_1 }] },
  row: { text_content: TEXT_EDITED },
  revisionCount: 1,
  revision: { message_id: EM_MESSAGE_1, text_content: TEXT_ORIGINAL, reason: 'edit', revised_at: BigInt(editedAt) },
  digestPattern: /^[0-9a-f]{64}$/,
  again: { batchId: 'batch-3',
    observation: nativeObservation({ n: 1, text: 'fake edited twice', metadata: { UPDATED_TIME: String(editedAt + 1000) } }) },
  revisionTexts: [{ text_content: TEXT_ORIGINAL }, { text_content: TEXT_EDITED }],
};

export const contentChangeCase = {
  batchId: 'batch-2',
  observation: nativeObservation({ n: 1, text: TEXT_CHANGED }),
  result: { projected: 1, conflicts: 0, changedMessages: [{ messageId: EM_MESSAGE_1 }] },
  row: { text_content: TEXT_CHANGED },
  /** 預期 revision 中不依賴執行結果的欄位；content 與 raw 取自變動前的訊息列。 */
  revision: { text_content: TEXT_ORIGINAL, reason: 'content_change' },
};

export const revisionDedupCase = {
  observation: nativeObservation({ n: 1, text: TEXT_CHANGED }),
  batchIds: ['batch-2', 'batch-2', 'batch-3'] as const,
  pollBatchId: 'poll-1',
  revisions: [{ text_content: TEXT_ORIGINAL, reason: 'content_change' }],
};

const editMarker = { UPDATED_TIME: String(FAKE_BASE_TIME + 5000) };
export const nullTextEditCase = {
  toNull: { batchId: 'batch-2', observation: nativeObservation({ n: 1, text: null, metadata: editMarker }),
    revisions: [{ text_content: TEXT_ORIGINAL, reason: 'edit' }] },
  fromNull: {
    seed: { batchId: 'batch-1', observation: nativeObservation({ n: 1, text: null }) },
    edited: { batchId: 'batch-2', observation: nativeObservation({ n: 1, text: TEXT_EDITED, metadata: editMarker }) },
    revisions: [{ text_content: null, reason: 'edit' }],
  },
};

export const reprojectCase = {
  /** 模擬舊版投影規則留下的列：content 與 content_rule_version 和現在的 bridge 結果不同。 */
  staleContent: '{"format":1,"type":"text","text":"stale"}',
  staleRuleVersion: 0,
  batchId: 'batch-2',
  row: { content: null, content_rule_version: 2n },
  revisions: [{ text_content: TEXT_ORIGINAL, reason: 'reproject' }],
  staleContentParsed: { format: 1, type: 'text', text: 'stale' },
};

export const recallCase = {
  recalled: { batchId: 'batch-2', observation: nativeObservation({ n: 1, text: null, metadata: { UNSENT: 'true' } }) },
  unsentContent: { format: 1, type: 'unsent' },
  keptText: TEXT_ORIGINAL,
  recalledAtType: 'bigint',
  revisionCount: 1,
  revision: { text_content: TEXT_ORIGINAL, reason: 'recall' },
  recalledAgain: { batchId: 'batch-3', observation: nativeObservation({ n: 1, text: null, metadata: { UNSENT: true } }) },
  reasons: ['content_change', 'recall'],
};

// ── stageAndProjectBatch：conflict ──

export const conflictCase = {
  seed: { batchId: 'batch-1', observation: legacyObservation(1, 'fake legacy'), cursor: EM_CURSOR_1 },
  changed: { batchId: 'batch-2', observation: legacyObservation(1, 'fake legacy changed') },
  messageCount: 1,
  messageIdPattern: /^ext1:[0-9a-f]{64}$/,
  result: { staged: 1, projected: 0, conflicts: 1, changedMessages: [] },
  conflictCount: 1,
  conflict: { observation_id: 'official-line-db:legacy-fake-1', batch_id: 'batch-2', conflict_reason: 'SOURCE_ID_REUSED_WITH_CHANGED_DIGEST' },
  conflictPayload: { text: 'fake legacy changed' },
  observationStatuses: [{ status: 'PROJECTED' }],
};

// ── tail repair ──

const tailA = nativeObservation({ n: 1, text: TEXT_ONE });
const tailB = nativeObservation({ n: 2, text: TEXT_TWO });
export const tailSeed = { batchId: 'batch-1', a: tailA, b: tailB, cursor: EM_CURSOR_2 };

export const tailTamperCase = {
  tamperedText: TEXT_TAMPERED,
  batchId: 'tail-1',
  expected: EM_CURSOR_2,
  next: EM_CURSOR_9,
  result: { projected: 1, conflicts: 0, changedMessages: [{ messageId: EM_MESSAGE_1 }] },
  restoredText: TEXT_ONE,
  checkpoint: { ...EM_CURSOR_2, tail: EM_TAIL.marker },
};

export const tailProvenanceMismatchCase = {
  batchId: 'tail-1',
  cursor: EM_CURSOR_2,
  result: { projected: 0, conflicts: 1 },
  conflicts: [{ observation_id: tailA.observationId, conflict_reason: 'CANONICAL_ARCHIVE_MISMATCH' }],
};

export const tailNoCheckpointCase = { batchId: 'tail-1', cursor: EM_CURSOR_1 };

export const directPollTailCase = {
  observation: nativeObservation({ n: 1, text: TEXT_ONE }),
  batchIds: ['poll-1', 'poll-2', 'poll-3'] as const,
  cursor: EM_CURSOR_1,
  clean: { tailRepaired: 0, changedMessages: [] },
  batchCountAfterClean: 1,
  tamperedText: TEXT_TAMPERED,
  repaired: { tailRepaired: 1, changedMessages: [{ messageId: EM_MESSAGE_1 }] },
  restoredText: TEXT_ONE,
  provenanceCount: 1,
};

// ── commitDirectPoll ──

export const pollForwardCase = {
  observation: nativeObservation({ n: 1, text: TEXT_ONE }),
  batchId: 'poll-1',
  cursor: EM_CURSOR_1,
  first: { staged: 1, projected: 1, conflicts: 0, replayed: false, tailRepaired: 0, unreadChanged: 0,
    changedMessages: [{ messageId: EM_MESSAGE_1 }] },
  replay: { replayed: true, changedMessages: [], projected: 1 },
  /** messages、external_source_batches 的列數。 */
  counts: [1, 1],
  fence: { expectedCheckpoint: EM_CURSOR_1 },
};

export const pollEditCase = {
  original: { batchId: 'poll-1', observation: nativeObservation({ n: 1, text: TEXT_ORIGINAL }) },
  edited: { batchId: 'poll-2', observation: nativeObservation({ n: 1, text: TEXT_EDITED, metadata: { EDITED: 'true' } }) },
  cursor: EM_CURSOR_1,
  revisions: [{ text_content: TEXT_ORIGINAL, reason: 'edit' }],
  text: TEXT_EDITED,
};

export const sourceDeleteCase = {
  a: tailA,
  b: tailB,
  batchIds: ['poll-1', 'poll-2', 'poll-3'] as const,
  cursor: EM_CURSOR_2,
  deleteWindow: { upper: EM_CURSOR_2, lower: null, ids: [EM_MESSAGE_2] } satisfies ExternalTailWindow,
  restoreWindow: { upper: EM_CURSOR_2, lower: null, ids: [EM_MESSAGE_1, EM_MESSAGE_2] } satisfies ExternalTailWindow,
  changedMessages: [GROUP_CHANGE_1],
  keptText: TEXT_ONE,
  messageCount: 2,
};

/** 指紋比對的 presence window：tailWindow 兩則都在，只有 presence window 缺第 1 則。 */
const PRESENCE_LOWER = String(FAKE_BASE_TIME);
export const presenceDeleteCase = {
  a: tailA,
  b: tailB,
  batchIds: ['poll-1', 'poll-2', 'poll-3'] as const,
  cursor: EM_CURSOR_2,
  tailWindow: { upper: EM_CURSOR_2, lower: null, ids: [EM_MESSAGE_1, EM_MESSAGE_2] } satisfies ExternalTailWindow,
  deleteWindows: [{ chatId: FAKE_GROUP_CHAT, upper: EM_CURSOR_2, lowerTime: PRESENCE_LOWER, ids: [EM_MESSAGE_2] }] satisfies ExternalPresenceWindow[],
  restoreWindows: [{ chatId: FAKE_GROUP_CHAT, upper: EM_CURSOR_2, lowerTime: PRESENCE_LOWER, ids: [EM_MESSAGE_1, EM_MESSAGE_2] }] satisfies ExternalPresenceWindow[],
  changedMessages: [GROUP_CHANGE_1],
  /** 別的聊天室的 window 不影響這個群組。 */
  otherChatWindows: [{ chatId: FAKE_DIRECT_CHAT, upper: EM_CURSOR_2, lowerTime: PRESENCE_LOWER, ids: [] }] satisfies ExternalPresenceWindow[],
  noChanges: [],
};

const DELETE_LIMIT_TOTAL = 60;
/** 一個 presence window 缺超過 20 則：不標記，只回報數量。 */
export const presenceGuardCase = {
  observations: Array.from({ length: DELETE_LIMIT_TOTAL }, (_, index) => nativeObservation({ n: index + 1, text: `fake text ${index + 1}` })),
  batchIds: ['poll-1', 'poll-2'] as const,
  cursor: fakeCursor(DELETE_LIMIT_TOTAL),
  tailWindow: { upper: fakeCursor(DELETE_LIMIT_TOTAL), lower: fakeCursor(DELETE_LIMIT_TOTAL - 1),
    ids: [fakeMessageId(DELETE_LIMIT_TOTAL - 1), fakeMessageId(DELETE_LIMIT_TOTAL)] } satisfies ExternalTailWindow,
  presenceWindows: [{ chatId: FAKE_GROUP_CHAT, upper: fakeCursor(DELETE_LIMIT_TOTAL), lowerTime: String(FAKE_BASE_TIME), ids: [] }] satisfies ExternalPresenceWindow[],
  expected: { changedMessages: [], presenceGuardedMissing: DELETE_LIMIT_TOTAL, marked: [] },
};
export const sourceDeleteLimitCase = {
  observations: Array.from({ length: DELETE_LIMIT_TOTAL }, (_, index) => nativeObservation({ n: index + 1, text: `fake text ${index + 1}` })),
  batchIds: ['poll-1', 'poll-2'] as const,
  cursor: fakeCursor(DELETE_LIMIT_TOTAL),
  window: { upper: fakeCursor(DELETE_LIMIT_TOTAL), lower: fakeCursor(5), ids: [] } satisfies ExternalTailWindow,
  changedCount: 50,
  markedIds: Array.from({ length: 50 }, (_, index) => fakeMessageId(index + 11)),
};

export const unreadCase = {
  observations: [nativeObservation({ n: 1, text: 'fake a' }),
    nativeObservation({ n: 2, text: 'fake b', chatType: 'direct', chatId: FAKE_DIRECT_CHAT })],
  batchIds: ['poll-1', 'poll-2', 'poll-3', 'poll-4'] as const,
  cursor: EM_CURSOR_2,
  first: { entries: [[FAKE_GROUP_CHAT, 3]] as [string, number][] },
  firstChanged: 1,
  second: { entries: [[FAKE_DIRECT_CHAT, 2]] as [string, number][] },
  secondChanged: 2,
  rows: [{ chat_id: FAKE_GROUP_CHAT, unread_count: 0n }, { chat_id: FAKE_DIRECT_CHAT, unread_count: 2n }],
  invalid: { entries: [[FAKE_GROUP_CHAT, 0]] as [string, number][] },
};

// ── 附件、提及、社群成員名稱 ──

const attachmentDescriptor = { id: 'fake-attachment-1', kind: 'image' as const, name: null, mimeType: 'image/jpeg', sizeBytes: null,
  expiresAt: null };
const attachmentImage = nativeObservation({ n: 1, text: null, kind: 'image', contentType: 1,
  extra: { attachments: [attachmentDescriptor] } });
export const attachmentCase = {
  first: { batchId: 'batch-1', observation: attachmentImage },
  rows: [{ external_attachment_id: 'fake-attachment-1', chat_type: 'group', chat_id: FAKE_GROUP_CHAT, message_id: EM_MESSAGE_1,
    kind: 'image', name: null, mime_type: 'image/jpeg', size_bytes: null, status: 'queued', error: 'EXTERNAL_SOURCE_DOWNLOAD_UNAVAILABLE' }],
  row: { kind: 'image', text_content: null },
  more: { batchId: 'batch-2',
    observation: { ...attachmentImage, attachments: [{ ...attachmentDescriptor, name: 'fake-photo.jpg', sizeBytes: 1234 }] } },
  updatedRows: [{ name: 'fake-photo.jpg', size_bytes: 1234n }],
};

const mentionRanges = [{ start: 0, end: 9, userId: FAKE_OTHER_SENDER }];
export const mentionCase = {
  batchId: 'batch-1',
  observation: nativeObservation({ n: 1, text: '@fakeuser hello', extra: { mentionRanges } }),
  ranges: mentionRanges,
  ids: [FAKE_OTHER_SENDER],
};

const namedMember = nativeObservation({ n: 1, text: 'fake hi', chatType: 'community', chatId: FAKE_COMMUNITY_CHAT,
  extra: { senderName: 'Fake Member' } });
export const communityMemberCase = {
  named: { batchId: 'batch-1', observation: namedMember },
  unnamed: { batchId: 'batch-2', observation: nativeObservation({ n: 2, text: 'fake again', chatType: 'community', chatId: FAKE_COMMUNITY_CHAT }) },
  members: [{ chat_type: 'community', chat_id: FAKE_COMMUNITY_CHAT, member_id: namedMember.senderId, display_name: 'Fake Member' }],
};

const groupNativeMetadata = { midType: 2, parentChatId: null, communityId: null };
export const conversationMetadataCase = {
  first: { batchId: 'batch-1', observation: nativeObservation({ n: 1, text: 'fake a',
    extra: { conversationTitle: 'Fake Group', nativeMetadata: groupNativeMetadata } }) },
  second: { batchId: 'batch-2', observation: nativeObservation({ n: 2, text: 'fake b' }) },
  title: 'Fake Group',
  nativeMetadata: groupNativeMetadata,
};

const plainRow = nativeObservation({ n: 1, text: TEXT_ONE });
export const dpapiReplaceCase = {
  protectedRow: { batchId: 'batch-1', observation: { ...plainRow, nativePayload: dpapiEnvelope(plainRow.nativePayload?.sourceDigest ?? '') } },
  plain: { batchId: 'batch-2', observation: plainRow },
  protectedEncoding: 'dpapi',
};

/** raw.recall.recalledAt 與 raw.sourceDeleted.detectedAt 是可解析的時間字串。 */
export const EXPECTED_TIMESTAMP_PARSEABLE = true;
