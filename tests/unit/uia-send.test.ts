// T5.3 狀態檢查、文字輸入、送出動作、結果檢查：給定 LineUia 回應（假資料），斷言元件的輸出。
// UiaClient 是資料介面，這裡用固定的回應表（指令 → 回應），不模擬程序或時間（ASTRA_REVIEW §2.5）。
// 參數有沒有照傳，用「依參數決定回應」的資料表檢查（參數對才回成功），不記錄呼叫。
import { describe, expect, it } from 'vitest';
import {
  createResultChecker,
  createSendAction,
  createStateChecker,
  enterMayHaveSent,
  type UiaClient,
  type UiaResponse,
} from '../../src/main/uia/index.ts';
import { MEASURED_VERSION } from '../fixtures/uia.ts';

const NAME = 'Fake Person A';
const TEXT = '測試訊息 Fake text';
const signal = new AbortController().signal;

type TableEntry = UiaResponse | ((params: Record<string, unknown>) => UiaResponse);
function tableClient(table: Record<string, TableEntry>): UiaClient {
  return {
    request(command, params) {
      const entry = table[command];
      return Promise.resolve(entry === undefined ? { ok: false, code: 'uia_test_missing' } : typeof entry === 'function' ? entry(params) : entry);
    },
  };
}

const fail = (code: string, extra: Record<string, unknown> = {}): UiaResponse => ({ ok: false, code, version: MEASURED_VERSION, ...extra });

describe('state check', () => {
  it('passes when the input is empty and reports where the chat is and the focus', async () => {
    const client = tableClient({
      check_state: (p) => (p.title === NAME ? { ok: true, version: MEASURED_VERSION, window: 'separate', inputFocused: false } : fail('uia_state_chat_not_found')),
    });
    expect(await createStateChecker(client).check(NAME, signal)).toEqual({ ok: true, window: 'separate', inputFocused: false, lineVersion: MEASURED_VERSION });
  });

  it('maps a draft, the wrong tab and a missing chat to its own codes and keeps the cause', async () => {
    const cases: [string, string][] = [
      ['uia_state_draft_present', 'state_check_draft_present'],
      ['uia_state_not_chat_tab', 'state_check_not_chat_tab'],
      ['uia_state_chat_not_found', 'state_check_chat_not_found'],
      ['uia_open_title_ambiguous', 'state_check_chat_not_found'],
      ['uia_state_input_not_found', 'state_check_failed'],
      ['uia_client_timeout', 'state_check_failed'],
    ];
    for (const [cause, code] of cases) {
      const result = await createStateChecker(tableClient({ check_state: fail(cause) })).check(NAME, signal);
      expect(result).toEqual({ ok: false, code, cause, lineVersion: MEASURED_VERSION });
    }
  });

  it('keeps the whole code chain when LineUia cannot start', async () => {
    const spawnFailed: UiaResponse = { ok: false, code: 'uia_client_spawn_failed', cause: 'ENOENT' };
    expect(await createStateChecker(tableClient({ check_state: spawnFailed })).check(NAME, signal))
      .toEqual({ ok: false, code: 'state_check_failed', cause: 'uia_client_spawn_failed:ENOENT' });
    expect(await createResultChecker(tableClient({ check_result: spawnFailed }), { timeoutMs: 5000, pollMs: 250, settleMs: 1500 })
      .check(NAME, TEXT, { count: 1, last: null }, signal))
      .toMatchObject({ ok: false, code: 'result_check_failed', cause: 'uia_client_spawn_failed:ENOENT' });
    const action = createSendAction(tableClient({ set_text: spawnFailed, send_enter: spawnFailed }), { fillTimeoutMs: 1500, fillPollMs: 100 });
    expect(await action.fillText(NAME, TEXT, signal)).toMatchObject({ ok: false, cause: 'uia_client_spawn_failed:ENOENT' });
    expect(await action.pressEnter(NAME, TEXT, signal)).toMatchObject({ ok: false, cause: 'uia_client_spawn_failed:ENOENT' });
  });

  it('rejects a success response without the window or focus fields', async () => {
    const client = tableClient({ check_state: { ok: true, window: 'main' } });
    expect(await createStateChecker(client).check(NAME, signal)).toEqual({ ok: false, code: 'state_check_bad_response' });
  });
});

