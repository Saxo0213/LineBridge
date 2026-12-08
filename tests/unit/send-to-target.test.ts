// T5.5 send_to_target：給定 JSON-RPC 呼叫、權限設定與假的 UIA 元件結果，斷言 dispatcher 的回應與 send_log、pending_sends 的資料列。
// UIA 元件用假資料（依文字回傳固定結果），佇列間隔為 0；不斷言呼叫次數或順序（ASTRA_REVIEW §2.5）。只用假資料（tests/fixtures/send-to-target-data.ts）。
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
import { FAKE_SEND_FILES } from '../fixtures/send-file.ts';
import { deniedResponse as denied, EXPECTED, FAKE_APPROVAL_REJECTED, FAKE_APPROVAL_STORE_ERROR, FAKE_BEFORE, FAKE_LOG_FAILURE,
  FAKE_UIA_FAILURES, FAKE_WINDOW_AMBIGUOUS, FAKE_WINDOW_NOT_FOUND, FILE_CHECK_FAILURE_CASES, INVALID_SEND_INPUTS,
  invalidResponse as invalid, MAX_TEXTS, SEND_MEDIA_CASES, SEND_OTHER_TITLE, SEND_PATH, SEND_TEXT, SEND_TEXT_CASES, SEND_TEXT_OUTCOMES,
  SEND_TITLE, TOO_MANY_TEXTS } from '../fixtures/send-to-target-data.ts';

const GUARD_CONFIG = { ...FAKE_GUARD_CONFIG, toolActions: { ...FAKE_GUARD_CONFIG.toolActions, send_to_target: 'send' as const } };
const signal = new AbortController().signal;

const fakePorts: SendTextPorts = {
  fillText: (_title, text) => Promise.resolve(SEND_TEXT_OUTCOMES[text] === 'fill_failed' ? FAKE_UIA_FAILURES.fillFailed : { ok: true }),
  pressEnter: (_title, text) => {
    const outcome = SEND_TEXT_OUTCOMES[text];
    if (outcome === 'enter_lost') return Promise.resolve(FAKE_UIA_FAILURES.enterLost);
    if (outcome === 'enter_refused') return Promise.resolve(FAKE_UIA_FAILURES.enterRefused);
    return Promise.resolve({ ok: true, before: FAKE_BEFORE });
  },
  checkResult: (_title, text) => {
    const outcome = SEND_TEXT_OUTCOMES[text];
    return Promise.resolve({ ok: true, result: outcome === 'failed' ? 'failed' : outcome === 'unknown' ? 'unknown' : 'sent' });
  },
};

/** 假的檔案（T6.3）：路徑決定檔案檢查與各元件的結果（tests/fixtures/send-file.ts）。 */
const FAKE_FILES = FAKE_SEND_FILES;

/** 假的圖片、檔案元件。pressImageEnter、checkMedia 不帶路徑：用這一項貼上或選檔時的路徑決定結果。 */
function createFakeMediaPorts(): SendMediaPorts {
  let current = '';
  const outcome = () => FAKE_FILES[current]?.outcome;
  return {
    inspectFile: (path) => {
      const check = FAKE_FILES[path]?.check ?? FAKE_UIA_FAILURES.fileInvalid;
      return check.ok ? { ...check, path } : check;
    },
    pasteImage: (_title, path) => {
      current = path;
      return Promise.resolve(outcome() === 'paste_failed' ? FAKE_UIA_FAILURES.pasteFailed : { ok: true });
    },
    pressImageEnter: () => Promise.resolve(outcome() === 'enter_lost' ? FAKE_UIA_FAILURES.imageEnterLost : { ok: true, before: FAKE_BEFORE }),
    sendFile: (_title, path) => {
      current = path;
      if (outcome() === 'dialog_refused') return Promise.resolve(FAKE_UIA_FAILURES.dialogRefused);
      if (outcome() === 'dialog_stuck') return Promise.resolve(FAKE_UIA_FAILURES.dialogStuck);
      return Promise.resolve({ ok: true, before: FAKE_BEFORE });
    },
    checkMedia: () => Promise.resolve({ ok: true, result: outcome() === 'alert' ? 'failed' : outcome() === 'unknown' ? 'unknown' : 'sent' }),
  };
}

function items(...texts: string[]) {
  return texts.map((text) => (text.startsWith('C:\\') ? { type: 'file', path: text } : { type: 'text', text }));
}

function args(texts: string[], target = FAKE_GROUP, title = SEND_TITLE) {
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
    record: (entry: Parameters<typeof logger.record>[0]) => (entry.state === options.failLogState ? FAKE_LOG_FAILURE : logger.record(entry)),
  };
  const broker = createApprovalBroker({ store: pending, config: { timeoutMs: 600_000 }, setTimer: () => 0, clearTimer: () => undefined });
  const matchTitle = options.matchTitle ?? SEND_TITLE;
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

