// T4.4 資料管理與 MCP client 設定的 IPC（F6〈畫面區塊〉〈變更確認〉、SPEC §4、F4）。LineBridge 新寫。
// - 開啟資料資料夾：不改變任何東西，不需確認。
// - 清除所有資料、寫入 MCP 設定：分成預覽與執行兩步，執行只在使用者確認後呼叫；執行時核對預覽內容，不一致就不做。
// 實際動作（shell.openPath、重新啟動、McpLocalClients）由 src/main/index.ts 注入；ipc 不 import mcp。
// renderer 傳來的參數一律先驗證；失敗時回錯誤代碼，不回自由文字。
// T8.1：變更介面語言（F7）。使用者在確認視窗按確認後才呼叫；寫入 settings 失敗時回 dashboard_write_failed。
import { z } from 'zod';
import { IPC_CHANNELS, MCP_CLIENT_KINDS, type DashboardIpcErrorCode, type DashboardIpcResult, type McpClientConfigPlan,
  type McpClientConfigResult } from '../../shared/ipc-contract.js';
import { LOCALES } from '../../shared/i18n/index.js';
import type { DataIpcDeps, DataIpcHandlers, DataIpcOptions, IpcHandleTarget } from './index.js';

const ClearInputSchema = z.strictObject({ dataDir: z.string().min(1).max(1024) });
const ClientSchema = z.enum(MCP_CLIENT_KINDS);
const PathSchema = z.string().min(1).max(1024);
const EntrySchema = z.discriminatedUnion('client', [
  z.strictObject({ client: z.literal('claude'), serverName: z.string().min(1).max(64), transport: z.literal('stdio'),
    command: z.string().min(1).max(1024), args: z.array(PathSchema).max(8), env: z.record(z.string().max(64), z.string().max(1024)) }),
  z.strictObject({ client: z.literal('codex'), serverName: z.string().min(1).max(64), transport: z.literal('http'), url: z.string().min(1).max(256) }),
]);
const PlanSchema = z.strictObject({
  client: ClientSchema,
  filePath: PathSchema,
  fileExists: z.boolean(),
  action: z.enum(['add', 'replace']),
  entry: EntrySchema,
  backupPath: PathSchema.nullable(),
  port: z.number().int().min(1).max(65535),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).refine((plan) => plan.entry.client === plan.client);
const LocaleInputSchema = z.strictObject({ locale: z.enum(LOCALES) });

/** client 設定元件的失敗 → cause（`<code>` 或 `<code>:<下層代碼>`）。 */
function clientConfigCause(failure: { code: string; cause?: string }): string {
  return failure.cause ? `${failure.code}:${failure.cause}` : failure.code;
}

export function createDataIpcHandlers(deps: DataIpcDeps, options: DataIpcOptions = {}): DataIpcHandlers {
  const fail = <T>(code: DashboardIpcErrorCode, cause: string | null): DashboardIpcResult<T> => {
    options.onError?.(code, cause);
    return { ok: false, code, cause };
  };
  return {
    openFolder: async () => {
      // shell.openPath 回傳錯誤訊息（自由文字）：不外傳，只回代碼。
      const message = await deps.openFolder().catch(() => 'failed');
      return message === '' ? { ok: true, value: null } : fail('dashboard_open_folder_failed', null);
    },
    previewClear: () => ({ ok: true, value: { dataDir: deps.dataDir, items: [...deps.clearItems] } }),
    applyClear: (input) => {
      const parsed = ClearInputSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      if (parsed.data.dataDir !== deps.dataDir) return fail('dashboard_clear_mismatch', null);
      try {
        deps.requestClear();
      } catch (err) {
        return fail('dashboard_write_failed', errnoCause(err));
      }
      return { ok: true, value: null };
    },
    mcpPreview: async (input) => {
      const parsed = ClientSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      if (!deps.mcpClients) return fail('dashboard_unavailable', null);
      const result = await deps.mcpClients.preview(parsed.data);
      return result.ok ? { ok: true, value: result.plan } : fail('dashboard_mcp_config_failed', clientConfigCause(result));
    },
    mcpApply: async (input) => {
      const parsed = PlanSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      if (!deps.mcpClients) return fail('dashboard_unavailable', null);
      const result = await deps.mcpClients.apply(parsed.data as McpClientConfigPlan);
      if (!result.ok) return fail('dashboard_mcp_config_failed', clientConfigCause(result));
      const value: McpClientConfigResult = { client: result.client, filePath: result.filePath, backupPath: result.backupPath };
      options.onMcpConfigWritten?.(value.client);
      return { ok: true, value };
    },
    mcpCommands: () => {
      if (!deps.mcpClients) return fail('dashboard_unavailable', null);
      const result = deps.mcpClients.commands();
      return result.ok ? { ok: true, value: result.commands } : fail('dashboard_mcp_config_failed', clientConfigCause(result));
    },
    setLocale: (input) => {
      const parsed = LocaleInputSchema.safeParse(input);
      if (!parsed.success) return fail('dashboard_invalid_input', null);
      try {
        deps.setLocale(parsed.data.locale);
      } catch (err) {
        return fail('dashboard_write_failed', errnoCause(err));
      }
      return { ok: true, value: null };
    },
  };
}

/** 寫檔失敗的 errno 代碼（例如 EACCES）；不是 errno 形式時不外傳。 */
function errnoCause(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : null;
}

export function registerDataIpc(target: IpcHandleTarget, handlers: DataIpcHandlers): void {
  target.handle(IPC_CHANNELS.dataOpenFolder, () => handlers.openFolder());
  target.handle(IPC_CHANNELS.dataPreviewClear, () => handlers.previewClear());
  target.handle(IPC_CHANNELS.dataApplyClear, (_event, input) => handlers.applyClear(input));
  target.handle(IPC_CHANNELS.mcpClientPreview, (_event, input) => handlers.mcpPreview(input));
  target.handle(IPC_CHANNELS.mcpClientApply, (_event, input) => handlers.mcpApply(input));
  target.handle(IPC_CHANNELS.mcpClientCommands, () => handlers.mcpCommands());
  target.handle(IPC_CHANNELS.settingsSetLocale, (_event, input) => handlers.setLocale(input));
}
