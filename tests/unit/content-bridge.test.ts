// 改寫自 D:\LINEJS\packages\database\src\content-bridge\index.test.ts：名稱與文字換成假資料；
// 原本用 vi.spyOn 檢查「沒呼叫 JSON.parse」的案例只保留輸入／輸出斷言。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { LINE_CONTENT_TYPE_NUMBER_BY_NAME, lineContentKind } from '../../src/shared/contracts/content-type.ts';
import { redactSensitiveText } from '../../src/shared/contracts/redaction.ts';
import {
  CONTENT_BRIDGE_RULES, bridgeKindFor, bridgeLiveMessage, bridgeNativeEnvelope, bridgeRuleFor, contentTypeAliases,
  isRecalledNativeEnvelope, liveChatEventMids, loadChatEventNames, messageEditMarkerFromNative, messageEditMarkerFromRaw, nativeChatEventMids,
  nativeMessageText, postNotificationSubtypeFromRaw, remapSticonRangesForDisplay, sticonRangesFromNativeEnvelope,
} from '../../src/main/db/repositories/content-bridge.ts';
import { plainEnvelope } from '../fixtures/external-monitor.ts';
import {
  BAD_LOC_ARGS, BAD_RICH_METADATA, BLANK_LOCATIONS, BRIDGE_RULE_SOURCES, CHAT_EVENT_ENVELOPE_DEFAULTS, CHAT_EVENT_NOTIFICATION_DISABLED,
  COMMUNITY_EVENT_ENVELOPE_DEFAULTS, CONTENT_TYPE, EXPECTED_FALLBACK_RULE_COUNT, FAKE_LIVE_REVISION, FALLBACK_RULE_CONTENT_TYPE, LOC_KEY, BLANK_LOCATION_ID, BLANK_LOCATION_TEXT, CALL_LIVE_FULL, CALL_LIVE_PARTIAL_CASES,
  CALL_NATIVE_CANCELED, CHAT_EVENT_ARGS, CHAT_EVENT_COMMUNITY, CHAT_EVENT_CONTACTS, CHAT_EVENT_GROUP, CHAT_EVENT_MEMBERS, CHAT_EVENT_NAMES,
  CHAT_EVENT_TEXT_CASES, CHAT_TABLE_ENVELOPE, COMMUNITY_BAD_LISTS_INFO, COMMUNITY_JOIN_INFO, COMMUNITY_NAME_LOOKUP_MIDS,
  COMMUNITY_REMOVE_INFO, EXACT_STICON_ENVELOPE, EXPECTED_A_MC_MIDS, EXPECTED_COMMUNITY_NAMES, EXPECTED_C_MI_EVENT,
  EXPECTED_EXACT_STICON_RANGES, EXPECTED_GROUP_NAMES, EXPECTED_IMAGE_WITHOUT_CONTENT, EXPECTED_LIVE_C_MI_MIDS, EXPECTED_LIVE_FLEX,
  EXPECTED_NATIVE_NULL_TYPE, EXPECTED_NATIVE_TEXT, EXPECTED_NO_NAMES_TEXT, EXPECTED_PARTIAL_NAMES_TEXT, EXPECTED_REDACTED_PRAY,
  EXPECTED_REMAPPED_STICON_RANGES, EXPECTED_TEXT_RULE_VERSION, EXPECTED_TEXT_WITHOUT_CONTENT, FAKE_BRIDGE_MESSAGE_ID, FAKE_CHAT_EVENT_ID,
  FAKE_DPAPI_ENVELOPE, FAKE_EDIT_ENVELOPE_ID, FAKE_MID_A, FAKE_OLD_BODY, FAKE_PARENT_MESSAGE_ID, FAKE_RECALL_ENVELOPE_ID, FALLBACK_KIND,
  GROUP_NAME_LOOKUP_MIDS, IMAGE_CONTENT_TYPE, IMAGE_WITH_EVENT_INFO_FIELDS, LIVE_C_MI_RAW, LIVE_FLEX_MESSAGE, LIVE_LOCATION,
  LIVE_NATIVE_PARITY_CASES, LOCATION_ALIAS_CASE, LONG_FALLBACK, NATIVE_EDIT_MARKER_CASES, NATIVE_LOCATION, NATIVE_NULL_TYPE_FIELDS,
  NATIVE_PIN, NATIVE_TEXT_FIELDS, NO_EDIT_MARKER, NUL_CALL_TEXT, NUMERIC_PARENT, OVERSIZED_ALT_TEXT, OVERSIZED_STICON_ENVELOPE,
  PARTIAL_CHAT_EVENT_NAMES, PLAIN_CHAT_EVENT_CONTENT, PLAIN_EVENT_INFOS, POST_NOTIFICATION_CASES, RAW_EDIT_MARKER_CASE,
  REDACTED_CALL, REPLY_RELATION_TYPE, STICON_RANGES, STICON_RAW_TEXT, TRIMMED_TEXT_CASE, UNCONVERTIBLE_LIVE_RAWS, UNKNOWN_CONTENT_TYPE_NAME,
  UNKNOWN_EVENT_LOC_KEY, UNKNOWN_LOC_KEY, UNKNOWN_NATIVE_CONTENT_TYPE, UNSENT_CONTENT, UNSENT_CONTENT_TYPES, UNSENT_FALSE_METADATA,
  UNSENT_STRING_METADATA, UNSENT_TRUE_METADATA, EMPTY_NAME_LOOKUP_MIDS, EXPECTED_EMPTY_NAME_COUNT, EXPECTED_NO_EVENT_MIDS,
  EXPECTED_NO_STICON_RANGES, FAKE_ABSENT_FIELD, FAKE_NULL_CONTENT_TYPE, FAKE_NULL_ENVELOPE, NATIVE_BRIDGE_SOURCE,
  EXPECTED_DPAPI_RECALLED, EXPECTED_UNSENT_FALSE_RECALLED, EXPECTED_UNSENT_STRING_RECALLED,
} from '../fixtures/content-bridge-data.ts';

