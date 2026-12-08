// T5.3 狀態檢查、文字輸入、送出動作、結果檢查：給定 LineUia 回應（假資料），斷言元件的輸出。
// UiaClient 是資料介面，這裡用固定的回應表（指令 → 回應），不模擬程序或時間（ASTRA_REVIEW §2.5）。
// 參數有沒有照傳，用「依參數決定回應」的資料表檢查（參數對才回成功），不記錄呼叫。
import { describe, expect, it } from 'vitest';
import {
  createFileDialogSender,
  createImagePaster,
  createResultChecker,
  createSendAction,
  createStateChecker,
  enterMayHaveSent,
  fileMayHaveSent,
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
const RESULT_CONFIG = { timeoutMs: 5000, pollMs: 250, settleMs: 1500 };
const MEDIA_RESULT_CONFIG = { timeoutMs: 15000, pollMs: 250, settleMs: 1500, imageAlertWatchMs: 3000, fileAlertWatchMs: 12000 };
const IMAGE_PATH = 'C:\\Fake\\photo.png';
const FILE_PATH = 'C:\\Fake\\report.pdf';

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
    expect(await createResultChecker(tableClient({ check_result: spawnFailed }), RESULT_CONFIG, MEDIA_RESULT_CONFIG)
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
    const tail = ['Fake Person A, 早, 上午 8:00', 'Fake Person B, 早安, 上午 9:00'];
    expect(await action({ ok: true, version: MEASURED_VERSION, window: 'main', beforeCount: 2, beforeLast: 'Fake Person B, 早安, 上午 9:00', beforeTail: tail })
      .pressEnter(NAME, TEXT, signal)).toEqual({
      ok: true, window: 'main', before: { count: 2, last: 'Fake Person B, 早安, 上午 9:00', tail }, lineVersion: MEASURED_VERSION,
    });
    expect(await action({ ok: true, window: 'separate', beforeCount: 0, beforeLast: null, beforeTail: [] }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: true, window: 'separate', before: { count: 0, last: null, tail: [] }, lineVersion: null,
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
    expect(await action({ ok: true, window: 'main', beforeCount: -1, beforeLast: null, beforeTail: [] }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_bad_response', mayHaveSent: true,
    });
    expect(await action({ ok: true, window: 'main', beforeCount: 1, beforeLast: 'Fake', beforeTail: [1] }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_bad_response', mayHaveSent: true,
    });
    // 尾端長度要是 min(項目數, 8)（T6.3 第 2 輪審查 P2）。
    expect(await action({ ok: true, window: 'main', beforeCount: 3, beforeLast: 'Fake', beforeTail: [] }).pressEnter(NAME, TEXT, signal)).toEqual({
      ok: false, code: 'send_action_bad_response', mayHaveSent: true,
    });
    expect(enterMayHaveSent('uia_send_focus_failed')).toBe(false);
  });
});

describe('result check', () => {
  const checker = (entry: TableEntry) => createResultChecker(tableClient({ check_result: entry }), RESULT_CONFIG, MEDIA_RESULT_CONFIG);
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

  it('checks an image or a file with its own alert watch time and reports whether an alert was closed (T6.3)', async () => {
    const mediaBefore = { count: 12, tail: ['Fake Person A, 早, 上午 8:00', before.last] };
    const entry: TableEntry = (p) => (p.title === NAME && p.text === undefined && p.beforeCount === 12
      && JSON.stringify(p.beforeTail) === JSON.stringify(mediaBefore.tail) && p.timeoutMs === 15000 && p.pollMs === 250 && p.settleMs === 1500
      && ((p.media === 'image' && p.alertWatchMs === 3000) || (p.media === 'file' && p.alertWatchMs === 12000))
      ? { ok: true, version: MEASURED_VERSION, result: p.media === 'file' ? 'failed' : 'sent', cleared: false, alert: p.media === 'file', alertOpen: false }
      : fail('uia_argument_invalid'));
    expect(await checker(entry).checkMedia(NAME, 'image', mediaBefore, signal)).toEqual({
      ok: true, result: 'sent', cleared: false, alert: false, alertOpen: false, lineVersion: MEASURED_VERSION,
    });
    expect(await checker(entry).checkMedia(NAME, 'file', mediaBefore, signal)).toEqual({
      ok: true, result: 'failed', cleared: false, alert: true, alertOpen: false, lineVersion: MEASURED_VERSION,
    });
    expect(await checker({ ok: true, result: 'unknown', cleared: false, alert: true, alertOpen: true }).checkMedia(NAME, 'file', mediaBefore, signal))
      .toEqual({ ok: true, result: 'unknown', cleared: false, alert: true, alertOpen: true, lineVersion: null });
    expect(await checker({ ok: true, result: 'sent', cleared: false, alert: false }).checkMedia(NAME, 'file', mediaBefore, signal)).toEqual({
      ok: false, code: 'result_check_bad_response',
    });
  });
});

