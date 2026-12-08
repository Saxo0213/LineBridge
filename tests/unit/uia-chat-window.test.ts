// T5.2 找聊天室窗：給定 LineUia 回應（假資料），斷言候選判斷與工具結果。
// - parseUiaResponseLine、parseCandidates、decideCandidates：純函式的輸入輸出。
// - createUiaClient：執行建置好的 resources/bin/LineUia.exe 的 --pure 模式（不找 LINE、不碰 UIA），斷言回應。
// - createChatWindowFinder：UiaClient 是資料介面，這裡用固定的回應表（指令 → 回應），斷言輸出；不模擬程序或時間（ASTRA_REVIEW §2.5）。
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createChatWindowFinder,
  createUiaClient,
  decideCandidates,
  parseCandidates,
  parseUiaResponseLine,
  type ChatContentExpectation,
  type ChatWindowCandidate,
  type UiaClient,
  type UiaResponse,
} from '../../src/main/uia/index.ts';
import { FAKE_CONTENT_FORMAT, FAKE_DATE_LABEL, LINE_UIA_EXE, localIso, MEASURED_VERSION, REAL_WHITELIST } from '../fixtures/uia.ts';

const NAME = 'Fake Person A';

function candidate(overrides: Partial<ChatWindowCandidate> = {}): ChatWindowCandidate {
  return { index: 0, chatName: NAME, exactName: true, isGroup: false, memberCount: null, unreadCount: null, dateLabel: null, ...overrides };
}

/** 指令 → 固定回應的 UiaClient；記下收到的指令與參數。 */
function tableClient(table: Record<string, UiaResponse>): UiaClient & { calls: Array<{ command: string; params: Record<string, unknown> }> } {
  const calls: Array<{ command: string; params: Record<string, unknown> }> = [];
  return {
    calls,
    request(command, params) {
      calls.push({ command, params });
      return Promise.resolve(table[command] ?? { ok: false, code: 'uia_test_missing' });
    },
  };
}

const CONFIG = { openTimeoutMs: 3000, pollMs: 250, verifyItemCount: 30, format: FAKE_CONTENT_FORMAT };
const signal = new AbortController().signal;

describe('parseUiaResponseLine', () => {
  it('accepts ok:true and ok:false with a uia_ code from the first non-empty line', () => {
    expect(parseUiaResponseLine('\r\n{"ok":true,"version":"1"}\r\n{"ok":false}')).toEqual({ ok: true, version: '1' });
    expect(parseUiaResponseLine('{"ok":false,"code":"uia_chat_not_found"}\n')).toEqual({ ok: false, code: 'uia_chat_not_found' });
  });

  it('rejects empty output, non-JSON, arrays, missing or malformed codes', () => {
    for (const stdout of ['', '\n\n', 'not json', '[1]', '{"ok":false}', '{"ok":false,"code":"Bad-Code"}', '{"ok":"yes"}', 'null']) {
      expect(parseUiaResponseLine(stdout)).toBeNull();
    }
  });
});

describe('parseCandidates', () => {
  it('keeps the LineUia candidate fields and nulls non-integer counts', () => {
    expect(parseCandidates([
      { index: 2, exactName: true, chatName: NAME, isGroup: true, memberCount: 3, unreadCount: 1.5, dateLabel: 'Fake date' },
      { index: 4, exactName: true, chatName: NAME, isGroup: false, itemName: `${NAME}, fake hello, ${FAKE_DATE_LABEL}` },
    ])).toEqual([
      { ...candidate({ index: 2, isGroup: true, memberCount: 3, dateLabel: 'Fake date' }), itemName: null },
      { ...candidate({ index: 4 }), itemName: `${NAME}, fake hello, ${FAKE_DATE_LABEL}` },
    ]);
  });

  it('returns null when the shape is wrong', () => {
    for (const value of [null, {}, [null], [{ index: -1, exactName: true, isGroup: false, chatName: null }],
      [{ index: 0, exactName: 'yes', isGroup: false, chatName: null }], [{ index: 0, exactName: true, isGroup: false, chatName: 5 }],
      [{ index: 0, exactName: true, isGroup: false, chatName: null, itemName: 5 }]]) {
      expect(parseCandidates(value)).toBeNull();
    }
  });
});

describe('decideCandidates', () => {
  it('opens only a single candidate whose name is certain', () => {
    expect(decideCandidates([candidate({ index: 4 })], NAME)).toEqual({ action: 'open', index: 4 });
  });

  it('rejects none, several (same-name, including uncertain ones) and one uncertain name', () => {
    expect(decideCandidates([], NAME)).toEqual({ action: 'reject', code: 'chat_window_not_found' });
    expect(decideCandidates([candidate(), candidate({ index: 1, chatName: null })], NAME))
      .toEqual({ action: 'reject', code: 'chat_window_ambiguous' });
    expect(decideCandidates([candidate({ chatName: null })], NAME)).toEqual({ action: 'reject', code: 'chat_window_name_uncertain' });
  });
});

