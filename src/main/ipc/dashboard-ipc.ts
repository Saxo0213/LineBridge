// F6 儀表板的 IPC（T4.1～T4.3、T4.5）。
// - 待確認送出（T4.5）：核准、拒絕按下立即生效（F6〈變更確認〉的例外），呼叫 approval broker 的 approve／reject。
// - 同步狀態、送出紀錄（T4.3）：同步狀態由 src/main/index.ts 依事件保存，這裡只回傳；送出紀錄回最近 DASHBOARD_SEND_LOG_LIMIT 筆。
// - 全域停送開關（T4.3）：F6〈變更確認〉的例外，按下就寫入，不分預覽與執行。
// - 事件：把 main 的儀表板事件轉給 renderer（只轉 DASHBOARD_EVENT_TYPES 裡的類型）。訂閱函式由 src/main/index.ts 傳入，不 import events。
// - 聊天室列表、待核准清單、權限變更、預設權限等級。兩種變更都分成預覽與執行兩步（F6〈變更確認〉）：執行只在使用者確認後呼叫，
//   而且預覽之後權限被改過就不寫入。聊天室可以選 default（移除個別設定，使用預設等級）。renderer 傳來的參數一律先驗證；失敗時回錯誤代碼，不傳例外或自由文字。
import { z } from 'zod';
import { ChatTypeSchema } from '../../shared/contracts/account.js';
import { DASHBOARD_EVENT_TYPES, DASHBOARD_PERMISSION_LEVELS, DASHBOARD_SEND_LOG_FILTERED_LIMIT, DASHBOARD_SEND_LOG_LIMIT, IPC_CHANNELS, type DashboardChat,
  type DashboardDefaultPermissionPreview, type DashboardEvent, type DashboardIpcErrorCode, type DashboardIpcResult, type DashboardPendingSend,
  type DashboardPermissionLevel, type DashboardPermissionPreview, type DashboardSendLogEntry } from '../../shared/ipc-contract.js';
import type { DashboardChatRecord, DashboardSendLogRecord, PermissionLevel, SendLogFilter } from '../db/index.js';
import { effectiveLevel, parsePermissionChange } from '../permissions/index.js';
import type { DashboardEventSink, DashboardEventSubscribe, DashboardIpcDeps, DashboardIpcHandlers, DashboardIpcOptions,
  DashboardPendingDecision, DashboardStore, IpcHandleTarget } from './index.js';

const KNOWN_TYPES: ReadonlySet<string> = new Set(DASHBOARD_EVENT_TYPES);

/** 純函式：要轉給 renderer 的事件；不認得的類型回 null（不轉送）。 */
export function dashboardEventForRenderer(event: DashboardEvent): DashboardEvent | null {
  return KNOWN_TYPES.has(event.type) ? event : null;
}

/** 訂閱事件並轉給 renderer；回傳取消訂閱的函式。sink 在沒有視窗時應直接略過。 */
export function forwardDashboardEvents(subscribe: DashboardEventSubscribe, sink: DashboardEventSink): () => void {
  return subscribe((event) => {
    const forwarded = dashboardEventForRenderer(event);
    if (forwarded) sink(IPC_CHANNELS.dashboardEvent, forwarded);
  });
}

const ApplyPermissionSchema = z.strictObject({
  chatType: ChatTypeSchema,
  chatId: z.string().min(1).max(512),
  from: z.enum(DASHBOARD_PERMISSION_LEVELS),
  fromDefault: z.boolean(),
  to: z.enum(DASHBOARD_PERMISSION_LEVELS),
  toDefault: z.boolean(),
});

const DefaultPermissionSchema = z.strictObject({ level: z.enum(DASHBOARD_PERMISSION_LEVELS) });
const ApplyDefaultPermissionSchema = z.strictObject({ from: z.enum(DASHBOARD_PERMISSION_LEVELS), to: z.enum(DASHBOARD_PERMISSION_LEVELS) });

/** 純函式：DB 的一列 → 畫面的一列（沒有個別設定時套用預設等級 defaultLevel）。 */
export function toDashboardChat(record: DashboardChatRecord, defaultLevel: PermissionLevel): DashboardChat {
  return {
    chatType: record.chatType,
    chatId: record.chatId,
    title: record.title,
    unreadCount: record.unreadCount,
    latestMessageAt: record.latestMessageAt === null ? null : new Date(record.latestMessageAt).toISOString(),
    level: effectiveLevel(record.level, defaultLevel),
    levelIsDefault: record.level === null,
  };
}

const SendStoppedSchema = z.strictObject({ stopped: z.boolean() });

/** T4.5：approval broker 的 id 是 crypto.randomUUID()。 */
const PendingDecisionSchema = z.strictObject({ id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) });

const FilterTextSchema = z.string().max(200);
const SendLogFilterSchema = z.strictObject({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  text: FilterTextSchema.optional(),
  chat: FilterTextSchema.optional(),
});

