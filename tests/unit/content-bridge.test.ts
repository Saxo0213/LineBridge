// 改寫自 D:\LINEJS\packages\database\src\content-bridge\index.test.ts：名稱與文字換成假資料；
// 原本用 vi.spyOn 檢查「沒呼叫 JSON.parse」的案例只保留輸入／輸出斷言。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { LINE_CONTENT_TYPE_NUMBER_BY_NAME, lineContentKind } from '../../src/shared/contracts/content-type.ts';
import { redactSensitiveText } from '../../src/shared/contracts/redaction.ts';
import {
  CONTENT_BRIDGE_RULES, MAX_METADATA_BYTES, bridgeKindFor, bridgeLiveMessage, bridgeNativeEnvelope, bridgeRuleFor, contentTypeAliases,
  isRecalledNativeEnvelope, liveChatEventMids, loadChatEventNames, messageEditMarkerFromNative, messageEditMarkerFromRaw, nativeChatEventMids,
  nativeMessageText, postNotificationSubtypeFromRaw, remapSticonRangesForDisplay, sticonRangesFromNativeEnvelope,
} from '../../src/main/db/repositories/content-bridge.ts';
import { dpapiEnvelope, plainEnvelope } from '../fixtures/external-monitor.ts';

const metadata = (value: Record<string, unknown>) => JSON.stringify(value);
const native = (fields: Record<string, string | number | null>) => bridgeNativeEnvelope(plainEnvelope({ _id: 'm1', ...fields }));
const live = (message: Record<string, unknown>, contact?: { mid: string; displayName: string | null }) =>
  bridgeLiveMessage({ raw: { revision: 1, message: { id: 'm1', ...message } }, ...(contact ? { contact } : {}) });

