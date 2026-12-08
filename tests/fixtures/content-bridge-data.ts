// content-bridge 測試的假資料：假的 native／live 訊息欄位、metadata、MID、名稱、DB 種子列與預期的 content。不含任何真實使用者資料。
import { MAX_METADATA_BYTES } from '../../src/main/db/repositories/content-bridge.ts';
import { dpapiEnvelope, plainEnvelope } from './external-monitor.ts';

/** native()／live() 輔助函式共用的假訊息 id。 */
export const FAKE_BRIDGE_MESSAGE_ID = 'm1';
/** live() 輔助函式包進 raw 的 revision。 */
export const FAKE_LIVE_REVISION = 1;

/** 測試用到的 LINE content type 編號。 */
export const CONTENT_TYPE = { text: 0, audio: 3, call: 6, contact: 13, rich: 17, chatEvent: 18 } as const;

/** 規則表：每個來源、fallback 規則的 contentType 與每個來源的 fallback 條數。 */
export const BRIDGE_RULE_SOURCES = ['native', 'live'] as const;
export const FALLBACK_RULE_CONTENT_TYPE = '*';
export const EXPECTED_FALLBACK_RULE_COUNT = 1;

/** dpapi 信封的假 digest。 */
export const FAKE_DPAPI_ENVELOPE = dpapiEnvelope('1'.repeat(64));

// ── type-16 記事本／相簿 ──
const POST_NATIVE_ENVELOPE = plainEnvelope({ _id: 'post', _contentType: 16, _contentMetadata: '{"serviceType":"AB"}' });

/** postNotificationSubtypeFromRaw 的輸入與預期。 */
export const POST_NOTIFICATION_CASES: { raw: Record<string, unknown>; expected: 'note' | 'album' | null }[] = [
  { raw: { message: { contentType: 16, contentMetadata: { serviceType: 'GB' } } }, expected: 'note' },
  { raw: { message: { contentType: 16, contentMetadata: { serviceType: 'AB' } } }, expected: 'album' },
  { raw: { message: { contentType: 16, contentMetadata: { serviceType: 'gb' } } }, expected: null },
  { raw: { message: { contentType: 1, contentMetadata: { serviceType: 'GB' } } }, expected: null },
  { raw: { message: { contentType: 'POSTNOTIFICATION', contentMetadata: { serviceType: 'GB' } } }, expected: 'note' },
  { raw: { message: { contentType: 16, contentMetadata: '{"serviceType":"GB"}' } }, expected: null },
  { raw: { sourceDeleted: true, message: { contentType: 16, contentMetadata: { serviceType: 'GB' } } }, expected: 'note' },
  { raw: { native: POST_NATIVE_ENVELOPE }, expected: 'album' },
  { raw: { native: plainEnvelope({ _id: 'sq', _contentType: 16, _contentMetadata: '{"serviceType":"SN"}' }) }, expected: 'note' },
  { raw: { native: plainEnvelope({ _id: 'bad-meta', _contentType: 16, _contentMetadata: '{bad' }) }, expected: null },
  { raw: { native: { ...POST_NATIVE_ENVELOPE, encoding: 'dpapi' } }, expected: null },
  { raw: { contentState: 'decrypt_failed', message: { contentType: 16 }, native: POST_NATIVE_ENVELOPE }, expected: null },
  { raw: { message: { contentType: 16 },
    native: plainEnvelope({ _id: 'large', _contentType: 16, _contentMetadata: ' '.repeat(MAX_METADATA_BYTES + 1) }) }, expected: null },
];

// ── sticon 重新對位 ──
export const STICON_RAW_TEXT = 'LW-ABCDEFGH (pray) @Fake https://x.test (wave) RA-token';
const WAVE_AT = STICON_RAW_TEXT.indexOf('(wave)');
export const STICON_RANGES = [
  { start: 12, end: 18, productId: 'p', sticonId: 's', animated: false },
  { start: WAVE_AT, end: WAVE_AT + 6, productId: 'p2', sticonId: 's2', animated: true },
  { start: 0, end: 4, productId: 'drop', sticonId: 'overlap', animated: false },
];
export const EXPECTED_REMAPPED_STICON_RANGES = [
  { start: 29, end: 35, productId: 'p', sticonId: 's', animated: false },
  { start: WAVE_AT + 17, end: WAVE_AT + 23, productId: 'p2', sticonId: 's2', animated: true },
];
/** 遮蔽後文字中第一個 sticon 的位置與內容。 */
export const EXPECTED_REDACTED_PRAY = { start: 29, end: 35, text: '(pray)' };