function output(result: Awaited<ReturnType<ReturnType<typeof setup>['call']>>) {
  return (result.body?.result as { structuredContent: unknown; isError: boolean });
}

const { sent1, sent2, unknown } = SEND_TEXT;

describe('send_to_target permission checks (T5.5 驗收)', () => {
  it('returns PERMISSION_DENIED for a read chat, including a chat that was never set, and logs each item as denied', async () => {
    const ctx = setup();
    expect(await ctx.call(args([sent1, sent2]))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await ctx.call(args([sent1]))).toEqual(denied('permission_read_only'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'hidden');
    expect(await ctx.call(args([sent1]))).toEqual(denied('permission_hidden'));
    expect(ctx.logRows()).toEqual(EXPECTED.deniedLogRows);
  });

  it('refuses to send while the global stop switch is on, at auto and at confirm', async () => {
    const ctx = setup();
    ctx.settings.setSendStopped(true);
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await ctx.call(args([sent1]))).toEqual(denied('permission_send_stopped'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args([sent1]))).toEqual(denied('permission_send_stopped'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual(EXPECTED.stoppedLogRows);
  });

  it('refuses community and thread chats even at auto', async () => {
    const ctx = setup();
    for (const target of [FAKE_COMMUNITY, FAKE_THREAD]) {
      ctx.permissions.setLevel(target.chatType, target.chatId, 'auto');
      expect(await ctx.call(args([sent1], target))).toEqual(denied('permission_chat_type_not_sendable'));
    }
    expect(ctx.logRows()).toEqual(EXPECTED.notSendableLogRows);
  });

  it('refuses more than 10 items before any permission check or approval', async () => {
    const ctx = setup();
    expect(await ctx.call(args(TOO_MANY_TEXTS))).toEqual(invalid('send_too_many_items'));
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args(TOO_MANY_TEXTS))).toEqual(invalid('send_too_many_items'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([]);
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args(MAX_TEXTS))).isError).toBe(false);
  });

  it('refuses invalid arguments (no items, line breaks, other item types, extra fields)', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    for (const { texts, override } of INVALID_SEND_INPUTS) {
      expect(await ctx.call({ ...args(texts), ...override })).toEqual(invalid('send_invalid_input'));
    }
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target results and send_log', () => {
  it('sends every item at auto and logs queued then sent for each', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args([sent1, sent2])));
    expect(result).toMatchObject(EXPECTED.autoSent);
    expect(ctx.logRows()).toEqual(EXPECTED.autoSentLogRows);
  });

  it('skips the rest after an unknown item and never resends it', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args([sent1, unknown, sent2])));
    expect(result.structuredContent).toEqual(EXPECTED.unknownSkip);
    expect(ctx.logRows().slice(3)).toEqual(EXPECTED.unknownSkipLogRows);
  });

  it('reports the window finder code as failed when the chat cannot be opened, and keeps the lower code in send_log', async () => {
    const ctx = setup({ windowFailure: FAKE_WINDOW_AMBIGUOUS });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args([sent1, sent2])));
    expect(result.structuredContent).toEqual(EXPECTED.windowFailed);
    expect(ctx.logRows().slice(2)).toEqual(EXPECTED.windowFailedLogRows);
  });

  it('does not send an item of an unapproved batch when the chat is confirm at send time, but sends an approved batch', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.callTool(args([sent1, sent2]), false)).toEqual(EXPECTED.approvalRequired);
    expect(await ctx.callTool(args([sent1]), true)).toEqual(EXPECTED.oneSent);
  });

  it('does not send when the chat is read at send time, even for an approved batch', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await ctx.callTool(args([sent1]), true)).toEqual(EXPECTED.readOnlyAtSend);
  });

  it('sends nothing when queued cannot be written, and keeps the lower code', async () => {
    const ctx = setup({ failLogState: 'queued' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([sent1, sent2]))).structuredContent).toEqual(EXPECTED.queuedLogFailed);
    expect(ctx.logRows()).toEqual([]);
  });

  it('reports the real results with send_log_write_failed and the lower code when a result cannot be written', async () => {
    const ctx = setup({ failLogState: 'sent' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([sent1]))).structuredContent).toEqual(EXPECTED.sentLogFailed);
    expect(ctx.logRows()).toEqual(EXPECTED.sentLogFailedLogRows);
  });

  it('sends one item only when the chat has same-name chats, and marks the rest send_same_name_single_item', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([sent1, sent2, sent1]))).structuredContent).toEqual(EXPECTED.sameNameSingle);
    expect(ctx.logRows().slice(3)).toEqual(EXPECTED.sameNameSingleLogRows);
  });

  it('uses the usual skip code when the same-name item itself was not sent', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([unknown, sent1]))).structuredContent).toEqual(EXPECTED.sameNameUnknown);
  });

  it('sends one item normally when the chat has same-name chats', async () => {
    const ctx = setup({ sameName: true });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([sent1]))).structuredContent).toEqual(EXPECTED.oneSent);
  });

  it('logs each item as failed when the title is no longer the chat name at send time, and reports a failed write', async () => {
    // 參數檢查之後（等待核准期間）DB 的聊天室名稱變了：送出時 title 已不是那個聊天室的名稱。
    const changed = setup({ matchTitle: SEND_OTHER_TITLE });
    changed.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await changed.callTool(args([sent1]), false)).toEqual(EXPECTED.targetMismatch);
    expect(changed.logRows()).toEqual(EXPECTED.targetMismatchLogRows);

    const unlogged = setup({ matchTitle: SEND_OTHER_TITLE, failLogState: 'failed' });
    unlogged.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await unlogged.callTool(args([sent1]), false)).toEqual(EXPECTED.targetMismatchUnlogged);
  });

  it('refuses a title that is not the name of that chat before any approval', async () => {
    const ctx = setup({ matchTitle: SEND_OTHER_TITLE });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args([sent1]))).toEqual(invalid('send_target_mismatch'));
    expect(ctx.broker.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target at confirm (approval)', () => {
  it('waits for approval, then sends', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.approve(view.id); });
    const result = output(await ctx.call(args([sent1])));
    expect(result.structuredContent).toEqual(EXPECTED.oneSent);
    expect(ctx.pending.listPending()).toEqual([]);
    expect(ctx.logRows()).toEqual(EXPECTED.approvedLogRows);
  });

  it('returns PERMISSION_DENIED with approval_rejected and logs each item as rejected', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.reject(view.id); });
    expect(await ctx.call(args([sent1, sent2]))).toEqual(denied('approval_rejected'));
    expect(ctx.logRows()).toEqual(EXPECTED.rejectedLogRows);
  });

  it('does not send an approved batch when the stop switch is on at send time', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    ctx.settings.setSendStopped(true);
    expect(await ctx.callTool(args([sent1, sent2]), true)).toEqual(EXPECTED.stoppedAtSend);
  });

  it('keeps the lower code of an approval store failure in the response and send_log', async () => {
    const ctx = setup({ approvalOutcome: FAKE_APPROVAL_STORE_ERROR });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args([sent1]))).toEqual(denied('approval_store_failed:ERR_SQLITE_ERROR'));
    expect(ctx.logRows()).toEqual(EXPECTED.approvalStoreFailedLogRows);
  });

  it('returns send_log_write_failed with the lower code when a rejection cannot be logged, and sends nothing', async () => {
    const ctx = setup({ approvalOutcome: FAKE_APPROVAL_REJECTED, failLogState: 'rejected' });
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await ctx.call(args([sent1]))).toEqual(denied('send_log_write_failed:ERR_SQLITE_ERROR'));
    expect(ctx.logRows()).toEqual([]);
  });
});

