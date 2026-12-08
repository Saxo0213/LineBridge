// T8.3 新版提示的 IPC（SPEC〈發佈方式〉）。LineBridge 新寫。
// - 檢查結果與開啟發佈資料夾都由 src/main/index.ts 注入；ipc 不 import update。
// - 開啟下載位置不改變任何東西，不需確認；路徑由 main 決定，renderer 不傳參數。
import { IPC_CHANNELS, type DashboardIpcErrorCode, type DashboardIpcResult } from '../../shared/ipc-contract.js';
import type { IpcHandleTarget, UpdateIpcDeps, UpdateIpcHandlers, UpdateIpcOptions } from './index.js';

export function createUpdateIpcHandlers(deps: UpdateIpcDeps, options: UpdateIpcOptions = {}): UpdateIpcHandlers {
  const fail = <T>(code: DashboardIpcErrorCode, cause: string | null = null): DashboardIpcResult<T> => {
    options.onError?.(code, cause);
    return { ok: false, code, cause };
  };
  return {
    getStatus: async () => ({ ok: true, value: await deps.getStatus() }),
    openDownload: async () => {
      const status = await deps.getStatus();
      if (status.state !== 'available') return fail('dashboard_update_unavailable');
      let message: string;
      try {
        message = await deps.openFolder();
      } catch (err) {
        // 拋出的例外：保留 errno 代碼（例如 EACCES）。
        return fail('dashboard_open_folder_failed', errnoCause(err));
      }
      // shell.openPath 回傳的錯誤訊息是自由文字：不外傳，只回代碼。
      return message === '' ? { ok: true, value: null } : fail('dashboard_open_folder_failed');
    },
  };
}

/** errno 形式的代碼（例如 EACCES）；不是 errno 形式時不外傳。 */
function errnoCause(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : null;
}

export function registerUpdateIpc(target: IpcHandleTarget, handlers: UpdateIpcHandlers): void {
  target.handle(IPC_CHANNELS.updateGetStatus, () => handlers.getStatus());
  target.handle(IPC_CHANNELS.updateOpenDownload, () => handlers.openDownload());
}