describe('createChatWindowFinder', () => {
  const found = (candidates: unknown[]): UiaResponse => ({ ok: true, version: MEASURED_VERSION, candidates });
  const rawCandidate = { index: 3, exactName: true, chatName: NAME, isGroup: false, memberCount: null, unreadCount: null, dateLabel: null };

  it('opens the single candidate and returns window, title match and chat kind', async () => {
    const client = tableClient({
      find_chat: found([rawCandidate]),
      open_chat: { ok: true, version: MEASURED_VERSION, window: 'main', titleMatch: 'exact', chatKind: 'one_to_one' },
    });
    expect(await createChatWindowFinder(client, CONFIG).find(NAME, signal)).toEqual({
      ok: true, title: NAME, window: 'main', alreadyOpen: false, titleMatch: 'exact', chatKind: 'one_to_one', contentVerified: false,
      lineVersion: MEASURED_VERSION,
    });
    expect(client.calls).toEqual([
      { command: 'find_chat', params: { title: NAME, pollMs: 250 } },
      { command: 'open_chat', params: { title: NAME, index: 3, timeoutMs: 3000, pollMs: 250 } },
    ]);
  });

  it('treats a preexisting matching window as already open', async () => {
    const client = tableClient({
      find_chat: found([rawCandidate]),
      open_chat: { ok: false, code: 'uia_open_title_preexisting', version: MEASURED_VERSION, window: 'separate' },
    });
    expect(await createChatWindowFinder(client, CONFIG).find(NAME, signal)).toEqual({
      ok: true, title: NAME, window: 'separate', alreadyOpen: true, titleMatch: null, chatKind: null, contentVerified: false,
      lineVersion: MEASURED_VERSION,
    });
  });

  it('rejects same-name candidates with the list and does not open', async () => {
    const client = tableClient({ find_chat: found([rawCandidate, { ...rawCandidate, index: 5, isGroup: true, memberCount: 3 }]) });
    const result = await createChatWindowFinder(client, CONFIG).find(NAME, signal);
    expect(result).toMatchObject({ ok: false, code: 'chat_window_ambiguous', lineVersion: MEASURED_VERSION });
    expect(result.ok === false && result.candidates?.map((c) => c.index)).toEqual([3, 5]);
    expect(client.calls.map((c) => c.command)).toEqual(['find_chat']);
  });

  it('maps LineUia failures to chat_window codes with the lower code as cause', async () => {
    const cases: Array<[Record<string, UiaResponse>, object]> = [
      [{ find_chat: { ok: false, code: 'uia_chat_not_found' } }, { ok: false, code: 'chat_window_not_found', cause: 'uia_chat_not_found' }],
      [{ find_chat: { ok: false, code: 'uia_client_timeout' } }, { ok: false, code: 'chat_window_find_failed', cause: 'uia_client_timeout' }],
      [{ find_chat: found([{ index: 'x' }]) }, { ok: false, code: 'chat_window_bad_response', lineVersion: MEASURED_VERSION }],
      [{ find_chat: found([rawCandidate]), open_chat: { ok: false, code: 'uia_chat_kind_mismatch' } },
        { ok: false, code: 'chat_window_open_failed', cause: 'uia_chat_kind_mismatch' }],
      [{ find_chat: found([rawCandidate]), open_chat: { ok: true, window: 'main' } }, { ok: false, code: 'chat_window_bad_response' }],
    ];
    for (const [table, expected] of cases) {
      expect(await createChatWindowFinder(tableClient(table), CONFIG).find(NAME, signal)).toEqual(expected);
    }
  });
});

