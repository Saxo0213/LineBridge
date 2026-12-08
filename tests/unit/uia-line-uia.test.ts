// T5.1 LineUia.exe 的 JSON 契約：給定請求行（假資料），斷言回應行。
// 執行建置好的 resources/bin/LineUia.exe（npm run build:native）。--pure 模式只跑純函式（請求解析、
// 清單項目 Name 解析、標題比對、版本白名單判斷），不找 LINE 程序、不碰 UIA。
// 一般模式只送「參數或指令不對」的請求：這些在找 LINE 之前就回應，不會讀取 LINE（ASTRA_REVIEW §2.5）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHAT_ITEM_CASES,
  CHAT_KIND_CASES,
  LINE_UIA_EXE,
  MEASURED_VERSION,
  OTHER_VERSION_WHITELIST,
  REAL_WHITELIST,
  TITLE_CASES,
  UIA_ERROR_CODES,
  UNKNOWN_VERSION,
} from '../fixtures/uia.ts';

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
    ]);
  });

  it('reports an unreadable whitelist before touching LINE', () => {
    const { responses } = run([JSON.stringify({ command: 'version' })], ['--whitelist', join(scratch, 'missing.json')]);
    expect(responses).toEqual([{ ok: false, code: 'uia_whitelist_unreadable' }]);
  });
});
