// T5.5 send_to_target：給定 JSON-RPC 呼叫、權限設定與假的 UIA 元件結果，斷言 dispatcher 的回應與 send_log、pending_sends 的資料列。
// UIA 元件用假資料（依文字回傳固定結果），佇列間隔為 0；不斷言呼叫次數或順序（ASTRA_REVIEW §2.5）。只用假資料。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { PermissionRepository } from '../../src/main/db/repositories/permissions.ts';
import { SendLogRepository } from '../../src/main/db/repositories/send-log.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { createSendApprovalGate, createSendToTargetTool, createToolRegistry, McpDispatcher, sendMedia, sendText,
  type SendMediaPorts, type SendTextPorts } from '../../src/main/mcp/index.ts';
import { createApprovalBroker, createPermissionGuard, createSendRecheck, type PermissionStore } from '../../src/main/permissions/index.ts';
import { approvalLogState, createSendLogger, createSendQueue, SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_MCP_CONFIG, rpcToolsCall } from '../fixtures/mcp.ts';
import { FAKE_COMMUNITY, FAKE_GROUP, FAKE_GUARD_CONFIG, FAKE_THREAD } from '../fixtures/permissions.ts';

const TITLE = 'Fake Group B';
const GUARD_CONFIG = { ...FAKE_GUARD_CONFIG, toolActions: { ...FAKE_GUARD_CONFIG.toolActions, send_to_target: 'send' as const } };
const signal = new AbortController().signal;

/** 假的 UIA 結果：文字決定那一項的結果。 */
const OUTCOME_BY_TEXT: Record<string, 'sent' | 'fill_failed' | 'enter_lost' | 'enter_refused' | 'failed' | 'unknown'> = {
  'Fake sent 1': 'sent',
  'Fake sent 2': 'sent',
  'Fake fill failed': 'fill_failed',
  'Fake enter lost': 'enter_lost',
  'Fake enter refused': 'enter_refused',
  'Fake failed': 'failed',
  'Fake unknown': 'unknown',
};

const BEFORE = { count: 3, last: 'Fake Person A, 早安, 上午 9:00', tail: ['Fake Person A, 早安, 上午 9:00'] };

const fakePorts: SendTextPorts = {
  fillText: (_title, text) => Promise.resolve(OUTCOME_BY_TEXT[text] === 'fill_failed' ? { ok: false, code: 'uia_text_set_failed' } : { ok: true }),
  pressEnter: (_title, text) => {
    const outcome = OUTCOME_BY_TEXT[text];
    if (outcome === 'enter_lost') return Promise.resolve({ ok: false, code: 'uia_client_timeout', mayHaveSent: true });
    if (outcome === 'enter_refused') return Promise.resolve({ ok: false, code: 'uia_send_target_changed', mayHaveSent: false });
    return Promise.resolve({ ok: true, before: BEFORE });
  },
  checkResult: (_title, text) => {
    const outcome = OUTCOME_BY_TEXT[text];
    return Promise.resolve({ ok: true, result: outcome === 'failed' ? 'failed' : outcome === 'unknown' ? 'unknown' : 'sent' });
  },
};

/** 假的檔案（T6.3）：路徑決定檔案檢查與各元件的結果。 */
const FAKE_FILES: Record<string, { check: { ok: true; media: 'image' | 'file' } | { ok: false; code: string };
  outcome?: 'sent' | 'paste_failed' | 'enter_lost' | 'dialog_refused' | 'dialog_stuck' | 'alert' | 'unknown' }> = {
  'C:\\Fake\\sent.png': { check: { ok: true, media: 'image' }, outcome: 'sent' },
  'C:\\Fake\\sent.pdf': { check: { ok: true, media: 'file' }, outcome: 'sent' },
  'C:\\Fake\\paste failed.png': { check: { ok: true, media: 'image' }, outcome: 'paste_failed' },
  'C:\\Fake\\enter lost.png': { check: { ok: true, media: 'image' }, outcome: 'enter_lost' },
  'C:\\Fake\\dialog refused.pdf': { check: { ok: true, media: 'file' }, outcome: 'dialog_refused' },
  'C:\\Fake\\dialog stuck.pdf': { check: { ok: true, media: 'file' }, outcome: 'dialog_stuck' },
  'C:\\Fake\\alert.pdf': { check: { ok: true, media: 'file' }, outcome: 'alert' },
  'C:\\Fake\\unknown.png': { check: { ok: true, media: 'image' }, outcome: 'unknown' },
  'C:\\Fake\\blocked.exe': { check: { ok: false, code: 'send_file_blocked' } },
  'C:\\Fake\\huge.zip': { check: { ok: false, code: 'send_file_too_large' } },
};