describe('image paste (T6.3)', () => {
  const paster = (entry: TableEntry) => createImagePaster(tableClient({ paste_image: entry }), { timeoutMs: 3000, pollMs: 100 });

  it('passes the path and limits, and reports whether the clipboard was restored', async () => {
    const entry: TableEntry = (p) => (p.title === NAME && p.path === IMAGE_PATH && p.timeoutMs === 3000 && p.pollMs === 100
      ? { ok: true, version: MEASURED_VERSION, window: 'separate', restored: true, droppedFormats: 1 } : fail('uia_argument_invalid'));
    expect(await paster(entry).pasteImage(NAME, IMAGE_PATH, signal)).toEqual({
      ok: true, window: 'separate', restored: true, droppedFormats: 1, lineVersion: MEASURED_VERSION,
    });
  });

  it('maps each LineUia failure to its own code and keeps the cause and whether the draft was cleared', async () => {
    const cases: [UiaResponse, Record<string, unknown>][] = [
      [fail('uia_state_draft_present'), { code: 'clipboard_draft_present', cause: 'uia_state_draft_present' }],
      [fail('uia_clipboard_busy'), { code: 'clipboard_busy', cause: 'uia_clipboard_busy' }],
      [fail('uia_clipboard_changed'), { code: 'clipboard_busy', cause: 'uia_clipboard_changed' }],
      [fail('uia_image_unreadable'), { code: 'clipboard_image_unreadable', cause: 'uia_image_unreadable' }],
      [fail('uia_paste_alert', { cleared: true }), { code: 'clipboard_paste_failed', cause: 'uia_paste_alert', cleared: true }],
      [fail('uia_paste_mismatch', { cleared: false }), { code: 'clipboard_paste_failed', cause: 'uia_paste_mismatch', cleared: false }],
      [fail('uia_alert_preexisting'), { code: 'clipboard_paste_failed', cause: 'uia_alert_preexisting' }],
      [fail('uia_alert_close_failed'), { code: 'clipboard_paste_failed', cause: 'uia_alert_close_failed' }],
      [{ ok: false, code: 'uia_client_spawn_failed', cause: 'ENOENT' }, { code: 'clipboard_failed', cause: 'uia_client_spawn_failed:ENOENT' }],
    ];
    for (const [response, expected] of cases) {
      const version = response.version ? { lineVersion: response.version } : {};
      expect(await paster(response).pasteImage(NAME, IMAGE_PATH, signal)).toEqual({ ok: false, ...expected, ...version });
    }
    expect(await paster({ ok: true, window: 'main', restored: 'yes', droppedFormats: 0 }).pasteImage(NAME, IMAGE_PATH, signal)).toEqual({
      ok: false, code: 'clipboard_bad_response',
    });
  });

  it('presses Enter on an image draft without a text', async () => {
    const entry: TableEntry = (p) => (p.title === NAME && p.media === 'image' && p.text === undefined
      ? { ok: true, window: 'main', beforeCount: 2, beforeLast: 'Fake failed file', beforeTail: ['Fake a', 'Fake failed file'] } : fail('uia_argument_invalid'));
    expect(await createSendAction(tableClient({ send_enter: entry }), { fillTimeoutMs: 1500, fillPollMs: 100 }).pressImageEnter(NAME, signal))
      .toEqual({ ok: true, window: 'main', before: { count: 2, last: 'Fake failed file', tail: ['Fake a', 'Fake failed file'] }, lineVersion: null });
  });
});