describe('text input', () => {
  const action = (table: Record<string, TableEntry>) => createSendAction(tableClient(table), { fillTimeoutMs: 1500, fillPollMs: 100 });

  it('fills the text with the configured limits', async () => {
    const result = await action({
      set_text: (p) => (p.title === NAME && p.text === TEXT && p.timeoutMs === 1500 && p.pollMs === 100
        ? { ok: true, version: MEASURED_VERSION, window: 'main' } : fail('uia_argument_invalid')),
    }).fillText(NAME, TEXT, signal);
    expect(result).toEqual({ ok: true, window: 'main', lineVersion: MEASURED_VERSION });
  });

  it('refuses a draft without touching it, and reports whether a mismatched fill was cleared', async () => {
    expect(await action({ set_text: fail('uia_state_draft_present') }).fillText(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_draft_present', cause: 'uia_state_draft_present', lineVersion: MEASURED_VERSION,
    });
    expect(await action({ set_text: fail('uia_text_mismatch', { cleared: true }) }).fillText(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_text_mismatch', cause: 'uia_text_mismatch', cleared: true, lineVersion: MEASURED_VERSION,
    });
    expect(await action({ set_text: fail('uia_text_set_failed', { cleared: false }) }).fillText(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_text_mismatch', cause: 'uia_text_set_failed', cleared: false, lineVersion: MEASURED_VERSION,
    });
  });
});

describe('send action (Enter)', () => {
  const action = (entry: TableEntry) => createSendAction(tableClient({ send_enter: entry }), { fillTimeoutMs: 1500, fillPollMs: 100 });

  it('returns the message list before the key, including an empty list', async () => {
    expect(await action({ ok: true, version: MEASURED_VERSION, window: 'main', beforeCount: 12, beforeLast: 'Fake Person B, 早安, 上午 9:00' })
      .pressEnter(NAME, TEXT, signal)).toEqual({
      ok: true, window: 'main', before: { count: 12, last: 'Fake Person B, 早安, 上午 9:00' }, lineVersion: MEASURED_VERSION,
    });
    expect(await action({ ok: true, window: 'separate', beforeCount: 0, beforeLast: null }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: true, window: 'separate', before: { count: 0, last: null }, lineVersion: null,
    });
  });

  it('says the key was not sent when LineUia refused before sending', async () => {
    const cases: [string, string][] = [
      ['uia_send_input_mismatch', 'send_action_input_mismatch'],
      ['uia_send_focus_failed', 'send_action_focus_failed'],
      ['uia_send_window_invalid', 'send_action_failed'],
      ['uia_send_post_failed', 'send_action_failed'],
      ['uia_client_spawn_failed', 'send_action_failed'],
    ];
    for (const [cause, code] of cases) {
      expect(await action(fail(cause)).pressEnter(NAME, TEXT, signal)).toEqual({ ok: false, code, cause, mayHaveSent: false, lineVersion: MEASURED_VERSION });
    }
  });

  it('says the key may have been sent when the LineUia answer was lost or malformed', async () => {
    for (const cause of ['uia_client_timeout', 'uia_client_aborted', 'uia_client_bad_response']) {
      expect(await action({ ok: false, code: cause }).pressEnter(NAME, TEXT, signal)).toEqual({ ok: false, code: 'send_action_failed', cause, mayHaveSent: true });
    }
    expect(await action({ ok: true, window: 'main', beforeCount: -1, beforeLast: null }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_bad_response', mayHaveSent: true,
    });
    expect(enterMayHaveSent('uia_send_focus_failed')).toBe(false);
  });
});

describe('result check', () => {
  const checker = (entry: TableEntry) => createResultChecker(tableClient({ check_result: entry }), { timeoutMs: 5000, pollMs: 250, settleMs: 1500 });
  const before = { count: 12, last: 'Fake Person B, 早安, 上午 9:00' };

  it('passes the text, the snapshot and the limits, and returns the decided result', async () => {
    const entry: TableEntry = (p) => (p.title === NAME && p.text === TEXT && p.beforeCount === 12 && p.beforeLast === before.last
      && p.timeoutMs === 5000 && p.pollMs === 250 && p.settleMs === 1500 ?{ ok: true, version: MEASURED_VERSION, result: 'sent', cleared: false } : fail('uia_argument_invalid'));
    expect(await checker(entry).check(NAME, TEXT, before, signal)).toEqual({ ok: true, result: 'sent', cleared: false, lineVersion: MEASURED_VERSION });
    expect(await checker({ ok: true, result: 'failed', cleared: true }).check(NAME, TEXT, before, signal)).toEqual({
      ok: true, result: 'failed', cleared: true, lineVersion: null,
    });
  });

  it('reports a failed check or a malformed answer with its own code', async () => {
    expect(await checker(fail('uia_main_window_not_found')).check(NAME, TEXT, before, signal)).toEqual({
      ok: false, code: 'result_check_failed', cause: 'uia_main_window_not_found', lineVersion: MEASURED_VERSION,
    });
    expect(await checker({ ok: true, result: 'maybe', cleared: false }).check(NAME, TEXT, before, signal)).toEqual({
      ok: false, code: 'result_check_bad_response',
    });
  });
});