// ── 規則表 ──
export const EXPECTED_TEXT_RULE_VERSION = { native: 2, live: 0 } as const;
export const UNKNOWN_NATIVE_CONTENT_TYPE = 4242;
export const LOCATION_ALIAS_CASE = { contentType: 15, expected: ['15', 'LOCATION'] };
export const UNKNOWN_CONTENT_TYPE_NAME = 'NOT_A_TYPE';
export const FALLBACK_KIND = 'event';

// ── live 與 native 的投影一致 ──
const FAKE_CONTACT_MID = `u${'a'.repeat(32)}`;
export const LIVE_NATIVE_PARITY_CASES = [
  ['contact', { contentType: 13, metadata: { mid: FAKE_CONTACT_MID, displayName: 'Fake Friend' } }, { format: 1, type: 'contact', mid: FAKE_CONTACT_MID, displayName: 'Fake Friend' }],
  ['rich', { contentType: 17, metadata: { ALT_TEXT: 'Fake card', FLEX_JSON: 'ignored' } }, { format: 1, type: 'rich', variant: 'rich', altText: 'Fake card' }],
  ['flex', { contentType: 22, metadata: { ALT_TEXT: 'Fake flex' } }, { format: 1, type: 'rich', variant: 'flex', altText: 'Fake flex' }],
  ['video', { contentType: 2, metadata: { DURATION: '12345' } }, { format: 1, type: 'media', durationMs: 12345 }],
  ['audio with a bad duration', { contentType: 3, metadata: { DURATION: 'bad' } }, { format: 1, type: 'media', durationMs: null }],
  ['call', { contentType: 6, text: 'Fake call' }, { format: 1, type: 'event', nativeContentType: 6, text: 'Fake call', call: null }],
  ['gift', { contentType: 9, text: null }, { format: 1, type: 'event', nativeContentType: 9, text: null }],
  ['post notification', { contentType: 16, text: 'Fake post' }, { format: 1, type: 'event', nativeContentType: 16, text: 'Fake post' }],
  ['chat event', { contentType: 18, text: 'Fake pinned' }, { format: 1, type: 'event', nativeContentType: 18, text: 'Fake pinned' }],
  ['unsupported', { contentType: 42, text: 'Fake fallback' }, { format: 1, type: 'unsupported', nativeContentType: 42, fallbackText: 'Fake fallback' }],
  ['unsupported with ALT_TEXT', { contentType: 12, metadata: { ALT_TEXT: 'Fake link' } }, { format: 1, type: 'unsupported', nativeContentType: 12, fallbackText: 'Fake link' }],
] as const;

// ── 收回 ──
export const UNSENT_CONTENT = { format: 1, type: 'unsent' };
export const UNSENT_CONTENT_TYPES = [0, 1, 3];
export const FAKE_OLD_BODY = 'fake old body';
export const UNSENT_TRUE_METADATA = { UNSENT: true };
export const UNSENT_STRING_METADATA = { UNSENT: 'true' };
export const UNSENT_FALSE_METADATA = { UNSENT: false };
export const FAKE_RECALL_ENVELOPE_ID = 'r';

// ── 通話 ──
export const CALL_LIVE_FULL = {
  message: { contentType: 6, text: 'Fake rang', contentMetadata: { RESULT: 'NORMAL', DURATION: '74000', TYPE: 'A' } },
  expected: { format: 1, type: 'event', nativeContentType: 6, text: 'Fake rang', call: { media: 'audio', result: 'NORMAL', durationMs: 74000 } },
};
export const CALL_NATIVE_CANCELED = {
  metadata: { RESULT: 'CANCELED', DURATION: '0', TYPE: 'A' },
  expected: { call: { media: 'audio', result: 'CANCELED', durationMs: 0 } },
};
export const CALL_LIVE_PARTIAL_CASES: { message: Record<string, unknown>; expected: Record<string, unknown> }[] = [
  { message: { contentType: 6, contentMetadata: { TYPE: 'V' } }, expected: { call: { media: 'video', result: null, durationMs: null } } },
  { message: { contentType: 6 }, expected: { call: null } },
  { message: { contentType: 6, contentMetadata: { RESULT: 'bad result', DURATION: '-1' } }, expected: { call: { media: null, result: null, durationMs: null } } },
];