describe('createChatWindowFinder with message content (F3 同名聊天室)', () => {
  const item = (index: number, preview: string) => ({
    index, exactName: true, chatName: NAME, isGroup: false, memberCount: null, unreadCount: null, dateLabel: FAKE_DATE_LABEL,
    itemName: `${NAME}, ${preview}, ${FAKE_DATE_LABEL}`,
  });
  const twins: UiaResponse = { ok: true, version: MEASURED_VERSION, candidates: [item(1, 'fake hello'), item(2, 'fake bye')] };
  const opened: UiaResponse = { ok: true, version: MEASURED_VERSION, window: 'main', titleMatch: 'exact', chatKind: 'one_to_one' };
  const expectation: ChatContentExpectation = {
    target: { kind: 'text', text: 'fake hello', occurredAt: localIso(7, 26) },
    targetIsGroup: false,
    others: [{ isGroup: false, preview: { kind: 'text', text: 'fake bye', occurredAt: localIso(7, 0) } }],
    recent: [{ own: false, senderName: NAME, text: 'fake hello', occurredAt: localIso(7, 26) }],
  };
  const messages = (names: string[]): UiaResponse => ({ ok: true, version: MEASURED_VERSION, window: 'main', itemCount: names.length, names });

  it('opens the candidate whose preview matches, then checks the message list', async () => {
    const client = tableClient({ find_chat: twins, open_chat: opened, read_messages: messages([FAKE_DATE_LABEL, `${NAME}, fake hello, 上午 7:26`]) });
    expect(await createChatWindowFinder(client, CONFIG).find(NAME, signal, expectation)).toEqual({
      ok: true, title: NAME, window: 'main', alreadyOpen: false, titleMatch: 'exact', chatKind: 'one_to_one', contentVerified: true,
      lineVersion: MEASURED_VERSION,
    });
    expect(client.calls).toEqual([
      { command: 'find_chat', params: { title: NAME, pollMs: 250 } },
      { command: 'open_chat', params: { title: NAME, index: 1, timeoutMs: 3000, pollMs: 250 } },
      { command: 'read_messages', params: { title: NAME, count: 30 } },
    ]);
  });

  it('fails verification when no message in the opened chat matches', async () => {
    const client = tableClient({ find_chat: twins, open_chat: opened, read_messages: messages([`${NAME}, fake hello, 上午 7:27`]) });
    expect(await createChatWindowFinder(client, CONFIG).find(NAME, signal, expectation))
      .toEqual({ ok: false, code: 'chat_window_verify_failed', lineVersion: MEASURED_VERSION });
    const unreadable = tableClient({ find_chat: twins, open_chat: opened, read_messages: { ok: false, code: 'uia_message_list_not_found' } });
    expect(await createChatWindowFinder(unreadable, CONFIG).find(NAME, signal, expectation))
      .toEqual({ ok: false, code: 'chat_window_verify_failed', cause: 'uia_message_list_not_found' });
  });

  it('reports another same-name chat being open when the preexisting chat fails verification', async () => {
    const preexisting: UiaResponse = { ok: false, code: 'uia_open_title_preexisting', version: MEASURED_VERSION, window: 'main' };
    const other = tableClient({ find_chat: twins, open_chat: preexisting, read_messages: messages([`${NAME}, fake bye, 上午 7:00`]) });
    expect(await createChatWindowFinder(other, CONFIG).find(NAME, signal, expectation))
      .toEqual({ ok: false, code: 'chat_window_same_name_open', cause: 'uia_open_title_preexisting', lineVersion: MEASURED_VERSION });
    const target = tableClient({ find_chat: twins, open_chat: preexisting, read_messages: messages([`${NAME}, fake hello, 上午 7:26`]) });
    expect(await createChatWindowFinder(target, CONFIG).find(NAME, signal, expectation)).toEqual({
      ok: true, title: NAME, window: 'main', alreadyOpen: true, titleMatch: null, chatKind: null, contentVerified: true, lineVersion: MEASURED_VERSION,
    });
  });

  it('checks content even for a single listed candidate when the DB has other same-name chats', async () => {
    const single: UiaResponse = { ok: true, version: MEASURED_VERSION, candidates: [item(1, 'fake bye')] };
    const client = tableClient({ find_chat: single });
    const result = await createChatWindowFinder(client, CONFIG).find(NAME, signal, expectation);
    expect(result).toMatchObject({ ok: false, code: 'chat_window_content_mismatch' });
    expect(client.calls.map((c) => c.command)).toEqual(['find_chat']);
  });

  it('refuses without opening when the target is not plain text, and never returns item names', async () => {
    const client = tableClient({ find_chat: twins });
    const result = await createChatWindowFinder(client, CONFIG).find(NAME, signal, { ...expectation, target: { kind: 'unknown' } });
    expect(result).toEqual({ ok: false, code: 'chat_window_content_unverifiable', lineVersion: MEASURED_VERSION });
    expect(JSON.stringify(result)).not.toContain('fake hello');
    expect(client.calls.map((c) => c.command)).toEqual(['find_chat']);
  });
});

describe('createUiaClient with LineUia.exe --pure', () => {
  it('sends one request line and returns the response', async () => {
    expect(existsSync(LINE_UIA_EXE)).toBe(true);
    const client = createUiaClient({ exePath: LINE_UIA_EXE, whitelistPath: REAL_WHITELIST, extraArgs: ['--pure'], timeoutMs: 20_000 });
    expect(await client.request('check_version', { version: MEASURED_VERSION }, signal))
      .toEqual({ ok: true, version: MEASURED_VERSION, supported: true });
    expect(await client.request('check_version', {}, signal)).toEqual({ ok: false, code: 'uia_argument_invalid', argument: 'version' });
  });

  it('returns uia_client_spawn_failed for a missing exe and uia_client_aborted for an aborted signal', async () => {
    const missing = createUiaClient({ exePath: `${LINE_UIA_EXE}.missing`, timeoutMs: 20_000 });
    expect(await missing.request('check_version', { version: MEASURED_VERSION }, signal)).toEqual({ ok: false, code: 'uia_client_spawn_failed', cause: 'ENOENT' });
    const aborted = new AbortController();
    aborted.abort();
    expect(await missing.request('check_version', {}, aborted.signal)).toEqual({ ok: false, code: 'uia_client_aborted' });
  });
});
