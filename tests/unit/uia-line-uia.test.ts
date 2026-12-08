// T5.1 LineUia.exe 的 JSON 契約：給定請求行（假資料），斷言回應行。
// 執行建置好的 resources/bin/LineUia.exe（npm run build:native）。--pure 模式只跑純函式（請求解析、
// 清單項目 Name 解析、標題比對、版本白名單判斷），不找 LINE 程序、不碰 UIA。
// 一般模式只送「參數或指令不對」的請求：這些在找 LINE 之前就回應，不會讀取 LINE（ASTRA_REVIEW §2.5）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHAT_ITEM_CASES,
  CHAT_KIND_CASES,
  EXPECTED_NOT_OWN_SUFFIX_RESPONSES,
  EXPECTED_OWN_SUFFIX_RESPONSES,
  EXPECTED_WHITELIST_INVALID_RESPONSES,
  LINE_UIA_EXE,
  MEASURED_VERSION,
  NOT_OWN_MESSAGE_SUFFIXES,
  OTHER_VERSION_WHITELIST,
  OWN_MESSAGE_SUFFIXES,
  invalidNameWhitelists,
  REAL_WHITELIST,
  TITLE_CASES,
  UIA_ERROR_CODES,
  UNKNOWN_VERSION,
} from '../fixtures/uia.ts';
import { FAKE_MEDIA_MESSAGES, IMAGE_DRAFT_VALUE } from '../fixtures/send-file.ts';

type Response = Record<string, unknown>;

function run(lines: string[], args: string[]): { status: number | null; responses: Response[] } {
  const result = spawnSync(LINE_UIA_EXE, args, { input: lines.join('\n') + '\n', encoding: 'utf8', timeout: 20_000 });
  const responses = result.stdout
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Response);
  return { status: result.status, responses };
}

function pure(requests: (object | string)[], whitelist = REAL_WHITELIST): Response[] {
  const lines = requests.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)));
  const { status, responses } = run(lines, ['--pure', '--whitelist', whitelist]);
  expect(status).toBe(0);
  return responses;
}

let scratch = '';
let invalidWhitelist = '';