/** 純函式：紀錄頁的篩選條件 → DB 的篩選（時間轉毫秒，空白字串當作沒有條件）；格式不對回 null。undefined 表示沒有篩選。 */
export function parseSendLogFilter(input: unknown): SendLogFilter | null {
  if (input === undefined || input === null) return {};
  const parsed = SendLogFilterSchema.safeParse(input);
  if (!parsed.success) return null;
  const { from, to, text, chat } = parsed.data;
  const filter: SendLogFilter = {};
  if (from) filter.from = Date.parse(from);
  if (to) filter.to = Date.parse(to);
  if (text?.trim()) filter.text = text.trim();
  if (chat?.trim()) filter.chat = chat.trim();
  return filter;
}

/** 純函式：send_log 的一列 → 畫面的一列。 */
export function toDashboardSendLogEntry(record: DashboardSendLogRecord): DashboardSendLogEntry {
  return { id: record.id, chatType: record.chatType, chatId: record.chatId, title: record.title, text: record.text,
    requestedAt: new Date(record.requestedAt).toISOString(), state: record.state, error: record.error };
}

/** 下層錯誤的代碼（例外的 code，或代碼形式的 message）；沒有時為 null。訊息文字不外傳。 */
function causeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code)) return code;
  const message = err instanceof Error ? err.message : null;
  return message && /^[a-z][a-z0-9_]{0,63}$/.test(message) ? message : null;
}

export function createDashboardIpcHandlers(deps: DashboardIpcDeps, options: DashboardIpcOptions = {}): DashboardIpcHandlers {
  const fail = <T>(code: DashboardIpcErrorCode, cause: string | null): DashboardIpcResult<T> => {
    options.onError?.(code, cause);
    return { ok: false, code, cause };
  };
  const run = <T>(code: 'dashboard_read_failed', task: () => DashboardIpcResult<T>): DashboardIpcResult<T> => {
    try {
      return task();
    } catch (err) {
      return fail(code, causeOf(err));
    }
  };
  const chatOf = (store: DashboardStore, record: DashboardChatRecord): DashboardChat => toDashboardChat(record, store.getDefaultLevel());
  return {
    listChats: () => run('dashboard_read_failed', () => {
      const store = deps.store;
      if (!store) return { ok: true, value: [] };
      const defaultLevel = store.getDefaultLevel();
      return { ok: true, value: store.listChats().map((record) => toDashboardChat(record, defaultLevel)) };
    }),
    listPending: () => run('dashboard_read_failed', (): DashboardIpcResult<DashboardPendingSend[]> => ({ ok: true, value: deps.listPending() })),
    previewPermission: (input) => {
      const parsed = parsePermissionChange(input);
      if (!parsed.ok) return fail('dashboard_invalid_input', parsed.code);
      const { chatType, chatId, level } = parsed.change;
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      return run('dashboard_read_failed', (): DashboardIpcResult<DashboardPermissionPreview> => {
        const record = store.getChat(chatType, chatId);
        if (!record) return fail('dashboard_chat_not_found', null);
        const defaultLevel = store.getDefaultLevel();
        const toDefault = level === 'default';
        return { ok: true, value: { chatType, chatId, title: record.title, from: effectiveLevel(record.level, defaultLevel),
          fromDefault: record.level === null, to: toDefault ? defaultLevel : level, toDefault } };
      });
    },
    applyPermission: (input) => {
      const parsed = ApplyPermissionSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      const { chatType, chatId, from, fromDefault, to, toDefault } = parsed.data;
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      let current: DashboardChatRecord | null;
      let defaultLevel: PermissionLevel;
      try {
        current = store.getChat(chatType, chatId);
        defaultLevel = store.getDefaultLevel();
      } catch (err) {
        return fail('dashboard_read_failed', causeOf(err));
      }
      if (!current) return fail('dashboard_chat_not_found', null);
      // 預覽之後個別設定、或預設等級被改過，就不寫入（確認視窗列出的變更已經不準）。
      if (effectiveLevel(current.level, defaultLevel) !== from || (current.level === null) !== fromDefault
        || (toDefault && to !== defaultLevel)) return fail('dashboard_permission_changed', null);
      try {
        if (toDefault) store.clearLevel(chatType, chatId);
        else store.setLevel(chatType, chatId, to);
      } catch (err) {
        return fail('dashboard_write_failed', causeOf(err));
      }
      options.onPermissionChanged?.({ chatType, chatId, from, to });
      // 已經寫入：之後讀不到時回 read_failed（畫面重新讀取列表）。
      return run('dashboard_read_failed', (): DashboardIpcResult<DashboardChat> => {
        const updated = store.getChat(chatType, chatId);
        return updated ? { ok: true, value: chatOf(store, updated) } : fail('dashboard_chat_not_found', null);
      });
    },
    getDefaultPermission: () => {
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      return run('dashboard_read_failed', (): DashboardIpcResult<DashboardPermissionLevel> => ({ ok: true, value: store.getDefaultLevel() }));
    },
    previewDefaultPermission: (input) => {
      const parsed = DefaultPermissionSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      return run('dashboard_read_failed', (): DashboardIpcResult<DashboardDefaultPermissionPreview> => ({ ok: true, value: {
        from: store.getDefaultLevel(), to: parsed.data.level,
        affected: store.listChats().filter((record) => record.level === null).length } }));
    },
    applyDefaultPermission: (input) => {
      const parsed = ApplyDefaultPermissionSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      const { from, to } = parsed.data;
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      let current: PermissionLevel;
      try {
        current = store.getDefaultLevel();
      } catch (err) {
        return fail('dashboard_read_failed', causeOf(err));
      }
      if (current !== from) return fail('dashboard_permission_changed', null);
      try {
        store.setDefaultLevel(to);
      } catch (err) {
        return fail('dashboard_write_failed', causeOf(err));
      }
      options.onDefaultPermissionChanged?.({ from, to });
      return run('dashboard_read_failed', (): DashboardIpcResult<DashboardPermissionLevel> => ({ ok: true, value: store.getDefaultLevel() }));
    },
    getSyncSnapshot: () => run('dashboard_read_failed', () => ({ ok: true, value: deps.getSyncSnapshot() })),
    listSendLog: (input) => {
      const filter = parseSendLogFilter(input);
      if (!filter) return fail('dashboard_invalid_input', null);
      const limit = Object.keys(filter).length > 0 ? DASHBOARD_SEND_LOG_FILTERED_LIMIT : DASHBOARD_SEND_LOG_LIMIT;
      return run('dashboard_read_failed', () => ({ ok: true,
        value: deps.store?.listSendLog(limit, filter).map(toDashboardSendLogEntry) ?? [] }));
    },
    getSendStopped: () => {
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      return run('dashboard_read_failed', (): DashboardIpcResult<boolean> => ({ ok: true, value: store.isSendStopped() }));
    },
    setSendStopped: (input) => {
      const parsed = SendStoppedSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      const store = deps.store;
      if (!store) return fail('dashboard_unavailable', null);
      try {
        store.setSendStopped(parsed.data.stopped);
      } catch (err) {
        return fail('dashboard_write_failed', causeOf(err));
      }
      options.onSendStoppedChanged?.(parsed.data.stopped);
      return run('dashboard_read_failed', (): DashboardIpcResult<boolean> => ({ ok: true, value: store.isSendStopped() }));
    },
    approvePending: (input) => decidePending(input, 'approve'),
    rejectPending: (input) => decidePending(input, 'reject'),
  };

  /** T4.5：核准元件的結果 → IPC 結果（F6〈變更確認〉的例外：按下立即生效）。 */
  function decidePending(input: unknown, decision: DashboardPendingDecision): DashboardIpcResult<null> {
    const parsed = PendingDecisionSchema.safeParse(input);
    if (!parsed.success) return fail('dashboard_invalid_input', null);
    let result: ReturnType<DashboardIpcDeps['decidePending']>;
    try {
      result = deps.decidePending(parsed.data.id, decision);
    } catch (err) {
      return fail('dashboard_write_failed', causeOf(err));
    }
    if (result === null) return fail('dashboard_unavailable', null);
    if (result.ok) {
      options.onPendingDecided?.(decision);
      return { ok: true, value: null };
    }
    // 下層代碼保留在 cause（M4 里程碑審查 P2）。
    if (result.code === 'approval_not_pending') return fail('dashboard_pending_not_found', result.code);
    if (result.code === 'approval_expired') return fail('dashboard_pending_expired', result.code);
    const cause = 'cause' in result ? result.cause : undefined;
    return fail('dashboard_write_failed', cause ? `${result.code}:${cause}` : result.code);
  }
}

