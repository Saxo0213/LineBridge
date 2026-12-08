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

function setup(options: { windowCode?: string; matchTitle?: string } = {}) {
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
  const log = { nextRequestedAt: () => logger.nextRequestedAt(), record: (entry: Parameters<typeof logger.record>[0]) => logger.record(entry) };
  const broker = createApprovalBroker({ store: pending, config: { timeoutMs: 600_000 }, setTimer: () => 0, clearTimer: () => undefined });
  const matchTitle = options.matchTitle ?? TITLE;
  const tool = createSendToTargetTool<{ title: string }>({
    ...fakePorts,
    expectations: (title) => (title === matchTitle ? { title } : null),
    findWindow: () => Promise.resolve(options.windowCode ? { ok: false, code: options.windowCode } : { ok: true }),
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
  it('returns PERMISSION_DENIED for a read chat, including a chat that was never set, and logs nothing', async () => {
    const ctx = setup();
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'hidden');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_hidden'));
    expect(ctx.logRows()).toEqual([]);
  });

  it('refuses to send while the global stop switch is on, at auto and at confirm', async () => {
    const ctx = setup();
    ctx.settings.setSendStopped(true);
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_send_stopped'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(['Fake sent 1']))).toEqual(denied('permission_send_stopped'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([]);
  });

  it('refuses community and thread chats even at auto', async () => {
    const ctx = setup();
    for (const target of [FAKE_COMMUNITY, FAKE_THREAD]) {
      ctx.permissions.setLevel(target.chatType, target.chatId, 'auto');
      expect(await ctx.call(args(['Fake sent 1'], target))).toEqual(denied('permission_chat_type_not_sendable'));
    }
    expect(ctx.logRows()).toEqual([]);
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

  it('reports the window finder code as failed when the chat cannot be opened', async () => {
    const ctx = setup({ windowCode: 'chat_window_ambiguous' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args(['Fake sent 1', 'Fake sent 2'])));
    expect(result.structuredContent).toEqual({ error: { code: 'send_incomplete', results: [
      { index: 0, state: 'failed', code: 'chat_window_ambiguous' },
      { index: 1, state: 'skipped', code: 'send_queue_skipped' },
    ] } });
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
