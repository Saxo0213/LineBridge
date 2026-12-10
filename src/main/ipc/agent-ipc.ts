// F9 儀表板的 IPC：「來電與 agent」分頁（設定、測試）、agent 的工具詢問卡片、「可接聽」開關（LineBridge 新寫）。
// - 儲存分成預覽與執行（F6〈變更確認〉）：預覽列出改變的欄位；執行時設定已經和預覽的 from 不同就不寫入（dashboard_config_changed）。
// - 設定的格式檢查、測試、工具詢問、call_answer 讀寫都由 src/main/index.ts 注入；ipc 不 import agent、call。
// - 工具詢問的按鈕本身就是決定（同 T4.5 待確認送出）。
import { z } from 'zod';
import { ChatTypeSchema } from '../../shared/contracts/account.js';
import { AGENT_CONFIG_FIELDS, IPC_CHANNELS, SYSTEM_DEFAULT_CAPTURE_DEVICE, type AgentConfigField, type AgentConfigView, type AgentRegistrationList, type CallAnswerList,
  type CaptureDeviceList, type DashboardIpcErrorCode, type DashboardIpcResult } from '../../shared/ipc-contract.js';
import type { AgentIpcDeps, AgentIpcHandlers, AgentIpcOptions, IpcHandleTarget } from './index.js';

/** 純函式：兩份設定之間改變的欄位（順序固定）。from 是 null 時全部欄位都算改變。 */
export function diffAgentConfig(from: AgentConfigView | null, to: AgentConfigView): AgentConfigField[] {
  return AGENT_CONFIG_FIELDS.filter((field) => from === null || JSON.stringify(from[field]) !== JSON.stringify(to[field]));
}

const ConfigObjectSchema = z.record(z.string(), z.unknown());
const ApplySchema = z.strictObject({ from: ConfigObjectSchema.nullable(), to: ConfigObjectSchema });
const QuestionSchema = z.strictObject({ id: z.uuid(), decision: z.enum(['allow', 'reject']) });
const hasControl = (value: string): boolean => [...value].some((char) => (char.codePointAt(0) ?? 0) < 0x20);
const NameSchema = z.string().max(100).refine((value) => value.trim().length > 0 && !hasControl(value));
const RegisterSchema = z.strictObject({ name: NameSchema });
const ApplyRegisterSchema = z.strictObject({ name: NameSchema, accountFolder: z.string().regex(/^a\d{1,4}$/) });
const RevokeSchema = z.strictObject({ id: z.uuid() });
const CallAnswerSchema = z.strictObject({ chatType: ChatTypeSchema, chatId: z.string().min(1).max(512), on: z.boolean().nullable() });
const CallAnswerApplySchema = z.strictObject({ chatType: ChatTypeSchema, chatId: z.string().min(1).max(512),
  from: z.boolean().nullable(), to: z.boolean().nullable() }).refine((value) => value.from !== value.to);
const DefaultAnswerSchema = z.strictObject({ on: z.boolean() });
const DefaultAnswerApplySchema = z.strictObject({ from: z.boolean(), to: z.boolean() }).refine((value) => value.from !== value.to);
const DeviceIdSchema = z.string().min(1).max(512).refine((value) => !hasControl(value));
const CaptureDeviceApplySchema = z.strictObject({ from: DeviceIdSchema.nullable(), to: DeviceIdSchema }).refine((value) => value.from !== value.to);
const CaptureDeviceTestSchema = z.strictObject({ id: DeviceIdSchema });

function sameConfig(a: AgentConfigView | null, b: AgentConfigView | null): boolean {
  return a === null || b === null ? a === b : diffAgentConfig(a, b).length === 0;
}

