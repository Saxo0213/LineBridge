// T5.5 send_to_target：給定 JSON-RPC 呼叫、權限設定與假的 UIA 元件結果，斷言 dispatcher 的回應與 send_log、pending_sends 的資料列。
// UIA 元件用假資料（依文字回傳固定結果），佇列間隔為 0；不斷言呼叫次數或順序（ASTRA_REVIEW §2.5）。只用假資料（tests/fixtures/send-to-target-data.ts）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PendingSendRepository } from '../../src/main/db/repositories/pending-sends.ts';
import { PermissionRepository, type PermissionLevel } from '../../src/main/db/repositories/permissions.ts';
import { SendLogRepository } from '../../src/main/db/repositories/send-log.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { createSendApprovalGate, createSendToTargetTool, createToolRegistry, McpDispatcher, sendMedia, sendText,
  type SendMediaPorts, type SendTextPorts } from '../../src/main/mcp/index.ts';
import { createApprovalBroker, createPermissionGuard, createSendRecheck, type PermissionStore } from '../../src/main/permissions/index.ts';
import { approvalLogState, createSendLogger, createSendQueue, SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_MCP_CONFIG, rpcToolsCall } from '../fixtures/mcp.ts';
import { FAKE_COMMUNITY, FAKE_GROUP, FAKE_THREAD } from '../fixtures/permissions.ts';
import { FAKE_SEND_FILES } from '../fixtures/send-file.ts';
import { APPROVAL_REQUIRED_CODE, FAKE_APPROVAL_CONFIG, FAKE_LOG_FAILURE, FAKE_SEND_QUEUE_CONFIG, FAKE_SEND_RATE_LIMIT, FAKE_UIA_FAILURES,
  FAKE_TIMER_ID, FAKE_UIA_OK, FAKE_WINDOW_FOUND, FILE_CHECK_FAILURE_CASES, INVALID_SEND_INPUTS, MAX_TEXTS, mediaPortResponses, SEND_CASES,
  SEND_GUARD_CONFIG, SEND_LOG_QUERY_LIMIT, SEND_MEDIA_CASES, SEND_PATH, SEND_TEXT, SEND_TEXT_CASES, SEND_TITLE, SEND_TOOL_NAME, sendItems,
  textPortResponses, TOO_MANY_TEXTS, type SendSetupOptions, EXPECTED_NO_ROWS, FAKE_NO_CURRENT_PATH, FAKE_NO_EXPECTATION } from '../fixtures/send-to-target-data.ts';

const signal = new AbortController().signal;

const fakePorts: SendTextPorts = {
  fillText: (_title, text) => Promise.resolve(textPortResponses(text).fill),
  pressEnter: (_title, text) => Promise.resolve(textPortResponses(text).enter),
  checkResult: (_title, text) => Promise.resolve(textPortResponses(text).check),
};

/** 假的檔案（T6.3）：路徑決定檔案檢查與各元件的結果（tests/fixtures/send-file.ts）。 */
const FAKE_FILES = FAKE_SEND_FILES;

/** 假的圖片、檔案元件。pressImageEnter、checkMedia 不帶路徑：用這一項貼上或選檔時的路徑決定結果。 */
function createFakeMediaPorts(): SendMediaPorts {
  let current = FAKE_NO_CURRENT_PATH;
  return {
    inspectFile: (path) => {
      const check = FAKE_FILES[path]?.check ?? FAKE_UIA_FAILURES.fileInvalid;
      return check.ok ? { ...check, path } : check;
    },
    pasteImage: (_title, path) => {
      current = path;
      return Promise.resolve(mediaPortResponses(current).paste);
    },
    pressImageEnter: () => Promise.resolve(mediaPortResponses(current).enter),
    sendFile: (_title, path) => {
      current = path;
      return Promise.resolve(mediaPortResponses(current).dialog);
    },
    checkMedia: () => Promise.resolve(mediaPortResponses(current).check),
  };
}

function args(texts: string[], target = FAKE_GROUP, title = SEND_TITLE) {
  return { title, chatType: target.chatType, chatId: target.chatId, items: sendItems(texts) };
}

/** 假的預期內容（送出工具不看內容，原樣交給找聊天室窗）。 */
interface FakeExpectation { title: string }