// ── kind 對照 ──
export const NATIVE_TEXT_FIELDS = { _contentType: 0, _text: 'fake hello' };
export const EXPECTED_NATIVE_TEXT = { kind: 'text', content: null, version: 2 };
export const IMAGE_CONTENT_TYPE = { native: 1, live: 'IMAGE', kind: 'image' } as const;
export const LIVE_FLEX_MESSAGE = { contentType: 'FLEX', contentMetadata: { ALT_TEXT: 'x' } };
export const EXPECTED_LIVE_FLEX = { kind: 'rich', content: { variant: 'flex' } };
export const NATIVE_NULL_TYPE_FIELDS = { _contentType: null, _text: 'x' };
export const EXPECTED_NATIVE_NULL_TYPE = { kind: 'event', content: { type: 'unsupported', nativeContentType: null } };

// ── 群組系統訊息（type 18） ──
export const FAKE_MID_A = 'ua'.padEnd(33, 'a');
export const FAKE_MID_B = 'ub'.padEnd(33, 'b');
export const FAKE_MID_C = 'uc'.padEnd(33, 'c');
const RS = '\u001e';
const US = '\u001f';
export const FAKE_CHAT_EVENT_ID = 'm18';
/** 群組系統訊息的 LOC_KEY。 */
export const LOC_KEY = { memberInvited: 'C_MI', membersAdded: 'A_MC', memberJoined: 'C_MJ' } as const;
/** chatEvent() 建立的 type-18 信封預設欄位，以及 metadata 的 NOTIFICATION_DISABLED 值。 */
export const CHAT_EVENT_ENVELOPE_DEFAULTS = { _contentType: CONTENT_TYPE.chatEvent, _text: '', _eventInfo: '' };
export const CHAT_EVENT_NOTIFICATION_DISABLED = 'true';
/** event() 建立的社群事件（type 0）信封預設欄位。 */
export const COMMUNITY_EVENT_ENVELOPE_DEFAULTS = { _contentType: CONTENT_TYPE.text, _text: '', _contentMetadata: '' };
export const CHAT_EVENT_NAMES = { [FAKE_MID_A]: '假甲', [FAKE_MID_B]: '假乙', [FAKE_MID_C]: '假丙' };
export const CHAT_EVENT_ARGS = {
  actorAndOne: `${FAKE_MID_A}${RS}${FAKE_MID_B}`,
  actorOnly: FAKE_MID_A,
  actorAndTwo: `${FAKE_MID_A}${RS}${FAKE_MID_B}${US}${FAKE_MID_C}`,
};
export const EXPECTED_C_MI_EVENT = {
  version: 2, kind: 'event', content: { format: 1, type: 'event', nativeContentType: 18, text: '假甲已新增假乙至群組。' },
};
/** [LOC_KEY, LOC_ARGS, 預期文字]（使用 CHAT_EVENT_NAMES）。 */
export const CHAT_EVENT_TEXT_CASES: [string, string, string][] = [
  ['C_GI', CHAT_EVENT_ARGS.actorAndOne, '假甲已邀請假乙加入群組，等對方加入再一起聊天吧！'],
  ['C_MJ', CHAT_EVENT_ARGS.actorOnly, '假甲已加入群組。'],
  ['A_MC', CHAT_EVENT_ARGS.actorAndTwo, '假甲已新增假乙, 假丙至群組。'],
];
export const EXPECTED_NO_NAMES_TEXT = '成員已新增成員至群組。';
export const PARTIAL_CHAT_EVENT_NAMES = { [FAKE_MID_A]: '  ', [FAKE_MID_B]: '假乙' };
export const EXPECTED_PARTIAL_NAMES_TEXT = '成員已新增假乙, 成員至群組。';
export const UNKNOWN_LOC_KEY = 'SOMETHING_ELSE';
export const PLAIN_CHAT_EVENT_CONTENT = { format: 1, type: 'event', nativeContentType: 18, text: null };
export const BAD_LOC_ARGS = [
  '', 'not-a-mid', `${FAKE_MID_A}${RS}`, `${FAKE_MID_A}${RS}${FAKE_MID_B}${RS}${FAKE_MID_C}`, `${FAKE_MID_A}${RS}${FAKE_MID_B}${US}bad`,
  `${FAKE_MID_A}${US}${FAKE_MID_B}`,
];
export const EXPECTED_A_MC_MIDS = [FAKE_MID_A, FAKE_MID_B, FAKE_MID_C];
export const UNKNOWN_EVENT_LOC_KEY = 'UNKNOWN';
export const LIVE_C_MI_RAW = { message: { contentType: 18, contentMetadata: { LOC_KEY: 'C_MI', LOC_ARGS: CHAT_EVENT_ARGS.actorAndOne } } };
export const EXPECTED_LIVE_C_MI_MIDS = [FAKE_MID_A, FAKE_MID_B];