export function createAgentIpcHandlers(deps: AgentIpcDeps, options: AgentIpcOptions = {}): AgentIpcHandlers {
  const fail = <T>(code: DashboardIpcErrorCode, cause: string | null = null): DashboardIpcResult<T> => {
    options.onError?.(code, cause);
    return { ok: false, code, cause };
  };
  const guard = <T>(code: 'dashboard_read_failed' | 'dashboard_write_failed', task: () => DashboardIpcResult<T>): DashboardIpcResult<T> => {
    try { return task(); } catch { return fail(code); }
  };
  const status = () => guard('dashboard_read_failed', () => ({ ok: true as const, value: deps.status() }));
  const answerList = (): DashboardIpcResult<CallAnswerList> => guard('dashboard_read_failed',
    () => ({ ok: true as const, value: { defaultOn: deps.getDefaultCallAnswer(), items: deps.listCallAnswer() } }));
  const registrations = (): DashboardIpcResult<AgentRegistrationList> => guard('dashboard_read_failed',
    () => ({ ok: true as const, value: { account: deps.currentAccount(), items: deps.listRegistrations() } }));
  const deviceList = async (): Promise<DashboardIpcResult<CaptureDeviceList>> => {
    try {
      const devices = await deps.listCaptureDevices();
      if (!devices) return fail('dashboard_read_failed', 'media_unavailable');
      return { ok: true, value: { selected: deps.getCaptureDevice(), devices } };
    } catch {
      return fail('dashboard_read_failed');
    }
  };
  const validate = (input: unknown): { ok: true; config: AgentConfigView } | { ok: false; result: DashboardIpcResult<never> } => {
    const checked = deps.validateConfig(input);
    return checked.ok ? checked : { ok: false, result: fail('dashboard_agent_config_invalid', checked.code) };
  };

  return {
    getStatus: status,
    previewConfig: (input) => {
      const checked = validate(input);
      if (!checked.ok) return checked.result;
      return guard('dashboard_read_failed', () => {
        const from = deps.status().config;
        return { ok: true, value: { from, to: checked.config, changes: diffAgentConfig(from, checked.config) } };
      });
    },
    applyConfig: (input) => {
      const parsed = ApplySchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const to = validate(parsed.data.to);
      if (!to.ok) return to.result;
      let from: AgentConfigView | null = null;
      if (parsed.data.from !== null) {
        const checked = validate(parsed.data.from);
        if (!checked.ok) return checked.result;
        from = checked.config;
      }
      const current = guard('dashboard_read_failed', () => ({ ok: true as const, value: deps.status().config }));
      if (!current.ok) return current;
      if (!sameConfig(current.value, from)) return fail('dashboard_config_changed');
      const written = guard('dashboard_write_failed', () => { deps.writeConfig(to.config); return { ok: true as const, value: null }; });
      if (!written.ok) return written;
      options.onConfigChanged?.(diffAgentConfig(from, to.config));
      return status();
    },
    test: async (input) => {
      const checked = validate(input);
      if (!checked.ok) return checked.result;
      try {
        return { ok: true, value: await deps.testConfig(checked.config) };
      } catch {
        return { ok: true, value: { ok: false, code: 'agent_test_failed' } };
      }
    },
    listQuestions: () => guard('dashboard_read_failed', () => ({ ok: true, value: deps.listQuestions() })),
    decideQuestion: (input) => {
      const parsed = QuestionSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      if (!deps.decideQuestion(parsed.data.id, parsed.data.decision)) return fail('dashboard_question_not_found');
      options.onQuestionDecided?.(parsed.data.decision);
      return { ok: true, value: null };
    },
    listRegistrations: () => registrations(),
    previewRegister: (input) => {
      const parsed = RegisterSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const account = deps.currentAccount();
      if (!account.verified) return fail('dashboard_account_unverified');
      return { ok: true, value: { name: parsed.data.name.trim(), accountFolder: account.folder } };
    },
    applyRegister: (input) => {
      const parsed = ApplyRegisterSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const account = deps.currentAccount();
      if (!account.verified) return fail('dashboard_account_unverified');
      // 確認視窗列的是預覽時的帳號；之後 LINE 帳號換了就不登記。
      if (account.folder !== parsed.data.accountFolder) return fail('dashboard_config_changed');
      const result = guard('dashboard_write_failed', () => ({ ok: true as const, value: deps.register(parsed.data.name.trim(), account.folder) }));
      if (result.ok) options.onRegistrationChanged?.({ action: 'register', accountFolder: account.folder });
      return result;
    },
    previewRevoke: (input) => {
      const parsed = RevokeSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      return guard('dashboard_read_failed', () => {
        const found = deps.listRegistrations().find((item) => item.id === parsed.data.id);
        return found ? { ok: true, value: found } : fail('dashboard_registration_not_found');
      });
    },
    applyRevoke: (input) => {
      const parsed = RevokeSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const found = guard('dashboard_read_failed', () => ({ ok: true as const,
        value: deps.listRegistrations().find((item) => item.id === parsed.data.id) ?? null }));
      if (!found.ok) return found;
      if (!found.value) return fail('dashboard_registration_not_found');
      const removed = guard('dashboard_write_failed', () => ({ ok: true as const, value: deps.revoke(parsed.data.id) }));
      if (!removed.ok) return removed;
      if (!removed.value) return fail('dashboard_registration_not_found');
      options.onRegistrationChanged?.({ action: 'revoke', accountFolder: found.value.accountFolder });
      return registrations();
    },
    listCallAnswer: () => answerList(),
    previewCallAnswer: (input) => {
      const parsed = CallAnswerSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const { chatType, chatId, on } = parsed.data;
      return guard('dashboard_read_failed', () => {
        const title = deps.chatTitle(chatType, chatId);
        if (title === null) return fail('dashboard_chat_not_found');
        const from = deps.getCallAnswer(chatType, chatId);
        if (from === on) return fail('dashboard_invalid_input');
        return { ok: true, value: { chatType, chatId, title, from, to: on, defaultOn: deps.getDefaultCallAnswer() } };
      });
    },
    applyCallAnswer: (input) => {
      const parsed = CallAnswerApplySchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const { chatType, chatId, from, to } = parsed.data;
      const checked = guard('dashboard_read_failed', (): DashboardIpcResult<null> => {
        if (deps.chatTitle(chatType, chatId) === null) return fail('dashboard_chat_not_found');
        // 確認視窗列的是「from → to」；目前已經不是 from 表示預覽之後被改過。
        return deps.getCallAnswer(chatType, chatId) !== from ? fail('dashboard_config_changed') : { ok: true, value: null };
      });
      if (!checked.ok) return checked;
      const written = guard('dashboard_write_failed', () => { deps.setCallAnswer(chatType, chatId, to); return { ok: true as const, value: null }; });
      if (!written.ok) return written;
      options.onCallAnswerChanged?.({ chatType, on: to });
      return answerList();
    },
    previewDefaultCallAnswer: (input) => {
      const parsed = DefaultAnswerSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      return guard('dashboard_read_failed', () => {
        const from = deps.getDefaultCallAnswer();
        if (from === parsed.data.on) return fail('dashboard_invalid_input');
        return { ok: true, value: { from, to: parsed.data.on, affected: deps.countDefaultCallAnswer() } };
      });
    },
    applyDefaultCallAnswer: (input) => {
      const parsed = DefaultAnswerApplySchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const { from, to } = parsed.data;
      const current = guard('dashboard_read_failed', () => ({ ok: true as const, value: deps.getDefaultCallAnswer() }));
      if (!current.ok) return current;
      if (current.value !== from) return fail('dashboard_config_changed');
      const written = guard('dashboard_write_failed', () => { deps.setDefaultCallAnswer(to); return { ok: true as const, value: null }; });
      if (!written.ok) return written;
      options.onCallAnswerChanged?.({ chatType: null, on: to });
      return answerList();
    },
    listCaptureDevices: () => deviceList(),
    applyCaptureDevice: async (input) => {
      const parsed = CaptureDeviceApplySchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      const { from, to } = parsed.data;
      const list = await deviceList();
      if (!list.ok) return list;
      if (to !== SYSTEM_DEFAULT_CAPTURE_DEVICE && !list.value.devices.some((device) => device.id === to)) return fail('dashboard_invalid_input');
      if (list.value.selected !== from) return fail('dashboard_config_changed');
      const written = guard('dashboard_write_failed', () => { deps.setCaptureDevice(to); return { ok: true as const, value: null }; });
      if (!written.ok) return written;
      options.onCaptureDeviceChanged?.();
      return { ok: true, value: { ...list.value, selected: to } };
    },
    testCaptureDevice: async (input) => {
      const parsed = CaptureDeviceTestSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input');
      try {
        return { ok: true, value: await deps.testCaptureDevice(parsed.data.id) };
      } catch {
        return { ok: true, value: { ok: false, code: 'media_failed' } };
      }
    },
  };
}