function setup(options: SendSetupOptions) {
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
  const broker = createApprovalBroker({ store: pending, config: FAKE_APPROVAL_CONFIG, setTimer: () => FAKE_TIMER_ID, clearTimer: () => undefined });
  const matchTitle = options.matchTitle ?? SEND_TITLE;
  const tool = createSendToTargetTool<FakeExpectation>({
    ...fakePorts,
    ...createFakeMediaPorts(),
    // 前景讀取失敗、還原失敗都不影響結果（送出結果和 send_log 照常）。
    captureForeground: () => Promise.reject(new Error('fake_foreground_unavailable')),
    restoreForeground: () => Promise.reject(new Error('fake_restore_failed')),
    expectations: (title) => (title === matchTitle ? { title } : FAKE_NO_EXPECTATION),
    findWindow: () => Promise.resolve(options.window ?? FAKE_WINDOW_FOUND),
    checkState: () => Promise.resolve(FAKE_UIA_OK),
    recheck: createSendRecheck(store, SEND_GUARD_CONFIG),
    mentionCandidates: () => ({ members: [], selfMid: null }),
    queue: createSendQueue(FAKE_SEND_QUEUE_CONFIG, { delay: () => Promise.resolve() }),
    log,
  });
  const dispatcher = new McpDispatcher({
    config: FAKE_MCP_CONFIG,
    tools: createToolRegistry([tool]),
    rateLimiter: new SlidingWindowRateLimiter(FAKE_SEND_RATE_LIMIT),
    guard: createPermissionGuard({ store, config: SEND_GUARD_CONFIG }),
    approval: createSendApprovalGate({ approvalRequiredCode: APPROVAL_REQUIRED_CODE,
      request: (request, abort) => (options.approvalOutcome ? Promise.resolve(options.approvalOutcome) : broker.request(request, abort)),
      logState: approvalLogState, log }),
  });
  /** 設定聊天室的權限等級（預設 FAKE_GROUP）。 */
  const setLevel = (level: PermissionLevel, target = FAKE_GROUP) => permissions.setLevel(target.chatType, target.chatId, level);
  /** send_log 由舊到新：[文字, 狀態, error]。 */
  const logRows = () => sendLog.listRecent(SEND_LOG_QUERY_LIMIT).reverse().map((row) => [row.text, row.state, row.error]);
  const call = async (callArgs: Record<string, unknown>) => dispatcher.handleExternalJsonRpc(rpcToolsCall(SEND_TOOL_NAME, callArgs));
  /** 直接呼叫工具（不經 dispatcher 的參數檢查與權限判斷），approved＝這一批是否核准過。 */
  const callTool = (callArgs: Record<string, unknown>, approved: boolean) =>
    tool.call(callArgs, new AbortController().signal, { approved });
  return { settings, broker, pending, setLevel, logRows, call, callTool };
}

function output(result: Awaited<ReturnType<ReturnType<typeof setup>['call']>>) {
  return (result.body?.result as { structuredContent: unknown; isError: boolean });
}

const { sent1, sent2, unknown } = SEND_TEXT;