describe('file dialog (T6.3)', () => {
  const sender = (entry: TableEntry) => createFileDialogSender(tableClient({ send_file: entry }), { dialogTimeoutMs: 5000, pollMs: 50 });

  it('passes the path and limits, and returns the message list before Open', async () => {
    const entry: TableEntry = (p) => (p.title === NAME && p.path === FILE_PATH && p.dialogTimeoutMs === 5000 && p.pollMs === 50
      ? { ok: true, version: MEASURED_VERSION, window: 'main', beforeCount: 1, beforeLast: 'Fake Person B, 早安, 上午 9:00',
        beforeTail: ['Fake Person B, 早安, 上午 9:00'] } : fail('uia_argument_invalid'));
    expect(await sender(entry).sendFile(NAME, FILE_PATH, signal)).toEqual({
      ok: true, window: 'main', before: { count: 1, last: 'Fake Person B, 早安, 上午 9:00', tail: ['Fake Person B, 早安, 上午 9:00'] },
      lineVersion: MEASURED_VERSION,
    });
  });

  it('says a file was not sent when a check failed before Open, and may have been sent otherwise', async () => {
    const cases: [UiaResponse, Record<string, unknown>][] = [
      [fail('uia_state_draft_present'), { code: 'file_dialog_draft_present', cause: 'uia_state_draft_present', mayHaveSent: false }],
      [fail('uia_file_button_not_found'), { code: 'file_dialog_button_not_found', cause: 'uia_file_button_not_found', mayHaveSent: false }],
      [fail('uia_file_dialog_button_mismatch'), { code: 'file_dialog_not_verified', cause: 'uia_file_dialog_button_mismatch', mayHaveSent: false }],
      [fail('uia_file_dialog_preexisting'), { code: 'file_dialog_not_verified', cause: 'uia_file_dialog_preexisting', mayHaveSent: false }],
      [fail('uia_file_unreadable'), { code: 'file_dialog_failed', cause: 'uia_file_unreadable', mayHaveSent: false }],
      [fail('uia_file_dialog_open_failed'), { code: 'file_dialog_not_verified', cause: 'uia_file_dialog_open_failed', mayHaveSent: false }],
      [fail('uia_file_dialog_navigate_failed'), { code: 'file_dialog_not_verified', cause: 'uia_file_dialog_navigate_failed', mayHaveSent: false }],
      [fail('uia_file_dialog_stuck'), { code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck', mayHaveSent: true }],
      [fail('uia_file_dialog_close_failed'), { code: 'file_dialog_left_open', cause: 'uia_file_dialog_close_failed', mayHaveSent: false }],
      [fail('uia_file_dialog_close_failed', { cause: 'uia_file_dialog_button_mismatch' }),
        { code: 'file_dialog_left_open', cause: 'uia_file_dialog_close_failed:uia_file_dialog_button_mismatch', mayHaveSent: false }],
      [fail('uia_file_dialog_stuck', { cause: 'uia_file_dialog_open_failed' }),
        { code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck:uia_file_dialog_open_failed', mayHaveSent: true }],
      [{ ok: false, code: 'uia_client_timeout' }, { code: 'file_dialog_failed', cause: 'uia_client_timeout', mayHaveSent: true }],
    ];
    for (const [response, expected] of cases) {
      const version = response.version ? { lineVersion: response.version } : {};
      expect(await sender(response).sendFile(NAME, FILE_PATH, signal)).toEqual({ ok: false, ...expected, ...version });
    }
    expect(await sender({ ok: true, window: 'main', beforeCount: 'x', beforeLast: null }).sendFile(NAME, FILE_PATH, signal)).toEqual({
      ok: false, code: 'file_dialog_bad_response', mayHaveSent: true,
    });
    expect(fileMayHaveSent('uia_file_dialog_text_mismatch')).toBe(false);
  });
});