export function registerDashboardIpc(target: IpcHandleTarget, handlers: DashboardIpcHandlers): void {
  target.handle(IPC_CHANNELS.dashboardListChats, () => handlers.listChats());
  target.handle(IPC_CHANNELS.dashboardListPending, () => handlers.listPending());
  target.handle(IPC_CHANNELS.dashboardPreviewPermission, (_event, input) => handlers.previewPermission(input));
  target.handle(IPC_CHANNELS.dashboardApplyPermission, (_event, input) => handlers.applyPermission(input));
  target.handle(IPC_CHANNELS.dashboardGetDefaultPermission, () => handlers.getDefaultPermission());
  target.handle(IPC_CHANNELS.dashboardPreviewDefaultPermission, (_event, input) => handlers.previewDefaultPermission(input));
  target.handle(IPC_CHANNELS.dashboardApplyDefaultPermission, (_event, input) => handlers.applyDefaultPermission(input));
  target.handle(IPC_CHANNELS.dashboardGetSyncSnapshot, () => handlers.getSyncSnapshot());
  target.handle(IPC_CHANNELS.dashboardListSendLog, (_event, input: unknown) => handlers.listSendLog(input));
  target.handle(IPC_CHANNELS.dashboardGetSendStopped, () => handlers.getSendStopped());
  target.handle(IPC_CHANNELS.dashboardSetSendStopped, (_event, input) => handlers.setSendStopped(input));
  target.handle(IPC_CHANNELS.dashboardApprovePending, (_event, input) => handlers.approvePending(input));
  target.handle(IPC_CHANNELS.dashboardRejectPending, (_event, input) => handlers.rejectPending(input));
}