describe('send_to_target permission checks (T5.5 驗收)', () => {
  it('returns PERMISSION_DENIED for a read chat, including a chat that was never set, and logs each item as denied', async () => {
    const c = SEND_CASES.readDenied;
    const ctx = setup(c.options);
    expect(await ctx.call(args([sent1, sent2]))).toEqual(c.unsetExpected);
    ctx.setLevel(c.readLevel);
    expect(await ctx.call(args([sent1]))).toEqual(c.readExpected);
    ctx.setLevel(c.hiddenLevel);
    expect(await ctx.call(args([sent1]))).toEqual(c.hiddenExpected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('refuses to send while the global stop switch is on, at auto and at confirm', async () => {
    const c = SEND_CASES.stopped;
    const ctx = setup(c.options);
    ctx.settings.setSendStopped(c.stopped);
    for (const level of c.levels) {
      ctx.setLevel(level);
      expect(await ctx.call(args([sent1]))).toEqual(c.expected);
    }
    expect(ctx.broker.listPending()).toEqual(EXPECTED_NO_ROWS);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('sends to community and thread chats at auto', async () => {
    const ctx = setup({});
    for (const target of [FAKE_COMMUNITY, FAKE_THREAD]) {
      ctx.setLevel('auto', target);
      const result = output(await ctx.call(args([sent1], target)));
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual({ results: [{ index: 0, state: 'sent' }] });
    }
    expect(ctx.logRows()).toEqual([
      [sent1, 'queued', null], [sent1, 'sent', null],
      [sent1, 'queued', null], [sent1, 'sent', null],
    ]);
  });

  it('refuses more than 10 items before any permission check or approval', async () => {
    const c = SEND_CASES.tooMany;
    const ctx = setup(c.options);
    expect(await ctx.call(args(TOO_MANY_TEXTS))).toEqual(c.expected);
    ctx.setLevel(c.confirmLevel);
    expect(await ctx.call(args(TOO_MANY_TEXTS))).toEqual(c.expected);
    expect(ctx.broker.listPending()).toEqual(EXPECTED_NO_ROWS);
    expect(ctx.logRows()).toEqual(EXPECTED_NO_ROWS);
    ctx.setLevel(c.autoLevel);
    expect(output(await ctx.call(args(MAX_TEXTS))).isError).toBe(c.maxTextsIsError);
  });

  it('refuses invalid arguments (no items, line breaks, other item types, extra fields)', async () => {
    const c = SEND_CASES.invalidInput;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    for (const { texts, override } of INVALID_SEND_INPUTS) {
      expect(await ctx.call({ ...args(texts), ...override })).toEqual(c.expected);
    }
    expect(ctx.logRows()).toEqual(EXPECTED_NO_ROWS);
  });
});

describe('send_to_target results and send_log', () => {
  it('sends every item at auto and logs queued then sent for each', async () => {
    const c = SEND_CASES.autoSent;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    const result = output(await ctx.call(args([sent1, sent2])));
    expect(result).toMatchObject(c.expected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('skips the rest after an unknown item and never resends it', async () => {
    const c = SEND_CASES.unknownSkip;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    const result = output(await ctx.call(args([sent1, unknown, sent2])));
    expect(result.structuredContent).toEqual(c.expected);
    expect(ctx.logRows().slice(3)).toEqual(c.logRows);
  });

  it('reports the window finder code as failed when the chat cannot be opened, and keeps the lower code in send_log', async () => {
    const c = SEND_CASES.windowFailed;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    const result = output(await ctx.call(args([sent1, sent2])));
    expect(result.structuredContent).toEqual(c.expected);
    expect(ctx.logRows().slice(2)).toEqual(c.logRows);
  });

  it('does not send an item of an unapproved batch when the chat is confirm at send time, but sends an approved batch', async () => {
    const c = SEND_CASES.confirmAtSend;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(await ctx.callTool(args([sent1, sent2]), c.unapproved)).toEqual(c.unapprovedExpected);
    expect(await ctx.callTool(args([sent1]), c.approved)).toEqual(c.approvedExpected);
  });

  it('does not send when the chat is read at send time, even for an approved batch', async () => {
    const c = SEND_CASES.readAtSend;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(await ctx.callTool(args([sent1]), c.approved)).toEqual(c.expected);
  });

  it('sends nothing when queued cannot be written, and keeps the lower code', async () => {
    const c = SEND_CASES.queuedLogFailed;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([sent1, sent2]))).structuredContent).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(EXPECTED_NO_ROWS);
  });

  it('reports the real results with send_log_write_failed and the lower code when a result cannot be written', async () => {
    const c = SEND_CASES.sentLogFailed;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([sent1]))).structuredContent).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('sends one item only when the chat has same-name chats, and marks the rest send_same_name_single_item', async () => {
    const c = SEND_CASES.sameNameSingle;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([sent1, sent2, sent1]))).structuredContent).toEqual(c.expected);
    expect(ctx.logRows().slice(3)).toEqual(c.logRows);
  });

  it('uses the usual skip code when the same-name item itself was not sent', async () => {
    const c = SEND_CASES.sameNameUnknown;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([unknown, sent1]))).structuredContent).toEqual(c.expected);
  });

  it('sends one item normally when the chat has same-name chats', async () => {
    const c = SEND_CASES.sameNameOne;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([sent1]))).structuredContent).toEqual(c.expected);
  });

  it('logs each item as failed when the title is no longer the chat name at send time, and reports a failed write', async () => {
    // 參數檢查之後（等待核准期間）DB 的聊天室名稱變了：送出時 title 已不是那個聊天室的名稱。
    const c = SEND_CASES.targetChangedAtSend;
    const changed = setup(c.options);
    changed.setLevel(c.level);
    expect(await changed.callTool(args([sent1]), c.approved)).toEqual(c.expected);
    expect(changed.logRows()).toEqual(c.logRows);

    const unlogged = setup(c.unloggedOptions);
    unlogged.setLevel(c.level);
    expect(await unlogged.callTool(args([sent1]), c.approved)).toEqual(c.unloggedExpected);
  });

  it('refuses a title that is not the name of that chat before any approval', async () => {
    const c = SEND_CASES.targetMismatch;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(await ctx.call(args([sent1]))).toEqual(c.expected);
    expect(ctx.broker.listPending()).toEqual(EXPECTED_NO_ROWS);
    expect(ctx.logRows()).toEqual(EXPECTED_NO_ROWS);
  });
});