/** 假的圖片、檔案元件。pressImageEnter、checkMedia 不帶路徑：用這一項貼上或選檔時的路徑決定結果。 */
function createFakeMediaPorts(): SendMediaPorts {
  let current = '';
  const outcome = () => FAKE_FILES[current]?.outcome;
  return {
    inspectFile: (path) => {
      const check = FAKE_FILES[path]?.check ?? { ok: false, code: 'send_file_invalid' };
      return check.ok ? { ...check, path } : check;
    },
    pasteImage: (_title, path) => {
      current = path;
      return Promise.resolve(outcome() === 'paste_failed' ? { ok: false, code: 'clipboard_paste_failed', cause: 'uia_paste_mismatch' } : { ok: true });
    },
    pressImageEnter: () => Promise.resolve(outcome() === 'enter_lost'
      ? { ok: false, code: 'send_action_failed', cause: 'uia_client_timeout', mayHaveSent: true } : { ok: true, before: BEFORE }),
    sendFile: (_title, path) => {
      current = path;
      if (outcome() === 'dialog_refused') {
        return Promise.resolve({ ok: false, code: 'file_dialog_not_verified', cause: 'uia_file_dialog_button_mismatch', mayHaveSent: false });
      }
      if (outcome() === 'dialog_stuck') return Promise.resolve({ ok: false, code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck', mayHaveSent: true });
      return Promise.resolve({ ok: true, before: BEFORE });
    },
    checkMedia: () => Promise.resolve({ ok: true, result: outcome() === 'alert' ? 'failed' : outcome() === 'unknown' ? 'unknown' : 'sent' }),
  };
}

function items(...texts: string[]) {
  return texts.map((text) => (text.startsWith('C:\\') ? { type: 'file', path: text } : { type: 'text', text }));
}

function args(texts: string[], target = FAKE_GROUP, title = TITLE) {
  return { title, chatType: target.chatType, chatId: target.chatId, items: items(...texts) };
}

interface SetupOptions {
  /** 找聊天室窗失敗時的代碼與下層代碼。 */
  windowFailure?: { code: string; cause?: string };
  matchTitle?: string;
  /** 寫這個狀態的 send_log 時，紀錄元件回報失敗（資料列不寫入）。 */
  failLogState?: string;
  /** 有同名聊天室：找聊天室窗回 contentVerified = true（用訊息內容確認過）。 */
  sameName?: boolean;
  /** 核准元件的固定結果（沒有給時用真的 approval broker）。 */
  approvalOutcome?: { outcome: 'rejected' | 'expired' | 'cancelled' | 'error'; code: string; cause?: string };
}

/** 假的預期內容（送出工具不看內容，原樣交給找聊天室窗）。 */
interface FakeExpectation { title: string }
const LOG_FAILURE = { ok: false, code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR' };

function setup(options: SetupOptions = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const permissions = new PermissionRepository(db);
  const settings = new SettingsRepository(db);
  const store: PermissionStore = {
    getLevel: (chatType, chatId) => permissions.getLevel(chatType, chatId),
    isSendStopped: () => settings.isSendStopped(),
  };
  const sendLog = new SendLogRepository(db);
  const pending = new PendingSendRepository(db);
  const logger = createSendLogger(sendLog);
  const log = {
    nextRequestedAt: () => logger.nextRequestedAt(),
    record: (entry: Parameters<typeof logger.record>[0]) => (entry.state === options.failLogState ? LOG_FAILURE : logger.record(entry)),
  };
  const broker = createApprovalBroker({ store: pending, config: { timeoutMs: 600_000 }, setTimer: () => 0, clearTimer: () => undefined });
  const matchTitle = options.matchTitle ?? TITLE;
  const tool = createSendToTargetTool<FakeExpectation>({
    ...fakePorts,
    ...createFakeMediaPorts(),
    expectations: (title) => (title === matchTitle ? { title } : null),
    findWindow: () => Promise.resolve(options.windowFailure
      ? { ok: false, ...options.windowFailure }
      : { ok: true, contentVerified: options.sameName === true }),
    checkState: () => Promise.resolve({ ok: true }),
    recheck: createSendRecheck(store, GUARD_CONFIG),
    queue: createSendQueue({ minIntervalMs: 0, maxIntervalMs: 0, skipAfterFailure: true }, { delay: () => Promise.resolve() }),
    log,
  });
  const dispatcher = new McpDispatcher({
    config: FAKE_MCP_CONFIG,
    tools: createToolRegistry([tool]),
    rateLimiter: new SlidingWindowRateLimiter({ limit: 1000, windowMs: 60_000 }),
    guard: createPermissionGuard({ store, config: GUARD_CONFIG }),
    approval: createSendApprovalGate({ approvalRequiredCode: 'permission_approval_required',
      request: (request, abort) => (options.approvalOutcome ? Promise.resolve(options.approvalOutcome) : broker.request(request, abort)),
      logState: approvalLogState, log }),
  });
  /** send_log 由舊到新：[文字, 狀態, error]。 */
  const logRows = () => sendLog.listRecent(100).reverse().map((row) => [row.text, row.state, row.error]);
  const call = async (callArgs: Record<string, unknown>) => dispatcher.handleExternalJsonRpc(rpcToolsCall('send_to_target', callArgs));
  /** 直接呼叫工具（不經 dispatcher 的參數檢查與權限判斷），approved＝這一批是否核准過。 */
  const callTool = (callArgs: Record<string, unknown>, approved: boolean) =>
    tool.call(callArgs, new AbortController().signal, { approved });
  return { permissions, settings, broker, pending, logRows, call, callTool };
}

function denied(code: string) {
  return { httpStatus: 403, body: { jsonrpc: '2.0', id: 5, error: { code: -32003, message: code, data: { code: 'PERMISSION_DENIED' } } } };
}

function invalid(code: string) {
  return { httpStatus: 400, body: { jsonrpc: '2.0', id: 5, error: { code: -32602, message: code, data: { code: 'INVALID_INPUT' } } } };
}

function output(result: Awaited<ReturnType<ReturnType<typeof setup>['call']>>) {
  return (result.body?.result as { structuredContent: unknown; isError: boolean });
}

describe('send_to_target permission checks (T5.5 驗收)', () => {
  it('returns PERMISSION_DENIED for a read chat, including a chat that was never set, and logs each item as denied', async () => {
    const ctx = setup();
    expect(await ctx.call(args(['Fake sent 1', 'Fake sent 2']))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'hidden');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_hidden'));
    expect(ctx.logRows()).toEqual([
      ['Fake sent 1', 'denied', 'permission_read_only'], ['Fake sent 2', 'denied', 'permission_read_only'],
      ['Fake sent 1', 'denied', 'permission_read_only'],
      ['Fake sent 1', 'denied', 'permission_hidden'],
    ]);
  });

  it('refuses to send while the global stop switch is on, at auto and at confirm', async () => {
    const ctx = setup();
    ctx.settings.setSendStopped(true);
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_send_stopped'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_send_stopped'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([['Fake sent 1', 'denied', 'permission_send_stopped'], ['Fake sent 1', 'denied', 'permission_send_stopped']]);
  });

  it('refuses community and thread chats even at auto', async () => {
    const ctx = setup();
    for (const target of [FAKE_COMMUNITY, FAKE_THREAD]) {
      ctx.permissions.setLevel(target.chatType, target.chatId, 'auto');
      expect(await ctx.call(args(['Fake sent 1'], target))).toEqual(denied('permission_chat_type_not_sendable'));
    }
    expect(ctx.logRows()).toEqual([
      ['Fake sent 1', 'denied', 'permission_chat_type_not_sendable'], ['Fake sent 1', 'denied', 'permission_chat_type_not_sendable'],
    ]);
  });

  it('refuses more than 10 items before any permission check or approval', async () => {
    const ctx = setup();
    const eleven = Array.from({ length: 11 }, () => 'Fake sent 1');
    expect(await ctx.call(args(eleven))).toEqual(invalid('send_too_many_items'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(eleven))).toEqual(invalid('send_too_many_items'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([]);
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(Array.from({ length: 10 }, () => 'Fake sent 1')))).isError).toBe(false);
  });

  it('refuses invalid arguments (no items, line breaks, other item types, extra fields)', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    for (const bad of [
      { ...args([]), items: [] },
      args(['Fake\nline']),
      args(['   ']),
      { ...args(['Fake sent 1']), items: [{ type: 'image', path: 'C:\\Fake\\sent.png' }] },
      { ...args(['Fake sent 1']), items: [{ type: 'file', path: 'C:\\Fake\\a\nb.pdf' }] },
      { ...args(['Fake sent 1']), items: [{ type: 'file', path: '' }] },
      { ...args(['Fake sent 1']), items: [{ type: 'file', text: 'C:\\Fake\\sent.pdf' }] },
      { ...args(['Fake sent 1']), extra: 1 },
      { ...args(['Fake sent 1']), title: '' },
    ]) {
      expect(await ctx.call(bad)).toEqual(invalid('send_invalid_input'));
    }
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target results and send_log', () => {
  it('sends every item at auto and logs queued then sent for each', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake sent 2'])));
    expect(result).toMatchObject({ isError: false, structuredContent: { results: [{ index: 0, state: 'sent' }, { index: 1, state: 'sent' }] } });
    expect(ctx.logRows()).toEqual([
      ['Fake sent 1', 'queued', null], ['Fake sent 2', 'queued', null],
      ['Fake sent 1', 'sent', null], ['Fake sent 2', 'sent', null],
    ]);
  });

  it('skips the rest after an unknown item and never resends it', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake unknown', 'Fake sent 2'])));
    expect(result.structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'sent' },
      { index: 1, state: 'unknown', code: 'send_result_unknown' },
      { index: 2, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
    expect(ctx.logRows().slice(3)).toEqual([
      ['Fake sent 1', 'sent', null], ['Fake unknown', 'unknown', 'send_result_unknown'], ['Fake sent 2', 'skipped', 'send_queue_skipped'],
    ]);
  });

  it('reports the window finder code as failed when the chat cannot be opened, and keeps the lower code in send_log', async () => {
    const ctx = setup({ windowFailure: { code: 'chat_window_ambiguous', cause: 'uia_find_ambiguous' } });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake sent 2'])));
    expect(result.structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'chat_window_ambiguous', cause: 'uia_find_ambiguous' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
    expect(ctx.logRows().slice(2)).toEqual([
      ['Fake sent 1', 'failed', 'chat_window_ambiguous:uia_find_ambiguous'], ['Fake sent 2', 'skipped', 'send_queue_skipped'],
    ]);
  });

  it('does not send an item of an unapproved batch when the chat is confirm at send time, but sends an approved batch', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.callTool(args(['Fake sent 1', 'Fake sent 2']), false)).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'permission_approval_required' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
    expect(await ctx.callTool(args(['Fake sent 1']), true)).toEqual({ results: [{ index: 0, state: 'sent' }] });
  });

  it('does not send when the chat is read at send time, even for an approved batch', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await ctx.callTool(args(['Fake sent 1']), true)).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'permission_read_only' },
    ] } });
  });

  it('sends nothing when queued cannot be written, and keeps the lower code', async () => {
    const ctx = setup({ failLogState: 'queued' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1', 'Fake sent 2']))).structuredContent).toEqual({ error: {
      code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [
        { index: 0, state: 'failed', code: 'send_log_write_failed' }, { index: 1, state: 'failed', code: 'send_log_write_failed' },
      ] } });
    expect(ctx.logRows()).toEqual([]);
  });

  it('reports the real results with send_log_write_failed and the lower code when a result cannot be written', async () => {
    const ctx = setup({ failLogState: 'sent' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1']))).structuredContent)
      .toEqual({ error: { code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [{ index: 0, state: 'sent' }] } });
    expect(ctx.logRows()).toEqual([['Fake sent 1', 'queued', null]]);
  });

  it('sends one item only when the chat has same-name chats, and marks the rest send_same_name_single_item', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1', 'Fake sent 2', 'Fake sent 1']))).structuredContent).toEqual({ error: {
      code: 'send_incomplete', results: [
        { index: 0, state: 'sent' },
        { index: 1, state: 'skipped', code: 'send_same_name_single_item' },
        { index: 2, state: 'skipped', code: 'send_same_name_single_item' },
      ] } });
    expect(ctx.logRows().slice(3)).toEqual([
      ['Fake sent 1', 'sent', null], ['Fake sent 2', 'skipped', 'send_same_name_single_item'], ['Fake sent 1', 'skipped', 'send_same_name_single_item'],
    ]);
  });

  it('uses the usual skip code when the same-name item itself was not sent', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake unknown', 'Fake sent 1']))).structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'unknown', code: 'send_result_unknown' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
  });

  it('sends one item normally when the chat has same-name chats', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1']))).structuredContent).toEqual({ results: [{ index: 0, state: 'sent' }] });
  });

  it('logs each item as failed when the title is no longer the chat name at send time, and reports a failed write', async () => {
    // 參數檢查之後（等待核准期間）DB 的聊天室名稱變了：送出時 title 已不是那個聊天室的名稱。
    const changed = setup({ matchTitle: 'Another Fake Name' });
    changed.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await changed.callTool(args(['Fake sent 1']), false))
      .toEqual({ error: { code: 'send_target_mismatch', results: [{ index: 0, state: 'failed', code: 'send_target_mismatch' }] } });
    expect(changed.logRows()).toEqual([['Fake sent 1', 'failed', 'send_target_mismatch']]);

    const unlogged = setup({ matchTitle: 'Another Fake Name', failLogState: 'failed' });
    unlogged.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await unlogged.callTool(args(['Fake sent 1']), false)).toEqual({ error: {
      code: 'send_log_write_failed', cause: 'ERR_SQLITE_ERROR', results: [{ index: 0, state: 'failed', code: 'send_target_mismatch' }] } });
  });

  it('refuses a title that is not the name of that chat before any approval', async () => {
    const ctx = setup({ matchTitle: 'Another Fake Name' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(invalid('send_target_mismatch'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target at confirm (approval)', () => {
  it('waits for approval, then sends', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.approve(view.id); });
    const result = output(await ctx.call(args(['Fake sent 1'])));
    expect(result.structuredContent).toEqual({ results: [{ index: 0, state: 'sent' }] });
    expect(ctx.pending.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([['Fake sent 1', 'queued', null], ['Fake sent 1', 'sent', null]]);
  });

  it('returns PERMISSION_DENIED with approval_rejected and logs each item as rejected', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.reject(view.id); });
    expect(await ctx.call(args(['Fake sent 1', 'Fake sent 2']))).toEqual(denied('approval_rejected'));
    expect(ctx.logRows()).toEqual([['Fake sent 1', 'rejected', 'approval_rejected'], ['Fake sent 2', 'rejected', 'approval_rejected']]);
  });

  it('does not send an approved batch when the stop switch is on at send time', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.settings.setSendStopped(true);
    expect(await ctx.callTool(args(['Fake sent 1', 'Fake sent 2']), true)).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'permission_send_stopped' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
  });

  it('keeps the lower code of an approval store failure in the response and send_log', async () => {
    const ctx = setup({ approvalOutcome: { outcome: 'error', code: 'approval_store_failed', cause: 'ERR_SQLITE_ERROR' } });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('approval_store_failed:ERR_SQLITE_ERROR'));
    expect(ctx.logRows()).toEqual([['Fake sent 1', 'failed', 'approval_store_failed:ERR_SQLITE_ERROR']]);
  });

  it('returns send_log_write_failed with the lower code when a rejection cannot be logged, and sends nothing', async () => {
    const ctx = setup({ approvalOutcome: { outcome: 'rejected', code: 'approval_rejected' }, failLogState: 'rejected' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('send_log_write_failed:ERR_SQLITE_ERROR'));
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target file items (T6.3)', () => {
  it('sends an image and a file with text, and logs the given path as the text', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'C:\\Fake\\sent.png', 'C:\\Fake\\sent.pdf'])));
    expect(result).toMatchObject({ isError: false, structuredContent: { results: [
      { index: 0, state: 'sent' }, { index: 1, state: 'sent' }, { index: 2, state: 'sent' },
    ] } });
    expect(ctx.logRows().slice(3)).toEqual([
      ['Fake sent 1', 'sent', null], ['C:\\Fake\\sent.png', 'sent', null], ['C:\\Fake\\sent.pdf', 'sent', null],
    ]);
  });

  it('fails a file that does not pass the file check without touching LINE, and skips the rest', async () => {
    const cases: [string, string][] = [['C:\\Fake\\blocked.exe', 'send_file_blocked'], ['C:\\Fake\\huge.zip', 'send_file_too_large'],
      ['C:\\Fake\\missing.pdf', 'send_file_invalid']];
    for (const [path, code] of cases) {
      const ctx = setup({ windowFailure: { code: 'chat_window_not_found' } });
      ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
      expect(output(await ctx.call(args([path, 'Fake sent 1']))).structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
        { index: 0, state: 'failed', code }, { index: 1, state: 'skipped', code: 'send_queue_skipped' },
      ] } });
      expect(ctx.logRows().slice(2)).toEqual([[path, 'failed', code], ['Fake sent 1', 'skipped', 'send_queue_skipped']]);
    }
  });

  it('logs a file item as denied with its path when the chat is read', async () => {
    const ctx = setup();
    expect(await ctx.call(args(['C:\\Fake\\sent.pdf']))).toEqual(denied('permission_read_only'));
    expect(ctx.logRows()).toEqual([['C:\\Fake\\sent.pdf', 'denied', 'permission_read_only']]);
  });

  it('reports a file the dialog may have sent as unknown and never resends it', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['C:\\Fake\\dialog stuck.pdf', 'C:\\Fake\\sent.pdf']))).structuredContent).toEqual({ error: {
      code: 'send_incomplete', results: [
        { index: 0, state: 'unknown', code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck' },
        { index: 1, state: 'skipped', code: 'send_queue_skipped' },
      ] } });
  });
});