beforeAll(() => {
  if (!existsSync(LINE_UIA_EXE)) throw new Error(`LineUia.exe not built: run npm run build:native (${LINE_UIA_EXE})`);
  scratch = mkdtempSync(join(tmpdir(), 'linebridge-uia-'));
  invalidWhitelist = join(scratch, 'invalid-whitelist.json');
  writeFileSync(invalidWhitelist, JSON.stringify({ schema: 1, processName: 'LINE', versions: { [MEASURED_VERSION]: { mainWindowClass: 'AllInOneWindow' } } }));
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

describe('version whitelist decision', () => {
  it('accepts the measured LINE version listed in the real whitelist', () => {
    expect(pure([{ command: 'check_version', version: MEASURED_VERSION }])).toEqual([
      { ok: true, version: MEASURED_VERSION, supported: true },
    ]);
  });

  it('refuses an unknown version and returns the version information', () => {
    expect(pure([{ command: 'check_version', version: UNKNOWN_VERSION }])).toEqual([
      { ok: false, code: 'uia_version_unsupported', version: UNKNOWN_VERSION, supportedVersions: [MEASURED_VERSION] },
    ]);
  });

  it('refuses the measured version when the whitelist does not list it', () => {
    expect(pure([{ command: 'check_version', version: MEASURED_VERSION }], OTHER_VERSION_WHITELIST)).toEqual([
      { ok: false, code: 'uia_version_unsupported', version: MEASURED_VERSION, supportedVersions: ['99.0.0.1'] },
    ]);
  });

  it('parsing and title matching also refuse an unknown version', () => {
    const responses = pure([
      { command: 'parse_chat_item', version: UNKNOWN_VERSION, title: 'Fake Person A', name: 'Fake Person A' },
      { command: 'match_title', version: UNKNOWN_VERSION, current: 'Fake Person A', expected: 'Fake Person A' },
    ]);
    expect(responses.map((r) => r.code)).toEqual(['uia_version_unsupported', 'uia_version_unsupported']);
  });

  it('reports an unreadable or invalid whitelist with its code', () => {
    const request = { command: 'check_version', version: MEASURED_VERSION };
    expect(pure([request], join(scratch, 'missing.json'))).toEqual([{ ok: false, code: 'uia_whitelist_unreadable' }]);
    expect(pure([request], invalidWhitelist)).toEqual([{ ok: false, code: 'uia_whitelist_invalid' }]);
  });

  // T8.2：Name 清單（各語言）不合格時整份白名單不能用。
  it.each(invalidNameWhitelists(readFileSync(REAL_WHITELIST, 'utf8')))('refuses a whitelist with %s', (label, json) => {
    const file = join(scratch, `invalid-names-${label.replace(/\W+/g, '-')}.json`);
    writeFileSync(file, json);
    expect(pure([{ command: 'check_version', version: MEASURED_VERSION }], file)).toEqual(EXPECTED_WHITELIST_INVALID_RESPONSES);
  });
});

describe('LINE process version decision', () => {
  it('returns the shared version when every LINE process has the same readable version', () => {
    expect(pure([{ command: 'decide_line', versions: [MEASURED_VERSION, MEASURED_VERSION] }])).toEqual([
      { ok: true, version: MEASURED_VERSION },
    ]);
  });

  it('refuses when any LINE process version is unreadable, even if the others are whitelisted', () => {
    const responses = pure([
      { command: 'decide_line', versions: [MEASURED_VERSION, null] },
      { command: 'decide_line', versions: [null] },
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_line_version_unreadable' },
      { ok: false, code: 'uia_line_version_unreadable' },
    ]);
  });

  it('refuses different versions and lists them', () => {
    expect(pure([{ command: 'decide_line', versions: [UNKNOWN_VERSION, MEASURED_VERSION] }])).toEqual([
      { ok: false, code: 'uia_line_version_ambiguous', versions: [MEASURED_VERSION, UNKNOWN_VERSION].sort() },
    ]);
  });

  it('reports no LINE process, and rejects a malformed versions list', () => {
    const responses = pure([
      { command: 'decide_line', versions: [] },
      { command: 'decide_line' },
      { command: 'decide_line', versions: [1] },
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_line_not_running' },
      { ok: false, code: 'uia_argument_invalid', argument: 'versions' },
      { ok: false, code: 'uia_argument_invalid', argument: 'versions' },
    ]);
  });
});

describe('chat list item name parsing', () => {
  for (const c of CHAT_ITEM_CASES) {
    it(c.label, () => {
      expect(pure([{ command: 'parse_chat_item', version: MEASURED_VERSION, title: c.title, name: c.name }])).toEqual([
        { ok: true, ...c.expected },
      ]);
    });
  }
});

describe('current title matching', () => {
  it('matches exact titles and group titles with an N人 suffix only', () => {
    const responses = pure(
      TITLE_CASES.map((c) => ({ command: 'match_title', version: MEASURED_VERSION, current: c.current, expected: c.expected })),
    );
    expect(responses).toEqual(TITLE_CASES.map((c) => ({ ok: true, match: c.match })));
  });
});

describe('chat kind from the title bar call button', () => {
  it('maps the call button name to one_to_one, group or unknown', () => {
    const responses = pure(CHAT_KIND_CASES.map((c) => ({ command: 'chat_kind', version: MEASURED_VERSION, name: c.name })));
    expect(responses).toEqual(CHAT_KIND_CASES.map((c) => ({ ok: true, chatKind: c.chatKind })));
  });

  it('refuses an unknown version and a missing name', () => {
    const responses = pure([
      { command: 'chat_kind', version: UNKNOWN_VERSION, name: '撥號' },
      { command: 'chat_kind', version: MEASURED_VERSION },
    ]);
    expect(responses.map((r) => r.code)).toEqual(['uia_version_unsupported', 'uia_argument_invalid']);
  });
});

describe('open_chat decision before Invoke over the already open chats', () => {
  const before = (matches: string[]) => ({
    command: 'decide_before_open',
    opened: matches.map((match) => ({ match, chatKind: 'unknown' })),
  });

  it('allows Invoke when no chat is open or none matches', () => {
    expect(pure([before([]), before(['none', 'none'])])).toEqual([
      { ok: true, preexisting: null },
      { ok: true, preexisting: null },
    ]);
  });

  it('reports the already open chat whose title matches', () => {
    expect(pure([before(['none', 'exact']), before(['group_suffix'])])).toEqual([
      { ok: true, preexisting: 1 },
      { ok: true, preexisting: 0 },
    ]);
  });

  it('refuses when an open chat title is unreadable, since it cannot be ruled out', () => {
    expect(pure([before(['none', 'unknown'])])).toEqual([{ ok: false, code: 'uia_open_title_unknown' }]);
  });
});

describe('open_chat decision over the open chats whose title matches', () => {
  const decide = (opened: { match: string; chatKind: string }[]) => ({ command: 'decide_opened', opened });

  it('accepts a single exact match whatever the chat kind, and a group suffix only for a group', () => {
    const responses = pure([
      decide([{ match: 'exact', chatKind: 'one_to_one' }]),
      decide([{ match: 'exact', chatKind: 'unknown' }]),
      decide([{ match: 'group_suffix', chatKind: 'group' }]),
    ]);
    expect(responses).toEqual([
      { ok: true, chosen: 0 },
      { ok: true, chosen: 0 },
      { ok: true, chosen: 0 },
    ]);
  });

  it('waits when nothing matches yet or the group call button is not shown yet', () => {
    const responses = pure([decide([]), decide([{ match: 'group_suffix', chatKind: 'unknown' }])]);
    expect(responses).toEqual([
      { ok: true, chosen: null },
      { ok: true, chosen: null },
    ]);
  });

  it('refuses a 1:1 whose name ends with an N人 field', () => {
    expect(pure([decide([{ match: 'group_suffix', chatKind: 'one_to_one' }])])).toEqual([
      { ok: false, code: 'uia_chat_kind_mismatch' },
    ]);
  });

  it('refuses when more than one open chat matches, so another window cannot stand in for the candidate', () => {
    const responses = pure([
      decide([
        { match: 'group_suffix', chatKind: 'group' },
        { match: 'group_suffix', chatKind: 'one_to_one' },
      ]),
      decide([
        { match: 'exact', chatKind: 'one_to_one' },
        { match: 'exact', chatKind: 'one_to_one' },
      ]),
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_open_title_ambiguous', matched: 2 },
      { ok: false, code: 'uia_open_title_ambiguous', matched: 2 },
    ]);
  });

  it('ignores open chats that do not match, and does not decide while any open chat title is unreadable', () => {
    const responses = pure([
      decide([
        { match: 'none', chatKind: 'group' },
        { match: 'exact', chatKind: 'one_to_one' },
      ]),
      decide([
        { match: 'group_suffix', chatKind: 'group' },
        { match: 'unknown', chatKind: 'unknown' },
      ]),
    ]);
    expect(responses).toEqual([
      { ok: true, chosen: 1 },
      { ok: true, chosen: null },
    ]);
  });

  it('rejects a malformed opened list', () => {
    const responses = pure([{ command: 'decide_opened' }, decide([{ match: 'bogus', chatKind: 'group' }])]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_argument_invalid', argument: 'opened' },
      { ok: false, code: 'uia_argument_invalid', argument: 'opened' },
    ]);
  });
});

describe('send result decision for one poll of the input box and the message list', () => {
  const text = '測試訊息 Fake text';
  const base = { command: 'decide_send_result', version: MEASURED_VERSION, text, beforeCount: 3, beforeLast: 'Fake Person A, 早安, 上午 9:00' };
  const poll = (fields: object) => ({ ...base, ...fields });

  /** 送鍵前的最後一項移到倒數第二項（在最後新增了一項）。 */
  const appended = { afterPrev: base.beforeLast };

  it('reports sent when the input is empty and my text was appended as the last item', () => {
    const responses = pure([
      poll({ value: '', afterCount: 4, ...appended, afterLast: `${text}, 上午 9:01`, timedOut: false }),
      poll({ value: '', afterCount: 4, ...appended, afterLast: `${text}, 下午 12:01, 已讀`, timedOut: false }),
      poll({ value: '', beforeCount: 0, beforeLast: null, afterCount: 1, afterPrev: null, afterLast: `${text}, 上午 9:01`, timedOut: false }),
    ]);
    expect(responses).toEqual(Array.from({ length: 3 }, () => ({ ok: true, result: 'sent' })));
  });

  // T8.2：英、日、韓文介面的時間欄與已讀欄。
  it('reports sent for my message with the time and read labels of every UI language', () => {
    const responses = pure(OWN_MESSAGE_SUFFIXES.map((suffix) =>
      poll({ value: '', afterCount: 4, ...appended, afterLast: `${text}, ${suffix}`, timedOut: false })));
    expect(responses).toEqual(EXPECTED_OWN_SUFFIX_RESPONSES);
  });

  it('does not take other suffixes as a time or read label', () => {
    const responses = pure(NOT_OWN_MESSAGE_SUFFIXES.map((suffix) =>
      poll({ value: '', afterCount: 4, ...appended, afterLast: `${text}, ${suffix}`, timedOut: true })));
    expect(responses).toEqual(EXPECTED_NOT_OWN_SUFFIX_RESPONSES);
  });

  it('does not take an incoming message that starts with the text as mine', () => {
    const responses = pure([
      poll({ text: 'Fake Sender', value: '', afterCount: 4, ...appended, afterLast: 'Fake Sender, Incoming message, 上午 9:01', timedOut: true }),
      poll({ value: '', afterCount: 4, ...appended, afterLast: `${text}, 不是時間`, timedOut: true }),
    ]);
    expect(responses).toEqual([{ ok: true, result: 'unknown' }, { ok: true, result: 'unknown' }]);
  });

  it('does not take a shrunk, scrolled or same-length list as a new item', () => {
    const responses = pure([
      poll({ value: '', afterCount: 2, afterPrev: 'Fake Person A, 更早, 上午 8:00', afterLast: `${text}, 上午 8:30`, timedOut: true }),
      poll({ value: '', afterCount: 3, afterPrev: 'Fake Person A, 更早, 上午 8:00', afterLast: `${text}, 上午 8:30`, timedOut: true }),
      // 等長清單往下捲一格：[A, B, C] → [B, C, D]，D 是以前傳過的同一段文字（第 2 輪審查 P1-3 的重現資料）。
      poll({ value: '', afterCount: 3, ...appended, afterLast: `${text}, 上午 9:01`, timedOut: true }),
      poll({ value: '', afterCount: 5, ...appended, afterLast: `${text}, 上午 9:01`, timedOut: true }),
    ]);
    expect(responses).toEqual(Array.from({ length: 4 }, () => ({ ok: true, result: 'unknown' })));
  });

  it('keeps polling before the time limit while the result is not clear', () => {
    const responses = pure([
      poll({ value: text, afterCount: 3, afterLast: base.beforeLast, timedOut: false }),
      poll({ value: '', afterCount: 3, afterLast: base.beforeLast, timedOut: false }),
      poll({ value: '', afterCount: 4, ...appended, afterLast: 'Fake Person A, 另一則, 上午 9:01', timedOut: false }),
      poll({ value: null, afterCount: null, afterLast: null, timedOut: false }),
    ]);
    expect(responses).toEqual(Array.from({ length: 4 }, () => ({ ok: true, result: null })));
  });

  it('reports failed at the time limit when the input still holds the text', () => {
    expect(pure([poll({ value: text, afterCount: 3, afterLast: base.beforeLast, timedOut: true })])).toEqual([{ ok: true, result: 'failed' }]);
  });

  it('reports unknown at the time limit for any other state, and never sent when the list did not change', () => {
    const responses = pure([
      poll({ value: '', afterCount: 3, afterLast: base.beforeLast, timedOut: true }),
      poll({ value: 'someone typed', afterCount: 4, ...appended, afterLast: `${text}, 上午 9:01`, timedOut: true }),
      poll({ value: null, afterCount: null, afterLast: null, timedOut: true }),
      poll({ value: '', afterCount: 3, beforeLast: `${text}, 上午 9:01`, afterPrev: `${text}, 上午 9:01`, afterLast: `${text}, 上午 9:01`, timedOut: true }),
    ]);
    expect(responses).toEqual(Array.from({ length: 4 }, () => ({ ok: true, result: 'unknown' })));
  });

  it('rejects a text with a line break and a missing timedOut flag', () => {
    const responses = pure([
      poll({ text: 'line 1\nline 2', value: '', afterCount: 3, timedOut: false }),
      poll({ value: '', afterCount: 3 }),
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_argument_invalid', argument: 'text' },
      { ok: false, code: 'uia_argument_invalid', argument: 'timedOut' },
    ]);
  });
});

describe('image and file result decision for one poll (T6.3)', () => {
  const { older, failedFile, mine, eight } = FAKE_MEDIA_MESSAGES;
  // 尾端長度一律是 min(項目數, 8)（第 2 輪審查 P2）。
  const base = { command: 'decide_media_result', version: MEASURED_VERSION, beforeCount: 1, beforeTail: [older] };
  const appended = { afterCount: 2, afterTail: [older, mine] };
  const poll = (fields: object) => ({ ...base, alertSeen: false, watchDone: false, timedOut: false, ...fields });
  const imageDraft = IMAGE_DRAFT_VALUE;

  it('reports sent only after the alert watch time, when the input is empty and one item was appended', () => {
    const responses = pure([
      poll({ media: 'file', value: '', ...appended }),
      poll({ media: 'file', value: '', ...appended, watchDone: true }),
      poll({ media: 'image', value: '', ...appended, watchDone: true }),
      poll({ media: 'image', value: '', beforeCount: 0, beforeTail: [], afterCount: 1, afterTail: [mine], watchDone: true }),
      poll({ media: 'image', value: '', beforeCount: 30, beforeTail: eight, afterCount: 31, afterTail: [...eight, mine], watchDone: true }),
    ]);
    expect(responses).toEqual([{ ok: true, result: null }, ...Array.from({ length: 4 }, () => ({ ok: true, result: 'sent' }))]);
  });

  it('takes an item inserted before failed items that stay at the end of the list as sent (T6.3 real test)', () => {
    const responses = pure([
      poll({ media: 'image', value: '', beforeCount: 2, beforeTail: [older, failedFile], afterCount: 3, afterTail: [older, mine, failedFile],
        watchDone: true }),
      poll({ media: 'file', value: '', beforeCount: 3, beforeTail: [older, failedFile, failedFile], afterCount: 4,
        afterTail: [older, mine, failedFile, failedFile], watchDone: true }),
      poll({ media: 'file', value: '', beforeCount: 30, beforeTail: [...eight.slice(1), failedFile], afterCount: 31,
        afterTail: [...eight.slice(1), mine, failedFile], watchDone: true }),
    ]);
    expect(responses).toEqual(Array.from({ length: 3 }, () => ({ ok: true, result: 'sent' })));
  });

  it('does not take a scrolled, replaced, older-loaded or two-item change as one inserted item', () => {
    const two = { beforeCount: 2, beforeTail: [older, failedFile], timedOut: true, watchDone: true, media: 'file', value: '' };
    const responses = pure([
      poll({ ...two, afterCount: 3, afterTail: [failedFile, mine, older] }),
      poll({ ...two, afterCount: 2, afterTail: [failedFile, mine] }),
      poll({ ...two, afterCount: 4, afterTail: [older, mine, failedFile] }),
      poll({ ...two, afterCount: 3, afterTail: [mine, FAKE_MEDIA_MESSAGES.other, failedFile] }),
      // 往上捲動載入一則舊訊息：新的一項在最前面，和插入無法區分，不算（第 2 輪審查 P1）。
      poll({ ...two, afterCount: 3, afterTail: [FAKE_MEDIA_MESSAGES.olderLoaded, older, failedFile] }),
      poll({ ...two, beforeCount: 30, beforeTail: eight, afterCount: 31, afterTail: [FAKE_MEDIA_MESSAGES.olderLoaded, ...eight] }),
    ]);
    expect(responses).toEqual(Array.from({ length: 6 }, () => ({ ok: true, result: 'unknown' })));
  });

  it('does not take an incomplete snapshot (tail shorter than the list) as a match', () => {
    const responses = pure([
      poll({ media: 'file', value: '', beforeCount: 3, beforeTail: [], afterCount: 4, afterTail: [FAKE_MEDIA_MESSAGES.replaced], timedOut: true, watchDone: true }),
      poll({ media: 'file', value: '', beforeCount: 3, beforeTail: [older], afterCount: 4, afterTail: [older, mine], timedOut: true, watchDone: true }),
    ]);
    expect(responses).toEqual([{ ok: true, result: 'unknown' }, { ok: true, result: 'unknown' }]);
  });

  it('reports failed as soon as a LINE alert was seen, even when an item was appended (oversize leaves a failed item)', () => {
    expect(pure([poll({ media: 'file', value: '', ...appended, alertSeen: true })])).toEqual([{ ok: true, result: 'failed' }]);
  });

  it('reports failed at the time limit only for an image draft still in the input, and unknown otherwise', () => {
    const responses = pure([
      poll({ media: 'image', value: imageDraft, afterCount: 1, afterTail: [older], timedOut: true, watchDone: true }),
      poll({ media: 'file', value: imageDraft, afterCount: 1, afterTail: [older], timedOut: true, watchDone: true }),
      poll({ media: 'file', value: '', afterCount: 1, afterTail: [older], timedOut: true, watchDone: true }),
      poll({ media: 'image', value: null, afterCount: null, timedOut: true, watchDone: true }),
    ]);
    expect(responses).toEqual([
      { ok: true, result: 'failed' }, { ok: true, result: 'unknown' }, { ok: true, result: 'unknown' }, { ok: true, result: 'unknown' },
    ]);
  });

  it('rejects a missing or unknown media, a bad tail and missing flags', () => {
    const responses = pure([
      poll({ value: '', ...appended }),
      poll({ media: 'video', value: '', ...appended }),
      poll({ media: 'file', value: '', ...appended, beforeTail: [1] }),
      poll({ media: 'file', value: '', ...appended, beforeTail: Array.from({ length: 9 }, () => older) }),
      poll({ media: 'file', value: '', afterCount: 4 }),
      { ...base, media: 'file', value: '', ...appended, alertSeen: false, timedOut: false },
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_argument_invalid', argument: 'media' },
      { ok: false, code: 'uia_argument_invalid', argument: 'media' },
      { ok: false, code: 'uia_argument_invalid', argument: 'beforeTail' },
      { ok: false, code: 'uia_argument_invalid', argument: 'beforeTail' },
      { ok: false, code: 'uia_argument_invalid', argument: 'afterTail' },
      { ok: false, code: 'uia_argument_invalid', argument: 'watchDone' },
    ]);
  });
});

describe('request and response contract', () => {
  it('answers one JSON line per non-blank request and echoes the id', () => {
    const responses = pure([
      { id: 7, command: 'check_version', version: MEASURED_VERSION },
      '',
      { id: 'req-a', command: 'check_version', version: MEASURED_VERSION },
    ]);
    expect(responses).toEqual([
      { id: 7, ok: true, version: MEASURED_VERSION, supported: true },
      { id: 'req-a', ok: true, version: MEASURED_VERSION, supported: true },
    ]);
  });

  it('rejects malformed requests with uia_request_invalid', () => {
    const responses = pure(['not json', '[1,2]', '{"version":"x"}', '{"id":{},"command":"error_codes"}', '{"command":""}']);
    expect(responses).toEqual(Array.from({ length: 5 }, () => ({ ok: false, code: 'uia_request_invalid' })));
  });

  it('rejects unknown commands, and UIA commands in pure mode', () => {
    const responses = pure([{ command: 'send_text' }, { command: 'version' }, { command: 'find_chat', title: 'Fake Person A' }]);
    expect(responses.map((r) => r.code)).toEqual(['uia_command_unknown', 'uia_command_unknown', 'uia_command_unknown']);
  });

  it('names the missing or invalid argument', () => {
    const responses = pure([
      { command: 'check_version' },
      { command: 'parse_chat_item', version: MEASURED_VERSION, name: 'Fake Person A' },
      { command: 'match_title', version: MEASURED_VERSION, current: 'Fake Person A', expected: '   ' },
    ]);
    expect(responses).toEqual([
      { ok: false, code: 'uia_argument_invalid', argument: 'version' },
      { ok: false, code: 'uia_argument_invalid', argument: 'title' },
      { ok: false, code: 'uia_argument_invalid', argument: 'expected' },
    ]);
  });

  it('lists every documented error code', () => {
    expect(pure([{ command: 'error_codes' }])).toEqual([{ ok: true, codes: UIA_ERROR_CODES }]);
  });

  it('rejects an unknown startup argument with one JSON line and exit code 2', () => {
    const { status, responses } = run([], ['--unknown']);
    expect(status).toBe(2);
    expect(responses).toEqual([{ ok: false, code: 'uia_argument_invalid' }]);
  });
});

describe('UIA commands: checks that answer before LINE is looked up', () => {
  it('validates arguments before touching LINE', () => {
    const { status, responses } = run(
      [
        JSON.stringify({ command: 'find_chat' }),
        JSON.stringify({ command: 'open_chat', title: 'Fake Person A' }),
        JSON.stringify({ command: 'open_chat', title: 'Fake Person A', index: -1 }),
        JSON.stringify({ command: 'open_chat', title: 'Fake Person A', index: 1.5 }),
        JSON.stringify({ command: 'open_chat', title: 'Fake Person A', index: 0, timeoutMs: 60_000 }),
        JSON.stringify({ command: 'read_messages' }),
        JSON.stringify({ command: 'read_messages', title: 'Fake Person A', count: 0 }),
        JSON.stringify({ command: 'read_messages', title: 'Fake Person A', count: 201 }),
        JSON.stringify({ command: 'check_version', version: MEASURED_VERSION }),
        JSON.stringify({ command: 'check_state' }),
        JSON.stringify({ command: 'set_text', title: 'Fake Person A', text: 'a\tb' }),
        JSON.stringify({ command: 'set_text', title: 'Fake Person A', text: 'x'.repeat(10_001) }),
        JSON.stringify({ command: 'send_enter', title: 'Fake Person A' }),
        JSON.stringify({ command: 'check_result', title: 'Fake Person A', text: 'hello' }),
        JSON.stringify({ command: 'check_result', title: 'Fake Person A', text: 'hello', beforeCount: 0, beforeLast: 5 }),
        JSON.stringify({ command: 'check_result', title: 'Fake Person A', text: 'hello', beforeCount: 0, timeoutMs: 60_000 }),
        // T6.3：路徑、media 在碰 LINE 之前檢查；不存在的檔案回 uia_file_unreadable。
        JSON.stringify({ command: 'paste_image', title: 'Fake Person A' }),
        JSON.stringify({ command: 'paste_image', title: 'Fake Person A', path: 'fake.png' }),
        JSON.stringify({ command: 'paste_image', title: 'Fake Person A', path: 'C:\\Fake\\..\\fake.png' }),
        JSON.stringify({ command: 'send_file', title: 'Fake Person A', path: 'C:\\LineBridgeFakeMissing\\missing.pdf' }),
        JSON.stringify({ command: 'send_file', title: 'Fake Person A', path: 'C:\\LineBridgeFakeMissing\\missing.pdf', dialogTimeoutMs: 60_000 }),
        JSON.stringify({ command: 'send_enter', title: 'Fake Person A', media: 'file' }),
        JSON.stringify({ command: 'check_result', title: 'Fake Person A', media: 'image' }),
        JSON.stringify({ command: 'check_result', title: 'Fake Person A', media: 'file', beforeCount: 0, alertWatchMs: 60_000 }),
      ],
      ['--whitelist', REAL_WHITELIST],
    );
    expect(status).toBe(0);
    expect(responses).toEqual([
      { ok: false, code: 'uia_argument_invalid', argument: 'title' },
      { ok: false, code: 'uia_argument_invalid', argument: 'index' },
      { ok: false, code: 'uia_argument_invalid', argument: 'index' },
      { ok: false, code: 'uia_argument_invalid', argument: 'index' },
      { ok: false, code: 'uia_argument_invalid', argument: 'timeoutMs' },
      { ok: false, code: 'uia_argument_invalid', argument: 'title' },
      { ok: false, code: 'uia_argument_invalid', argument: 'count' },
      { ok: false, code: 'uia_argument_invalid', argument: 'count' },
      { ok: false, code: 'uia_command_unknown' },
      { ok: false, code: 'uia_argument_invalid', argument: 'title' },
      { ok: false, code: 'uia_argument_invalid', argument: 'text' },
      { ok: false, code: 'uia_argument_invalid', argument: 'text' },
      { ok: false, code: 'uia_argument_invalid', argument: 'text' },
      { ok: false, code: 'uia_argument_invalid', argument: 'beforeCount' },
      { ok: false, code: 'uia_argument_invalid', argument: 'beforeLast' },
      { ok: false, code: 'uia_argument_invalid', argument: 'timeoutMs' },
      { ok: false, code: 'uia_argument_invalid', argument: 'path' },
      { ok: false, code: 'uia_argument_invalid', argument: 'path' },
      { ok: false, code: 'uia_argument_invalid', argument: 'path' },
      { ok: false, code: 'uia_file_unreadable' },
      { ok: false, code: 'uia_argument_invalid', argument: 'dialogTimeoutMs' },
      { ok: false, code: 'uia_argument_invalid', argument: 'media' },
      { ok: false, code: 'uia_argument_invalid', argument: 'beforeTail' },
      { ok: false, code: 'uia_argument_invalid', argument: 'alertWatchMs' },
    ]);
  });

  it('reports an unreadable whitelist before touching LINE', () => {
    const { responses } = run([JSON.stringify({ command: 'version' })], ['--whitelist', join(scratch, 'missing.json')]);
    expect(responses).toEqual([{ ok: false, code: 'uia_whitelist_unreadable' }]);
  });
});