/** loadChatEventNames 的 DB 種子列與預期。 */
export const CHAT_EVENT_GROUP = { chatType: 'group', chatId: 'cfake-group' } as const;
export const CHAT_EVENT_COMMUNITY = { chatType: 'community', chatId: 'mfake-community' } as const;
export const CHAT_EVENT_CONTACTS = [
  { mid: FAKE_MID_A, displayName: 'Fake Display A', nickname: 'Fake Nick A' },
  { mid: FAKE_MID_B, displayName: 'Fake Display B', nickname: null },
];
export const CHAT_EVENT_MEMBERS = [
  { ...CHAT_EVENT_GROUP, memberId: FAKE_MID_C, displayName: 'Fake Member C' },
  { ...CHAT_EVENT_COMMUNITY, memberId: FAKE_MID_A, displayName: 'Fake Community A' },
];
export const GROUP_NAME_LOOKUP_MIDS = [FAKE_MID_A, FAKE_MID_B, FAKE_MID_C, FAKE_MID_A];
export const EXPECTED_GROUP_NAMES = { [FAKE_MID_A]: 'Fake Nick A', [FAKE_MID_B]: 'Fake Display B', [FAKE_MID_C]: 'Fake Member C' };
export const COMMUNITY_NAME_LOOKUP_MIDS = [FAKE_MID_A, FAKE_MID_B];
export const EXPECTED_COMMUNITY_NAMES = { [FAKE_MID_A]: 'Fake Community A' };

// ── 社群成員移除／加入（type 0，_eventInfo） ──
export const COMMUNITY_REMOVE_INFO = {
  input: { type: 15, fromId: FAKE_MID_A, midList: [FAKE_MID_B], displayNameMap: { [FAKE_MID_A]: '假甲', [FAKE_MID_B]: '假乙' }, param: '' },
  expected: { kind: 'event', version: 2, content: { format: 1, type: 'event', nativeContentType: 0, text: '假甲已將假乙強制退出社群。' } },
};
export const COMMUNITY_JOIN_INFO = {
  input: { type: 14, fromId: FAKE_MID_A, midList: [], displayNameMap: { [FAKE_MID_A]: 'Fake Zoom' }, param: '' },
  expected: { text: 'Fake Zoom加入聊天' },
};
export const COMMUNITY_BAD_LISTS_INFO = {
  input: { type: 15, fromId: FAKE_MID_A, midList: 'bad', displayNameMap: 'bad' },
  expected: { text: '成員已將成員強制退出社群。' },
};
/** 這些 _eventInfo 都維持一般文字（EXPECTED_NATIVE_TEXT）。 */
export const PLAIN_EVENT_INFOS: unknown[] = [
  '{not json',
  { type: 14, fromId: FAKE_MID_A, midList: [FAKE_MID_B], displayNameMap: { [FAKE_MID_A]: '假甲' } },
  { type: 24, fromId: FAKE_MID_A, midList: [], displayNameMap: {}, param: '' },
];
export const IMAGE_WITH_EVENT_INFO_FIELDS = {
  _contentType: 1, _eventInfo: JSON.stringify({ type: 15, fromId: FAKE_MID_A, midList: [FAKE_MID_B] }),
};
export const EXPECTED_IMAGE_WITHOUT_CONTENT = { kind: 'image', content: null };

// ── 位置 ──
export const LIVE_LOCATION = {
  message: { contentType: 15, location: { title: 'Fake place', address: 'Fake street', latitude: 25.03, longitude: 121.5 } },
  expected: { kind: 'location', content: { type: 'location', title: 'Fake place', address: 'Fake street', latitude: 25.03, longitude: 121.5 } },
};
export const NATIVE_LOCATION = {
  fields: { _contentType: 15, _text: 'Fake native place' },
  expected: { format: 1, type: 'location', title: 'Fake native place', address: null, latitude: null, longitude: null },
};
export const NATIVE_PIN = {
  fields: { _id: 'm2', _contentType: 0, _text: 'Fake pin', _location: Buffer.from([1, 2, 3]) },
  expected: { kind: 'location', content: { type: 'location', title: 'Fake pin' } },
};
export const BLANK_LOCATION_ID = 'm3';
export const BLANK_LOCATION_TEXT = 'fake text';
export const BLANK_LOCATIONS = ['', '   ', null, Buffer.alloc(0)];
export const EXPECTED_TEXT_WITHOUT_CONTENT = { kind: 'text', content: null };

// ── 回覆 ──
export const FAKE_PARENT_MESSAGE_ID = 'parent';
export const REPLY_RELATION_TYPE = { native: 3, nativeOther: 1, live: 'REPLY', liveNumber: 3 } as const;
export const NUMERIC_PARENT = { input: 77, expected: '77' };