describe('sendMedia (image: paste → enter → result; file: dialog → result)', () => {
  it('maps each component result to the item state', async () => {
    const cases: Array<[string, 'image' | 'file', unknown]> = [
      ['C:\\Fake\\sent.png', 'image', { state: 'sent' }],
      ['C:\\Fake\\sent.pdf', 'file', { state: 'sent' }],
      ['C:\\Fake\\paste failed.png', 'image', { state: 'failed', code: 'clipboard_paste_failed', cause: 'uia_paste_mismatch' }],
      ['C:\\Fake\\enter lost.png', 'image', { state: 'unknown', code: 'send_action_failed', cause: 'uia_client_timeout' }],
      ['C:\\Fake\\dialog refused.pdf', 'file', { state: 'failed', code: 'file_dialog_not_verified', cause: 'uia_file_dialog_button_mismatch' }],
      ['C:\\Fake\\dialog stuck.pdf', 'file', { state: 'unknown', code: 'file_dialog_stuck', cause: 'uia_file_dialog_stuck' }],
      ['C:\\Fake\\alert.pdf', 'file', { state: 'failed', code: 'send_result_failed' }],
      ['C:\\Fake\\unknown.png', 'image', { state: 'unknown', code: 'send_result_unknown' }],
    ];
    for (const [path, media, expected] of cases) expect(await sendMedia(createFakeMediaPorts(), TITLE, media, path, signal)).toEqual(expected);
  });
});

describe('sendText (fill → enter → result)', () => {
  it('maps each component result to the item state', async () => {
    const cases: Array<[string, unknown]> = [
      ['Fake sent 1', { state: 'sent' }],
      ['Fake fill failed', { state: 'failed', code: 'uia_text_set_failed' }],
      ['Fake enter refused', { state: 'failed', code: 'uia_send_target_changed' }],
      ['Fake enter lost', { state: 'unknown', code: 'uia_client_timeout' }],
      ['Fake failed', { state: 'failed', code: 'send_result_failed' }],
      ['Fake unknown', { state: 'unknown', code: 'send_result_unknown' }],
    ];
    for (const [text, expected] of cases) expect(await sendText(fakePorts, TITLE, text, signal)).toEqual(expected);
  });
});