const metadata = (value: Record<string, unknown>) => JSON.stringify(value);
const native = (fields: Record<string, string | number | null>) =>
  bridgeNativeEnvelope(plainEnvelope({ _id: FAKE_BRIDGE_MESSAGE_ID, ...fields }));
const live = (message: Record<string, unknown>, contact?: { mid: string; displayName: string | null }) =>
  bridgeLiveMessage({ raw: { revision: FAKE_LIVE_REVISION, message: { id: FAKE_BRIDGE_MESSAGE_ID, ...message } }, ...(contact ? { contact } : {}) });

describe('content bridge rules', () => {
  it('只依 type-16 的 serviceType 判定記事本／相簿', () => {
    for (const { raw, expected } of POST_NOTIFICATION_CASES) {
      expect(postNotificationSubtypeFromRaw(raw), JSON.stringify(raw).slice(0, 200)).toBe(expected);
    }
  });

  it('sticon 範圍依遮蔽後的文字重新對位，重疊的範圍丟棄', () => {
    expect(remapSticonRangesForDisplay(STICON_RAW_TEXT, STICON_RANGES)).toEqual(EXPECTED_REMAPPED_STICON_RANGES);
    expect(redactSensitiveText(STICON_RAW_TEXT).text.slice(EXPECTED_REDACTED_PRAY.start, EXPECTED_REDACTED_PRAY.end))
      .toBe(EXPECTED_REDACTED_PRAY.text);
  });

  it('規則表：精確規則在前、每個來源最後一條是 * fallback', () => {
    for (const source of BRIDGE_RULE_SOURCES) {
      const rules = CONTENT_BRIDGE_RULES.filter((rule) => rule.source === source);
      expect(rules.at(-1)?.contentType).toBe(FALLBACK_RULE_CONTENT_TYPE);
      expect(rules.filter((rule) => rule.contentType === FALLBACK_RULE_CONTENT_TYPE)).toHaveLength(EXPECTED_FALLBACK_RULE_COUNT);
      expect(rules.find((rule) => rule.contentType === CONTENT_TYPE.text)?.version).toBe(EXPECTED_TEXT_RULE_VERSION[source]);
    }
    expect(bridgeRuleFor(NATIVE_BRIDGE_SOURCE, UNKNOWN_NATIVE_CONTENT_TYPE).contentType).toBe(FALLBACK_RULE_CONTENT_TYPE);
    expect(contentTypeAliases(LOCATION_ALIAS_CASE.contentType)).toEqual(LOCATION_ALIAS_CASE.expected);
  });

  it.each(LIVE_NATIVE_PARITY_CASES)('live 與 native 的 %s 列投影出相同的 content', (_name, input, expected) => {
    const meta = 'metadata' in input ? input.metadata : undefined;
    const text = 'text' in input ? input.text : FAKE_ABSENT_FIELD;
    const nativeResult = native({ _contentType: input.contentType, _text: text, _contentMetadata: meta ? metadata(meta) : FAKE_ABSENT_FIELD });
    const contact = input.contentType === CONTENT_TYPE.contact && meta && 'mid' in meta ? { mid: meta.mid, displayName: meta.displayName } : undefined;
    const liveResult = live({ contentType: input.contentType, text, ...(meta ? { contentMetadata: meta } : {}) }, contact);
    expect(nativeResult?.content).toEqual(expected);
    expect(liveResult?.content).toEqual(expected);
    expect(nativeResult?.version).toBe(liveResult?.version);
    expect(nativeResult?.kind).toBe(liveResult?.kind);
  });

  it('UNSENT metadata 投影成 unsent', () => {
    for (const _contentType of UNSENT_CONTENT_TYPES) {
      expect(native({ _contentType, _text: FAKE_OLD_BODY, _contentMetadata: metadata(UNSENT_TRUE_METADATA) })?.content).toEqual(UNSENT_CONTENT);
    }
    expect(native({ _contentType: CONTENT_TYPE.audio, _contentMetadata: metadata(UNSENT_STRING_METADATA) })?.content).toEqual(UNSENT_CONTENT);
    expect(live({ contentType: CONTENT_TYPE.audio, contentMetadata: UNSENT_TRUE_METADATA })?.content).toEqual(UNSENT_CONTENT);
    expect(isRecalledNativeEnvelope(plainEnvelope({ _id: FAKE_RECALL_ENVELOPE_ID, _contentMetadata: metadata(UNSENT_STRING_METADATA) })))
      .toBe(EXPECTED_UNSENT_STRING_RECALLED);
    expect(isRecalledNativeEnvelope(plainEnvelope({ _id: FAKE_RECALL_ENVELOPE_ID, _contentMetadata: metadata(UNSENT_FALSE_METADATA) })))
      .toBe(EXPECTED_UNSENT_FALSE_RECALLED);
    expect(isRecalledNativeEnvelope(FAKE_DPAPI_ENVELOPE)).toBe(EXPECTED_DPAPI_RECALLED);
  });

  it('通話資訊經過驗證才投影', () => {
    expect(live(CALL_LIVE_FULL.message)?.content).toEqual(CALL_LIVE_FULL.expected);
    expect(native({ _contentType: CONTENT_TYPE.call, _contentMetadata: metadata(CALL_NATIVE_CANCELED.metadata) })?.content)
      .toMatchObject(CALL_NATIVE_CANCELED.expected);
    for (const { message, expected } of CALL_LIVE_PARTIAL_CASES) expect(live(message)?.content).toMatchObject(expected);
  });

  it('bridge 的 kind 對照與 lineContentKind 一致', () => {
    for (const [name, number] of Object.entries(LINE_CONTENT_TYPE_NUMBER_BY_NAME)) {
      expect(lineContentKind(name)).toBe(bridgeKindFor(number));
      expect(lineContentKind(number)).toBe(bridgeKindFor(number));
      expect(lineContentKind(String(number))).toBe(bridgeKindFor(number));
      expect(live({ contentType: name })?.kind).toBe(bridgeKindFor(number));
    }
    expect(lineContentKind(UNKNOWN_CONTENT_TYPE_NAME)).toBe(FALLBACK_KIND);
    expect(bridgeKindFor(FAKE_NULL_CONTENT_TYPE)).toBe(FALLBACK_KIND);
  });

  it('kind 對照；文字類型不投影 content', () => {
    expect(native(NATIVE_TEXT_FIELDS)).toMatchObject(EXPECTED_NATIVE_TEXT);
    expect(native({ _contentType: IMAGE_CONTENT_TYPE.native })?.kind).toBe(IMAGE_CONTENT_TYPE.kind);
    expect(live({ contentType: IMAGE_CONTENT_TYPE.live })?.kind).toBe(IMAGE_CONTENT_TYPE.kind);
    expect(live(LIVE_FLEX_MESSAGE)).toMatchObject(EXPECTED_LIVE_FLEX);
    expect(native(NATIVE_NULL_TYPE_FIELDS)).toMatchObject(EXPECTED_NATIVE_NULL_TYPE);
  });

  describe('群組系統訊息（native type 18，LOC_KEY／LOC_ARGS）', () => {
    const chatEvent = (locKey: string, locArgs: string, names?: Record<string, string>) =>
      bridgeNativeEnvelope(plainEnvelope({ _id: FAKE_CHAT_EVENT_ID, ...CHAT_EVENT_ENVELOPE_DEFAULTS,
        _contentMetadata: JSON.stringify({ LOC_KEY: locKey, LOC_ARGS: locArgs, NOTIFICATION_DISABLED: CHAT_EVENT_NOTIFICATION_DISABLED }) }),
      undefined, names ? new Map(Object.entries(names)) : undefined);
    const text = (result: ReturnType<typeof chatEvent>) => (result?.content && 'text' in result.content ? result.content.text : undefined);

    it('四種已知 key 依 LINE 的文字產生', () => {
      expect(chatEvent(LOC_KEY.memberInvited, CHAT_EVENT_ARGS.actorAndOne, CHAT_EVENT_NAMES)).toMatchObject(EXPECTED_C_MI_EVENT);
      for (const [key, args, expected] of CHAT_EVENT_TEXT_CASES) expect(text(chatEvent(key, args, CHAT_EVENT_NAMES)), key).toBe(expected);
    });
    it('沒有名稱時用「成員」', () => {
      expect(text(chatEvent(LOC_KEY.memberInvited, CHAT_EVENT_ARGS.actorAndOne))).toBe(EXPECTED_NO_NAMES_TEXT);
      expect(text(chatEvent(LOC_KEY.membersAdded, CHAT_EVENT_ARGS.actorAndTwo, PARTIAL_CHAT_EVENT_NAMES))).toBe(EXPECTED_PARTIAL_NAMES_TEXT);
    });
    it('未知 key 與格式錯誤的參數維持無文字', () => {
      expect(chatEvent(UNKNOWN_LOC_KEY, CHAT_EVENT_ARGS.actorAndOne, CHAT_EVENT_NAMES)?.content).toEqual(PLAIN_CHAT_EVENT_CONTENT);
      for (const bad of BAD_LOC_ARGS) {
        expect(chatEvent(LOC_KEY.memberInvited, bad, CHAT_EVENT_NAMES)?.content, JSON.stringify(bad)).toEqual(PLAIN_CHAT_EVENT_CONTENT);
      }
      expect(chatEvent(LOC_KEY.memberJoined, CHAT_EVENT_ARGS.actorAndOne, CHAT_EVENT_NAMES)?.content).toEqual(PLAIN_CHAT_EVENT_CONTENT);
    });
    it('列出事件依賴的 MID，actor 在前', () => {
      const envelope = (key: string, args: string) =>
        plainEnvelope({ _id: FAKE_CHAT_EVENT_ID, _contentType: CONTENT_TYPE.chatEvent, _contentMetadata: JSON.stringify({ LOC_KEY: key, LOC_ARGS: args }) });
      expect(nativeChatEventMids(envelope(LOC_KEY.membersAdded,CHAT_EVENT_ARGS.actorAndTwo))).toEqual(EXPECTED_A_MC_MIDS);
      expect(nativeChatEventMids(envelope(UNKNOWN_EVENT_LOC_KEY, FAKE_MID_A))).toEqual(EXPECTED_NO_EVENT_MIDS);
      expect(liveChatEventMids(LIVE_C_MI_RAW)).toEqual(EXPECTED_LIVE_C_MI_MIDS);
    });
    it('loadChatEventNames：社群只用成員名稱，其他依 nickname → display name → 成員名稱', () => {
      const db = openDatabase(':memory:');
      migrate(db);
      const insertConversation = db.prepare(`INSERT INTO conversations (chat_type, chat_id) VALUES (?, ?)`);
      for (const chat of [CHAT_EVENT_GROUP, CHAT_EVENT_COMMUNITY]) insertConversation.run(chat.chatType, chat.chatId);
      const insertContact = db.prepare(`INSERT INTO line_contacts (mid, display_name, nickname) VALUES (?, ?, ?)`);
      for (const contact of CHAT_EVENT_CONTACTS) insertContact.run(contact.mid, contact.displayName, contact.nickname);
      const insertMember = db.prepare(`INSERT INTO conversation_members (chat_type, chat_id, member_id, display_name) VALUES (?, ?, ?, ?)`);
      for (const member of CHAT_EVENT_MEMBERS) insertMember.run(member.chatType, member.chatId, member.memberId, member.displayName);
      expect(Object.fromEntries(loadChatEventNames(db, CHAT_EVENT_GROUP.chatType, CHAT_EVENT_GROUP.chatId, GROUP_NAME_LOOKUP_MIDS)))
        .toEqual(EXPECTED_GROUP_NAMES);
      expect(Object.fromEntries(loadChatEventNames(db, CHAT_EVENT_COMMUNITY.chatType, CHAT_EVENT_COMMUNITY.chatId, COMMUNITY_NAME_LOOKUP_MIDS)))
        .toEqual(EXPECTED_COMMUNITY_NAMES);
      expect(loadChatEventNames(db, CHAT_EVENT_GROUP.chatType, CHAT_EVENT_GROUP.chatId, EMPTY_NAME_LOOKUP_MIDS).size).toBe(EXPECTED_EMPTY_NAME_COUNT);
    });
  });

  describe('社群成員移除／加入（native type 0，_eventInfo type 15／14）', () => {
    const event = (info: unknown) =>
      native({ ...COMMUNITY_EVENT_ENVELOPE_DEFAULTS, _eventInfo: typeof info === 'string' ? info : JSON.stringify(info) });
    it('移除與加入投影成 event', () => {
      expect(event(COMMUNITY_REMOVE_INFO.input)).toMatchObject(COMMUNITY_REMOVE_INFO.expected);
      expect(event(COMMUNITY_JOIN_INFO.input)?.content).toMatchObject(COMMUNITY_JOIN_INFO.expected);
      expect(event(COMMUNITY_BAD_LISTS_INFO.input)?.content).toMatchObject(COMMUNITY_BAD_LISTS_INFO.expected);
    });
    it('格式錯誤、其他類型、沒有 eventInfo 時維持一般文字', () => {
      for (const info of PLAIN_EVENT_INFOS) expect(event(info)).toMatchObject(EXPECTED_NATIVE_TEXT);
      expect(native(NATIVE_TEXT_FIELDS)).toMatchObject(EXPECTED_NATIVE_TEXT);
      expect(native(IMAGE_WITH_EVENT_INFO_FIELDS)).toMatchObject(EXPECTED_IMAGE_WITHOUT_CONTENT);
    });
  });

  it('位置：live 結構與 native _text 走同一條規則；空白 _location 視為文字', () => {
    expect(live(LIVE_LOCATION.message)).toMatchObject(LIVE_LOCATION.expected);
    expect(native(NATIVE_LOCATION.fields)?.content).toEqual(NATIVE_LOCATION.expected);
    expect(bridgeNativeEnvelope(plainEnvelope(NATIVE_PIN.fields))).toMatchObject(NATIVE_PIN.expected);
    for (const _location of BLANK_LOCATIONS) {
      expect(bridgeNativeEnvelope(plainEnvelope({ _id: BLANK_LOCATION_ID, _contentType: CONTENT_TYPE.text, _text: BLANK_LOCATION_TEXT, _location })))
        .toMatchObject(EXPECTED_TEXT_WITHOUT_CONTENT);
    }
  });

  it('回覆關係只認 relation type 3 或 REPLY', () => {
    const parent = FAKE_PARENT_MESSAGE_ID;
    expect(native({ _contentType: CONTENT_TYPE.text, _messageRelationType: REPLY_RELATION_TYPE.native, _relatedMessageId: parent })
      ?.replyToMessageId).toBe(parent);
    expect(native({ _contentType: CONTENT_TYPE.text, _messageRelationType: REPLY_RELATION_TYPE.nativeOther, _relatedMessageId: parent })
      ?.replyToMessageId).toBeNull();
    expect(live({ contentType: CONTENT_TYPE.text, messageRelationType: REPLY_RELATION_TYPE.live, relatedMessageId: parent })?.replyToMessageId)
      .toBe(parent);
    expect(live({ contentType: CONTENT_TYPE.text, messageRelationType: REPLY_RELATION_TYPE.liveNumber, relatedMessageId: NUMERIC_PARENT.input })
      ?.replyToMessageId).toBe(NUMERIC_PARENT.expected);
  });

  it('遮蔽敏感字串、限制長度、忽略格式錯誤或過大的 metadata', () => {
    expect(live({ contentType: CONTENT_TYPE.call, text: REDACTED_CALL.text })?.content).toMatchObject(REDACTED_CALL.expected);
    expect((live({ contentType: LONG_FALLBACK.contentType, text: LONG_FALLBACK.text })?.content as { fallbackText: string }).fallbackText)
      .toHaveLength(LONG_FALLBACK.expectedLength);
    expect(native({ _contentType: CONTENT_TYPE.rich, _contentMetadata: BAD_RICH_METADATA.metadata })?.content).toMatchObject(BAD_RICH_METADATA.expected);
    expect(native({ _contentType: CONTENT_TYPE.rich, _contentMetadata: metadata(OVERSIZED_ALT_TEXT.metadata) })?.content)
      .toMatchObject(OVERSIZED_ALT_TEXT.expected);
    expect(live({ contentType: CONTENT_TYPE.call, text: NUL_CALL_TEXT.text })?.content).toMatchObject(NUL_CALL_TEXT.expected);
  });

  it('sticon：剛好 16 KiB 的 metadata 可解析，超過則回傳 []', () => {
    expect(sticonRangesFromNativeEnvelope(EXACT_STICON_ENVELOPE)).toEqual(EXPECTED_EXACT_STICON_RANGES);
    expect(sticonRangesFromNativeEnvelope(OVERSIZED_STICON_ENVELOPE)).toEqual(EXPECTED_NO_STICON_RANGES);
  });

  it('跳過 dpapi 信封、其他表，以及無法轉換的 live 列', () => {
    expect(bridgeNativeEnvelope(FAKE_DPAPI_ENVELOPE)).toBeNull();
    expect(bridgeNativeEnvelope(CHAT_TABLE_ENVELOPE)).toBeNull();
    expect(bridgeNativeEnvelope(FAKE_NULL_ENVELOPE)).toBeNull();
    for (const raw of UNCONVERTIBLE_LIVE_RAWS) expect(bridgeLiveMessage({ raw })).toBeNull();
  });

  it('編輯 marker：UPDATED_TIME 或 EDITED，來自 native cell 或 raw.message', () => {
    for (const [meta, expected] of NATIVE_EDIT_MARKER_CASES) {
      expect(messageEditMarkerFromNative(plainEnvelope({ _id: FAKE_EDIT_ENVELOPE_ID, _contentMetadata: metadata(meta) }))).toEqual(expected);
    }
    expect(messageEditMarkerFromRaw({ message: { contentMetadata: RAW_EDIT_MARKER_CASE.liveMetadata },
      native: plainEnvelope({ _id: FAKE_EDIT_ENVELOPE_ID, _contentMetadata: metadata(RAW_EDIT_MARKER_CASE.nativeMetadata) }) }))
      .toEqual(RAW_EDIT_MARKER_CASE.expected);
    expect(messageEditMarkerFromNative(FAKE_DPAPI_ENVELOPE)).toEqual(NO_EDIT_MARKER);
    expect(nativeMessageText(plainEnvelope({ _id: TRIMMED_TEXT_CASE.id, _text: TRIMMED_TEXT_CASE.text }))).toBe(TRIMMED_TEXT_CASE.expected);
  });
});