describe('send_to_target file items (T6.3)', () => {
  it('sends an image and a file with text, and logs the given path as the text', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    const result = output(await ctx.call(args([sent1, SEND_PATH.sentPng, SEND_PATH.sentPdf])));
    expect(result).toMatchObject(EXPECTED.mediaSent);
    expect(ctx.logRows().slice(3)).toEqual(EXPECTED.mediaSentLogRows);
  });

  it('fails a file that does not pass the file check without touching LINE, and skips the rest', async () => {
    for (const { path, expected, logRows } of FILE_CHECK_FAILURE_CASES) {
      const ctx = setup({ windowFailure: FAKE_WINDOW_NOT_FOUND });
      ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
      expect(output(await ctx.call(args([path, sent1]))).structuredContent).toEqual(expected);
      expect(ctx.logRows().slice(2)).toEqual(logRows);
    }
  });

  it('logs a file item as denied with its path when the chat is read', async () => {
    const ctx = setup();
    expect(await ctx.call(args([SEND_PATH.sentPdf]))).toEqual(denied('permission_read_only'));
    expect(ctx.logRows()).toEqual(EXPECTED.fileDeniedLogRows);
  });

  it('reports a file the dialog may have sent as unknown and never resends it', async () => {
    const ctx = setup();
    ctx.permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(output(await ctx.call(args([SEND_PATH.dialogStuck, SEND_PATH.sentPdf]))).structuredContent).toEqual(EXPECTED.dialogStuck);
  });
});

describe('sendMedia (image: paste → enter → result; file: dialog → result)', () => {
  it('maps each component result to the item state', async () => {
    for (const [path, media, expected] of SEND_MEDIA_CASES) {
      expect(await sendMedia(createFakeMediaPorts(), SEND_TITLE, media, path, signal)).toEqual(expected);
    }
  });
});

describe('sendText (fill → enter → result)', () => {
  it('maps each component result to the item state', async () => {
    for (const [text, expected] of SEND_TEXT_CASES) expect(await sendText(fakePorts, SEND_TITLE, text, signal)).toEqual(expected);
  });
});