// ── 遮蔽與長度限制 ──
export const REDACTED_CALL = { text: 'code LW-ABCDEFGH', expected: { text: 'code [REDACTED_VERIFICATION_CODE]' } };
export const LONG_FALLBACK = { contentType: 42, text: 'x'.repeat(9000), expectedLength: 4096 };
export const BAD_RICH_METADATA = { metadata: '{not-json', expected: { type: 'rich', altText: null } };
export const OVERSIZED_ALT_TEXT = { metadata: { ALT_TEXT: 'a'.repeat(20_000) }, expected: { altText: null } };
export const NUL_CALL_TEXT = { text: 'a\0b', expected: { text: 'a�b' } };

// ── sticon 16 KiB 邊界 ──
const STICON_BASE_METADATA = { REPLACE: JSON.stringify({ sticon: { resources: [
  { S: 0, E: 6, resourceType: 'ANIMATION', version: 1, sticonId: '004', productId: '0123456789abcdef01234567' },
] } }) };
const STICON_UNPADDED = JSON.stringify({ ...STICON_BASE_METADATA, padding: '' });
/** 剛好 16 KiB 的 sticon metadata。 */
export const EXACT_STICON_ENVELOPE = plainEnvelope({ _id: 'exact', _text: '(pray)',
  _contentMetadata: JSON.stringify({ ...STICON_BASE_METADATA, padding: 'x'.repeat(16_384 - Buffer.byteLength(STICON_UNPADDED, 'utf8')) }) });
export const EXPECTED_EXACT_STICON_RANGES = [{ start: 0, end: 6, productId: '0123456789abcdef01234567', sticonId: '004', animated: true }];
export const OVERSIZED_STICON_ENVELOPE = plainEnvelope({ _id: 'large', _text: 'x', _contentMetadata: ' '.repeat(16 * 1024 + 1) });

// ── 跳過的列 ──
export const CHAT_TABLE_ENVELOPE = { ...plainEnvelope({ _id: 'c1' }), table: '_chat' as const };
export const UNCONVERTIBLE_LIVE_RAWS: Record<string, unknown>[] = [
  { contentState: 'decrypt_failed', message: { contentType: 6 } },
  {},
];

// ── 編輯 marker ──
export const FAKE_EDIT_ENVELOPE_ID = 'e';
/** [native metadata, 預期 marker]。 */
export const NATIVE_EDIT_MARKER_CASES: [Record<string, unknown>, { edited: boolean; updatedTime: number | null }][] = [
  [{ UPDATED_TIME: '1767225600000' }, { edited: true, updatedTime: 1767225600000 }],
  [{ EDITED: 'true' }, { edited: true, updatedTime: null }],
  [{ UPDATED_TIME: '0' }, { edited: false, updatedTime: null }],
];
export const RAW_EDIT_MARKER_CASE = {
  liveMetadata: { UPDATED_TIME: 5 }, nativeMetadata: { UPDATED_TIME: '9' }, expected: { edited: true, updatedTime: 9 },
};
export const NO_EDIT_MARKER = { edited: false, updatedTime: null };
export const TRIMMED_TEXT_CASE = { id: 't', text: '  fake body  ', expected: 'fake body' };

/** bridgeRuleFor 的 native 來源。 */
export const NATIVE_BRIDGE_SOURCE = 'native' as const;
/** 沒有內容類型（bridgeKindFor 的 null 輸入）。 */
export const FAKE_NULL_CONTENT_TYPE = null;
/** 沒有信封（bridgeNativeEnvelope 的 null 輸入）。 */
export const FAKE_NULL_ENVELOPE = null;
/** parity 案例沒有 text 或 metadata 時，native 欄位與 live text 填 null。 */
export const FAKE_ABSENT_FIELD = null;
/** loadChatEventNames：不查任何 MID 時回傳空的對照表。 */
export const EMPTY_NAME_LOOKUP_MIDS: readonly string[] = [];
export const EXPECTED_EMPTY_NAME_COUNT = 0;
/** 未知 key 的事件沒有依賴的 MID；超過上限的 sticon metadata 沒有範圍。 */
export const EXPECTED_NO_EVENT_MIDS: readonly string[] = [];
export const EXPECTED_NO_STICON_RANGES: readonly unknown[] = [];
/** isRecalledNativeEnvelope：UNSENT 為字串 "true" 算已收回；UNSENT false 與 DPAPI 保護的 envelope 不算。 */
export const EXPECTED_UNSENT_STRING_RECALLED = true;
export const EXPECTED_UNSENT_FALSE_RECALLED = false;
export const EXPECTED_DPAPI_RECALLED = false;
