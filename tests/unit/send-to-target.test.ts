// T5.5 send_to_target：給定 JSON-RPC 呼叫、權限設定與假的 UIA 元件結果，斷言 dispatcher 的回應與 send_log、pending_sends 的資料列。
// UIA 元件用假資料（依文字回傳固定結果），佇列間隔為 0；不斷言呼叫次數或順序（ASTRA_REVIEW §2.5）。只用假資料。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { PermissionRepository } from '../../src/main/db/repositories/permissions.ts';
import { SendLogRepository } from '../../src/main/db/repositories/send-log.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { createSendApprovalGate, createSendToTargetTool, createToolRegistry, McpDispatcher, sendText,
  type SendTextPorts } from '../../src/main/mcp/index.ts';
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

const BEFORE = { count: 3, last: 'Fake Person A, 早安, 上午 9:00' };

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

function items(...texts: string[]) {
  return texts.map((text) => ({ type: 'text', text }));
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
  /** 狀態檢查時把聊天室權限改成這個等級（模擬排隊期間使用者改了權限）。 */
  levelDuringQueue?: 'read' | 'confirm' | 'auto';
  /** 參數檢查之後（等待核准期間）DB 的聊天室名稱變了：之後的預期內容查詢回 null。 */
  titleChangedAfterPrecheck?: boolean;
  /** 送出後，DB 在第幾次查詢時才同步到 LINE 畫面（預設 1：第一次查就同步；Infinity：一直沒同步）。 */
  syncAfterLookups?: number;
}

/**
 * 假的預期內容：DB 裡最新一則的文字。假的 LINE 畫面最新一則一開始和 DB 相同，送出後換成剛送出的文字；DB 在
 * syncAfterLookups 次查詢後才同步（T5.5 實機：同一批的第 2 則送出前，剛送出的那則還不在 DB）。找聊天室窗只在兩者相同時成功。
 */
interface FakeExpectation { latest: string }
const DB_LATEST = 'Fake DB latest';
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
  let lineLatest = DB_LATEST;
  let dbLatest = DB_LATEST;
  let lookups = 0;
  let lookupsSinceSend = 0;
  const tool = createSendToTargetTool<FakeExpectation>({
    ...fakePorts,
    checkResult: async (title, text, before, abort) => {
      const checked = await fakePorts.checkResult(title, text, before, abort);
      if (checked.ok && checked.result === 'sent') { lineLatest = text; lookupsSinceSend = 0; }
      return checked;
    },
    expectations: (title) => {
      lookups += 1;
      lookupsSinceSend += 1;
      if (title !== matchTitle || (options.titleChangedAfterPrecheck && lookups > 1)) return null;
      if (lookupsSinceSend >= (options.syncAfterLookups ?? 1)) dbLatest = lineLatest;
      return { latest: dbLatest };
    },
    findWindow: (_title, _abort, expectation) => {
      if (options.windowFailure) return Promise.resolve({ ok: false, ...options.windowFailure });
      return Promise.resolve(expectation.latest === lineLatest ? { ok: true } : { ok: false, code: 'chat_window_content_mismatch' });
    },
    synced: (expectation, text) => expectation.latest === text,
    syncWait: { timeoutMs: 2_000, pollMs: 500 },
    delay: () => Promise.resolve(),
    checkState: () => {
      if (options.levelDuringQueue) permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, options.levelDuringQueue);
      return Promise.resolve({ ok: true });
    },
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
      request: (request, abort) => broker.request(request, abort), logState: approvalLogState, log }),
  });
  /** send_log 由舊到新：[文字, 狀態, error]。 */
  const logRows = () => sendLog.listRecent(100).reverse().map((row) => [row.text, row.state, row.error]);
  const call = async (callArgs: Record<string, unknown>) => dispatcher.handleExternalJsonRpc(rpcToolsCall('send_to_target', callArgs));
  return { permissions, settings, broker, pending, logRows, call };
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
      { ...args(['Fake sent 1']), items: [{ type: 'file', path: 'C:\\fake.txt' }] },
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

  it('does not send an item of an unapproved batch after the chat was changed to confirm while queued', async () => {
    const ctx = setup({ levelDuringQueue: 'confirm' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake sent 2'])));
    expect(result.structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'sent' },
      { index: 1, state: 'failed', code: 'permission_approval_required' },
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

  it('waits for the DB to have the item just sent before the next item of a batch (T5.5 實機 B)', async () => {
    // 送出後第 3 次查詢 DB 才同步（上限 2 秒 / 0.5 秒 = 最多 5 次查詢）。
    const ctx = setup({ syncAfterLookups: 3 });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1', 'Fake sent 2', 'Fake sent 1']))).structuredContent)
      .toEqual({ results: [{ index: 0, state: 'sent' }, { index: 1, state: 'sent' }, { index: 2, state: 'sent' }] });
  });

  it('refuses the next item when the DB never gets the item just sent (no guessing on an old snapshot)', async () => {
    const ctx = setup({ syncAfterLookups: Infinity });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(['Fake sent 1', 'Fake sent 2']))).structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'sent' },
      { index: 1, state: 'failed', code: 'chat_window_content_mismatch' },
    ] } });
  });

  it('logs each item as failed when the chat name changed while waiting, and reports a failed write', async () => {
    const changed = setup({ titleChangedAfterPrecheck: true });
    changed.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await changed.call(args(['Fake sent 1']))).structuredContent)
      .toEqual({ error: { code: 'send_target_mismatch', results: [{ index: 0, state: 'failed', code: 'send_target_mismatch' }] } });
    expect(changed.logRows()).toEqual([['Fake sent 1', 'failed', 'send_target_mismatch']]);

    const unlogged = setup({ titleChangedAfterPrecheck: true, failLogState: 'failed' });
    unlogged.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await unlogged.call(args(['Fake sent 1']))).structuredContent).toEqual({ error: {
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

  it('does not send when the stop switch is turned on while waiting for approval', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.broker.onPendingSendCreated((view) => { ctx.settings.setSendStopped(true); ctx.broker.approve(view.id); });
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake sent 2'])));
    expect(result.structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'permission_send_stopped' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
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