describe('content bridge rules', () => {
  it('只依 type-16 的 serviceType 判定記事本／相簿', () => {
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 16, contentMetadata: { serviceType: 'GB' } } })).toBe('note');
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 16, contentMetadata: { serviceType: 'AB' } } })).toBe('album');
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 16, contentMetadata: { serviceType: 'gb' } } })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 1, contentMetadata: { serviceType: 'GB' } } })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 'POSTNOTIFICATION', contentMetadata: { serviceType: 'GB' } } })).toBe('note');
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 16, contentMetadata: '{"serviceType":"GB"}' } })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ sourceDeleted: true, message: { contentType: 16, contentMetadata: { serviceType: 'GB' } } })).toBe('note');
    const nativeEnvelope = plainEnvelope({ _id: 'post', _contentType: 16, _contentMetadata: '{"serviceType":"AB"}' });
    expect(postNotificationSubtypeFromRaw({ native: nativeEnvelope })).toBe('album');
    expect(postNotificationSubtypeFromRaw({ native: plainEnvelope({ _id: 'sq', _contentType: 16, _contentMetadata: '{"serviceType":"SN"}' }) })).toBe('note');
    expect(postNotificationSubtypeFromRaw({ native: plainEnvelope({ _id: 'bad-meta', _contentType: 16, _contentMetadata: '{bad' }) })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ native: { ...nativeEnvelope, encoding: 'dpapi' } })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ contentState: 'decrypt_failed', message: { contentType: 16 }, native: nativeEnvelope })).toBeNull();
    expect(postNotificationSubtypeFromRaw({ message: { contentType: 16 },
      native: plainEnvelope({ _id: 'large', _contentType: 16, _contentMetadata: ' '.repeat(MAX_METADATA_BYTES + 1) }) })).toBeNull();
  });

  it('sticon 範圍依遮蔽後的文字重新對位，重疊的範圍丟棄', () => {
    const rawText = 'LW-ABCDEFGH (pray) @Fake https://x.test (wave) RA-token';
    const ranges = [{ start: 12, end: 18, productId: 'p', sticonId: 's', animated: false },
      { start: rawText.indexOf('(wave)'), end: rawText.indexOf('(wave)') + 6, productId: 'p2', sticonId: 's2', animated: true },
      { start: 0, end: 4, productId: 'drop', sticonId: 'overlap', animated: false }];
    expect(remapSticonRangesForDisplay(rawText, ranges)).toEqual([
      { ...ranges[0], start: 29, end: 35 },
      { ...ranges[1], start: rawText.indexOf('(wave)') + 17, end: rawText.indexOf('(wave)') + 23 },
    ]);
    expect(redactSensitiveText(rawText).text.slice(29, 35)).toBe('(pray)');
  });

  it('規則表：精確規則在前、每個來源最後一條是 * fallback', () => {
    for (const source of ['native', 'live'] as const) {
      const rules = CONTENT_BRIDGE_RULES.filter((rule) => rule.source === source);
      expect(rules.at(-1)?.contentType).toBe('*');
      expect(rules.filter((rule) => rule.contentType === '*')).toHaveLength(1);
      expect(rules.find((rule) => rule.contentType === 0)?.version).toBe(source === 'native' ? 2 : 0);
    }
    expect(bridgeRuleFor('native', 4242).contentType).toBe('*');
    expect(contentTypeAliases(15)).toEqual(['15', 'LOCATION']);
  });

  it.each([
    ['contact', { contentType: 13, metadata: { mid: `u${'a'.repeat(32)}`, displayName: 'Fake Friend' } }, { format: 1, type: 'contact', mid: `u${'a'.repeat(32)}`, displayName: 'Fake Friend' }],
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
  ] as const)('live 與 native 的 %s 列投影出相同的 content', (_name, input, expected) => {
    const meta = 'metadata' in input ? input.metadata : undefined;
    const text = 'text' in input ? input.text : null;
    const nativeResult = native({ _contentType: input.contentType, _text: text, _contentMetadata: meta ? metadata(meta) : null });
    const contact = input.contentType === 13 && meta && 'mid' in meta ? { mid: meta.mid, displayName: meta.displayName } : undefined;
    const liveResult = live({ contentType: input.contentType, text, ...(meta ? { contentMetadata: meta } : {}) }, contact);
    expect(nativeResult?.content).toEqual(expected);
    expect(liveResult?.content).toEqual(expected);
    expect(nativeResult?.version).toBe(liveResult?.version);
    expect(nativeResult?.kind).toBe(liveResult?.kind);
  });

  it('UNSENT metadata 投影成 unsent', () => {
    for (const _contentType of [0, 1, 3]) {
      expect(native({ _contentType, _text: 'fake old body', _contentMetadata: metadata({ UNSENT: true }) })?.content).toEqual({ format: 1, type: 'unsent' });
    }
    expect(native({ _contentType: 3, _contentMetadata: metadata({ UNSENT: 'true' }) })?.content).toEqual({ format: 1, type: 'unsent' });
    expect(live({ contentType: 3, contentMetadata: { UNSENT: true } })?.content).toEqual({ format: 1, type: 'unsent' });
    expect(isRecalledNativeEnvelope(plainEnvelope({ _id: 'r', _contentMetadata: metadata({ UNSENT: 'true' }) }))).toBe(true);
    expect(isRecalledNativeEnvelope(plainEnvelope({ _id: 'r', _contentMetadata: metadata({ UNSENT: false }) }))).toBe(false);
    expect(isRecalledNativeEnvelope(dpapiEnvelope('1'.repeat(64)))).toBe(false);
  });

  it('通話資訊經過驗證才投影', () => {
    expect(live({ contentType: 6, text: 'Fake rang', contentMetadata: { RESULT: 'NORMAL', DURATION: '74000', TYPE: 'A' } })?.content)
      .toEqual({ format: 1, type: 'event', nativeContentType: 6, text: 'Fake rang', call: { media: 'audio', result: 'NORMAL', durationMs: 74000 } });
    expect(native({ _contentType: 6, _contentMetadata: metadata({ RESULT: 'CANCELED', DURATION: '0', TYPE: 'A' }) })?.content)
      .toMatchObject({ call: { media: 'audio', result: 'CANCELED', durationMs: 0 } });
    expect(live({ contentType: 6, contentMetadata: { TYPE: 'V' } })?.content).toMatchObject({ call: { media: 'video', result: null, durationMs: null } });
    expect(live({ contentType: 6 })?.content).toMatchObject({ call: null });
    expect(live({ contentType: 6, contentMetadata: { RESULT: 'bad result', DURATION: '-1' } })?.content)
      .toMatchObject({ call: { media: null, result: null, durationMs: null } });
  });

  it('bridge 的 kind 對照與 lineContentKind 一致', () => {
    for (const [name, number] of Object.entries(LINE_CONTENT_TYPE_NUMBER_BY_NAME)) {
      expect(lineContentKind(name)).toBe(bridgeKindFor(number));
      expect(lineContentKind(number)).toBe(bridgeKindFor(number));
      expect(lineContentKind(String(number))).toBe(bridgeKindFor(number));
      expect(live({ contentType: name })?.kind).toBe(bridgeKindFor(number));
    }
    expect(lineContentKind('NOT_A_TYPE')).toBe('event');
    expect(bridgeKindFor(null)).toBe('event');
  });

  it('kind 對照；文字類型不投影 content', () => {
    expect(native({ _contentType: 0, _text: 'fake hello' })).toMatchObject({ kind: 'text', content: null, version: 2 });
    expect(native({ _contentType: 1 })?.kind).toBe('image');
    expect(live({ contentType: 'IMAGE' })?.kind).toBe('image');
    expect(live({ contentType: 'FLEX', contentMetadata: { ALT_TEXT: 'x' } })).toMatchObject({ kind: 'rich', content: { variant: 'flex' } });
    expect(native({ _contentType: null, _text: 'x' })).toMatchObject({ kind: 'event', content: { type: 'unsupported', nativeContentType: null } });
  });

  describe('群組系統訊息（native type 18，LOC_KEY／LOC_ARGS）', () => {
    const A = 'ua'.padEnd(33, 'a');
    const B = 'ub'.padEnd(33, 'b');
    const C = 'uc'.padEnd(33, 'c');
    const chatEvent = (locKey: string, locArgs: string, names?: Record<string, string>) =>
      bridgeNativeEnvelope(plainEnvelope({ _id: 'm18', _contentType: 18, _text: '', _eventInfo: '',
        _contentMetadata: JSON.stringify({ LOC_KEY: locKey, LOC_ARGS: locArgs, NOTIFICATION_DISABLED: 'true' }) }),
      undefined, names ? new Map(Object.entries(names)) : undefined);
    const text = (result: ReturnType<typeof chatEvent>) => (result?.content && 'text' in result.content ? result.content.text : undefined);
    const names = { [A]: '假甲', [B]: '假乙', [C]: '假丙' };

    it('四種已知 key 依 LINE 的文字產生', () => {
      expect(chatEvent('C_MI', `${A}\u001e${B}`, names)).toMatchObject({ version: 2, kind: 'event',
        content: { format: 1, type: 'event', nativeContentType: 18, text: '假甲已新增假乙至群組。' } });
      expect(text(chatEvent('C_GI', `${A}\u001e${B}`, names))).toBe('假甲已邀請假乙加入群組，等對方加入再一起聊天吧！');
      expect(text(chatEvent('C_MJ', A, names))).toBe('假甲已加入群組。');
      expect(text(chatEvent('A_MC', `${A}\u001e${B}\u001f${C}`, names))).toBe('假甲已新增假乙, 假丙至群組。');
    });
    it('沒有名稱時用「成員」', () => {
      expect(text(chatEvent('C_MI', `${A}\u001e${B}`))).toBe('成員已新增成員至群組。');
      expect(text(chatEvent('A_MC', `${A}\u001e${B}\u001f${C}`, { [A]: '  ', [B]: '假乙' }))).toBe('成員已新增假乙, 成員至群組。');
    });
    it('未知 key 與格式錯誤的參數維持無文字', () => {
      const plain = { format: 1, type: 'event', nativeContentType: 18, text: null };
      expect(chatEvent('SOMETHING_ELSE', `${A}\u001e${B}`, names)?.content).toEqual(plain);
      for (const bad of ['', 'not-a-mid', `${A}\u001e`, `${A}\u001e${B}\u001e${C}`, `${A}\u001e${B}\u001fbad`, `${A}\u001f${B}`]) {
        expect(chatEvent('C_MI', bad, names)?.content, JSON.stringify(bad)).toEqual(plain);
      }
      expect(chatEvent('C_MJ', `${A}\u001e${B}`, names)?.content).toEqual(plain);
    });
    it('列出事件依賴的 MID，actor 在前', () => {
      const envelope = (key: string, args: string) => plainEnvelope({ _id: 'm18', _contentType: 18, _contentMetadata: JSON.stringify({ LOC_KEY: key, LOC_ARGS: args }) });
      expect(nativeChatEventMids(envelope('A_MC', `${A}\u001e${B}\u001f${C}`))).toEqual([A, B, C]);
      expect(nativeChatEventMids(envelope('UNKNOWN', A))).toEqual([]);
      expect(liveChatEventMids({ message: { contentType: 18, contentMetadata: { LOC_KEY: 'C_MI', LOC_ARGS: `${A}\u001e${B}` } } })).toEqual([A, B]);
    });
    it('loadChatEventNames：社群只用成員名稱，其他依 nickname → display name → 成員名稱', () => {
      const db = openDatabase(':memory:');
      migrate(db);
      db.prepare(`INSERT INTO conversations (chat_type, chat_id) VALUES ('group', 'cfake-group'), ('community', 'mfake-community')`).run();
      db.prepare(`INSERT INTO line_contacts (mid, display_name, nickname) VALUES (?, 'Fake Display A', 'Fake Nick A'), (?, 'Fake Display B', NULL)`).run(A, B);
      db.prepare(`INSERT INTO conversation_members (chat_type, chat_id, member_id, display_name) VALUES
        ('group', 'cfake-group', ?, 'Fake Member C'), ('community', 'mfake-community', ?, 'Fake Community A')`).run(C, A);
      expect(Object.fromEntries(loadChatEventNames(db, 'group', 'cfake-group', [A, B, C, A])))
        .toEqual({ [A]: 'Fake Nick A', [B]: 'Fake Display B', [C]: 'Fake Member C' });
      expect(Object.fromEntries(loadChatEventNames(db, 'community', 'mfake-community', [A, B]))).toEqual({ [A]: 'Fake Community A' });
      expect(loadChatEventNames(db, 'group', 'cfake-group', []).size).toBe(0);
    });
  });

  describe('社群成員移除／加入（native type 0，_eventInfo type 15／14）', () => {
    const event = (info: unknown) =>
      native({ _contentType: 0, _text: '', _contentMetadata: '', _eventInfo: typeof info === 'string' ? info : JSON.stringify(info) });
    const A = 'ua'.padEnd(33, 'a');
    const B = 'ub'.padEnd(33, 'b');
    it('移除與加入投影成 event', () => {
      expect(event({ type: 15, fromId: A, midList: [B], displayNameMap: { [A]: '假甲', [B]: '假乙' }, param: '' }))
        .toMatchObject({ kind: 'event', version: 2, content: { format: 1, type: 'event', nativeContentType: 0, text: '假甲已將假乙強制退出社群。' } });
      expect(event({ type: 14, fromId: A, midList: [], displayNameMap: { [A]: 'Fake Zoom' }, param: '' })?.content).toMatchObject({ text: 'Fake Zoom加入聊天' });
      expect(event({ type: 15, fromId: A, midList: 'bad', displayNameMap: 'bad' })?.content).toMatchObject({ text: '成員已將成員強制退出社群。' });
    });
    it('格式錯誤、其他類型、沒有 eventInfo 時維持一般文字', () => {
      const plain = { kind: 'text', content: null, version: 2 };
      expect(event('{not json')).toMatchObject(plain);
      expect(event({ type: 14, fromId: A, midList: [B], displayNameMap: { [A]: '假甲' } })).toMatchObject(plain);
      expect(event({ type: 24, fromId: A, midList: [], displayNameMap: {}, param: '' })).toMatchObject(plain);
      expect(native({ _contentType: 0, _text: 'fake hello' })).toMatchObject(plain);
      expect(native({ _contentType: 1, _eventInfo: JSON.stringify({ type: 15, fromId: A, midList: [B] }) })).toMatchObject({ kind: 'image', content: null });
    });
  });

  it('位置：live 結構與 native _text 走同一條規則；空白 _location 視為文字', () => {
    expect(live({ contentType: 15, location: { title: 'Fake place', address: 'Fake street', latitude: 25.03, longitude: 121.5 } }))
      .toMatchObject({ kind: 'location', content: { type: 'location', title: 'Fake place', address: 'Fake street', latitude: 25.03, longitude: 121.5 } });
    expect(native({ _contentType: 15, _text: 'Fake native place' })?.content)
      .toEqual({ format: 1, type: 'location', title: 'Fake native place', address: null, latitude: null, longitude: null });
    expect(bridgeNativeEnvelope(plainEnvelope({ _id: 'm2', _contentType: 0, _text: 'Fake pin', _location: Buffer.from([1, 2, 3]) })))
      .toMatchObject({ kind: 'location', content: { type: 'location', title: 'Fake pin' } });
    for (const _location of ['', '   ', null, Buffer.alloc(0)]) {
      expect(bridgeNativeEnvelope(plainEnvelope({ _id: 'm3', _contentType: 0, _text: 'fake text', _location }))).toMatchObject({ kind: 'text', content: null });
    }
  });

  it('回覆關係只認 relation type 3 或 REPLY', () => {
    expect(native({ _contentType: 0, _messageRelationType: 3, _relatedMessageId: 'parent' })?.replyToMessageId).toBe('parent');
    expect(native({ _contentType: 0, _messageRelationType: 1, _relatedMessageId: 'parent' })?.replyToMessageId).toBeNull();
    expect(live({ contentType: 0, messageRelationType: 'REPLY', relatedMessageId: 'parent' })?.replyToMessageId).toBe('parent');
    expect(live({ contentType: 0, messageRelationType: 3, relatedMessageId: 77 })?.replyToMessageId).toBe('77');
  });

  it('遮蔽敏感字串、限制長度、忽略格式錯誤或過大的 metadata', () => {
    expect(live({ contentType: 6, text: 'code LW-ABCDEFGH' })?.content).toMatchObject({ text: 'code [REDACTED_VERIFICATION_CODE]' });
    expect((live({ contentType: 42, text: 'x'.repeat(9000) })?.content as { fallbackText: string }).fallbackText).toHaveLength(4096);
    expect(native({ _contentType: 17, _contentMetadata: '{not-json' })?.content).toMatchObject({ type: 'rich', altText: null });
    expect(native({ _contentType: 17, _contentMetadata: metadata({ ALT_TEXT: 'a'.repeat(20_000) }) })?.content).toMatchObject({ altText: null });
    expect(live({ contentType: 6, text: 'a\0b' })?.content).toMatchObject({ text: 'a�b' });
  });

  it('sticon：剛好 16 KiB 的 metadata 可解析，超過則回傳 []', () => {
    const exactMetadata = () => {
      const base = { REPLACE: JSON.stringify({ sticon: { resources: [
        { S: 0, E: 6, resourceType: 'ANIMATION', version: 1, sticonId: '004', productId: '0123456789abcdef01234567' },
      ] } }) };
      const unpadded = JSON.stringify({ ...base, padding: '' });
      return JSON.stringify({ ...base, padding: 'x'.repeat(16_384 - Buffer.byteLength(unpadded, 'utf8')) });
    };
    expect(sticonRangesFromNativeEnvelope(plainEnvelope({ _id: 'exact', _text: '(pray)', _contentMetadata: exactMetadata() })))
      .toEqual([{ start: 0, end: 6, productId: '0123456789abcdef01234567', sticonId: '004', animated: true }]);
    expect(sticonRangesFromNativeEnvelope(plainEnvelope({ _id: 'large', _text: 'x', _contentMetadata: ' '.repeat(16 * 1024 + 1) }))).toEqual([]);
  });

  it('跳過 dpapi 信封、其他表，以及無法轉換的 live 列', () => {
    expect(bridgeNativeEnvelope(dpapiEnvelope('1'.repeat(64)))).toBeNull();
    expect(bridgeNativeEnvelope({ ...plainEnvelope({ _id: 'c1' }), table: '_chat' })).toBeNull();
    expect(bridgeNativeEnvelope(null)).toBeNull();
    expect(bridgeLiveMessage({ raw: { contentState: 'decrypt_failed', message: { contentType: 6 } } })).toBeNull();
    expect(bridgeLiveMessage({ raw: {} })).toBeNull();
  });

  it('編輯 marker：UPDATED_TIME 或 EDITED，來自 native cell 或 raw.message', () => {
    expect(messageEditMarkerFromNative(plainEnvelope({ _id: 'e', _contentMetadata: metadata({ UPDATED_TIME: '1767225600000' }) })))
      .toEqual({ edited: true, updatedTime: 1767225600000 });
    expect(messageEditMarkerFromNative(plainEnvelope({ _id: 'e', _contentMetadata: metadata({ EDITED: 'true' }) }))).toEqual({ edited: true, updatedTime: null });
    expect(messageEditMarkerFromNative(plainEnvelope({ _id: 'e', _contentMetadata: metadata({ UPDATED_TIME: '0' }) }))).toEqual({ edited: false, updatedTime: null });
    expect(messageEditMarkerFromRaw({ message: { contentMetadata: { UPDATED_TIME: 5 } },
      native: plainEnvelope({ _id: 'e', _contentMetadata: metadata({ UPDATED_TIME: '9' }) }) })).toEqual({ edited: true, updatedTime: 9 });
    expect(messageEditMarkerFromNative(dpapiEnvelope('1'.repeat(64)))).toEqual({ edited: false, updatedTime: null });
    expect(nativeMessageText(plainEnvelope({ _id: 't', _text: '  fake body  ' }))).toBe('fake body');
  });
});