describe('send_to_target at confirm (approval)', () => {
  it('waits for approval, then sends', async () => {
    const c = SEND_CASES.approved;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.approve(view.id); });
    const result = output(await ctx.call(args([sent1])));
    expect(result.structuredContent).toEqual(c.expected);
    expect(ctx.pending.listPending()).toEqual(EXPECTED_NO_ROWS);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('returns PERMISSION_DENIED with approval_rejected and logs each item as rejected', async () => {
    const c = SEND_CASES.rejected;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    ctx.broker.onPendingSendCreated((view) => { ctx.broker.reject(view.id); });
    expect(await ctx.call(args([sent1, sent2]))).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('does not send an approved batch when the stop switch is on at send time', async () => {
    const c = SEND_CASES.stoppedAtSend;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    ctx.settings.setSendStopped(c.stopped);
    expect(await ctx.callTool(args([sent1, sent2]), c.approved)).toEqual(c.expected);
  });

  it('keeps the lower code of an approval store failure in the response and send_log', async () => {
    const c = SEND_CASES.approvalStoreFailed;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(await ctx.call(args([sent1]))).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('returns send_log_write_failed with the lower code when a rejection cannot be logged, and sends nothing', async () => {
    const c = SEND_CASES.rejectionUnlogged;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(await ctx.call(args([sent1]))).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(EXPECTED_NO_ROWS);
  });
});

describe('send_to_target file items (T6.3)', () => {
  it('sends an image and a file with text, and logs the given path as the text', async () => {
    const c = SEND_CASES.mediaSent;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    const result = output(await ctx.call(args([sent1, SEND_PATH.sentPng, SEND_PATH.sentPdf])));
    expect(result).toMatchObject(c.expected);
    expect(ctx.logRows().slice(3)).toEqual(c.logRows);
  });

  it('fails a file that does not pass the file check without touching LINE, and skips the rest', async () => {
    const c = SEND_CASES.fileCheckFailure;
    for (const { path, expected, logRows } of FILE_CHECK_FAILURE_CASES) {
      const ctx = setup(c.options);
      ctx.setLevel(c.level);
      expect(output(await ctx.call(args([path, sent1]))).structuredContent).toEqual(expected);
      expect(ctx.logRows().slice(2)).toEqual(logRows);
    }
  });

  it('logs a file item as denied with its path when the chat is read', async () => {
    const c = SEND_CASES.fileDenied;
    const ctx = setup(c.options);
    expect(await ctx.call(args([SEND_PATH.sentPdf]))).toEqual(c.expected);
    expect(ctx.logRows()).toEqual(c.logRows);
  });

  it('reports a file the dialog may have sent as unknown and never resends it', async () => {
    const c = SEND_CASES.dialogStuck;
    const ctx = setup(c.options);
    ctx.setLevel(c.level);
    expect(output(await ctx.call(args([SEND_PATH.dialogStuck, SEND_PATH.sentPdf]))).structuredContent).toEqual(c.expected);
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