export function registerAgentIpc(target: IpcHandleTarget, handlers: AgentIpcHandlers): void {
  target.handle(IPC_CHANNELS.agentGetStatus, () => handlers.getStatus());
  target.handle(IPC_CHANNELS.agentPreviewConfig, (_event, input) => handlers.previewConfig(input));
  target.handle(IPC_CHANNELS.agentApplyConfig, (_event, input) => handlers.applyConfig(input));
  target.handle(IPC_CHANNELS.agentTest, (_event, input) => handlers.test(input));
  target.handle(IPC_CHANNELS.agentListQuestions, () => handlers.listQuestions());
  target.handle(IPC_CHANNELS.agentDecideQuestion, (_event, input) => handlers.decideQuestion(input));
  target.handle(IPC_CHANNELS.agentListRegistrations, () => handlers.listRegistrations());
  target.handle(IPC_CHANNELS.agentPreviewRegister, (_event, input) => handlers.previewRegister(input));
  target.handle(IPC_CHANNELS.agentApplyRegister, (_event, input) => handlers.applyRegister(input));
  target.handle(IPC_CHANNELS.agentPreviewRevoke, (_event, input) => handlers.previewRevoke(input));
  target.handle(IPC_CHANNELS.agentApplyRevoke, (_event, input) => handlers.applyRevoke(input));
  target.handle(IPC_CHANNELS.callListAnswer, () => handlers.listCallAnswer());
  target.handle(IPC_CHANNELS.callPreviewAnswer, (_event, input) => handlers.previewCallAnswer(input));
  target.handle(IPC_CHANNELS.callApplyAnswer, (_event, input) => handlers.applyCallAnswer(input));
  target.handle(IPC_CHANNELS.callPreviewDefaultAnswer, (_event, input) => handlers.previewDefaultCallAnswer(input));
  target.handle(IPC_CHANNELS.callApplyDefaultAnswer, (_event, input) => handlers.applyDefaultCallAnswer(input));
  target.handle(IPC_CHANNELS.callListCaptureDevices, () => handlers.listCaptureDevices());
  target.handle(IPC_CHANNELS.callApplyCaptureDevice, (_event, input) => handlers.applyCaptureDevice(input));
  target.handle(IPC_CHANNELS.callTestCaptureDevice, (_event, input) => handlers.testCaptureDevice(input));
}
