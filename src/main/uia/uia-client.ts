// F3 T5.2：呼叫 LineUia.exe（T5.1，native/uia/LineUia.cs）。LineBridge 新寫。
// 每次請求啟動一次 LineUia.exe：stdin 寫一行 JSON 請求後關閉，stdout 讀第一行 JSON 回應（LineUia 的協定：一行請求一行回應，
// stdin 結束就結束）。只負責傳指令與收回應，不解讀指令的結果（F3〈元件拆分〉：判斷由使用的元件做）。
// - stdin 以 UTF-8 寫入（LineUia 以 UTF-8 讀 stdin；T5.1 實測：呼叫端編碼不對時中文 title 會變成 uia_chat_not_found）。
// - 不寫 log：請求與回應可能含聊天室名稱（LineUia〈協定〉：名稱只出現在回給呼叫者的資料）。
// - exe 路徑、白名單路徑、逾時都由 src/main/index.ts 傳入（ARCHITECTURE〈模組化介面〉）。
import { spawn } from 'node:child_process';

/**
 * uia-client 自己的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。LineUia.exe 回應的 `uia_*` 代碼原樣回傳，不在這裡。
 * - `uia_client_spawn_failed`：無法啟動 LineUia.exe（`cause` 是 Node 的 errno 代碼，例如 ENOENT）。
 * - `uia_client_timeout`：逾時內沒有回應（程序會被結束）。
 * - `uia_client_aborted`：呼叫者取消（例如 MCP request 結束）。
 * - `uia_client_bad_response`：stdout 沒有一行合法的 JSON 物件回應，或回應形狀不對。
 */
export const UIA_CLIENT_ERROR_CODES = ['uia_client_spawn_failed', 'uia_client_timeout', 'uia_client_aborted', 'uia_client_bad_response'] as const;
export type UiaClientErrorCode = typeof UIA_CLIENT_ERROR_CODES[number];

/** LineUia.exe 的一個回應：`ok` 為 true 時其餘欄位依指令而定；false 時 `code` 是 `uia_*` 或 uia-client 的代碼。 */
export type UiaResponse =
  | ({ ok: true } & Record<string, unknown>)
  | ({ ok: false; code: string; cause?: string } & Record<string, unknown>);

/**
 * 包裝元件把失敗回應當成下層代碼時用：保留整條代碼鏈「代碼:下層代碼」（例如 uia_client_spawn_failed:ENOENT），
 * 不丟掉回應自己的 cause（ARCHITECTURE〈錯誤代碼〉，M5 里程碑審查第 3 輪 P2）。
 */
export function uiaCauseOf(response: { code: string; cause?: unknown }): string {
  return typeof response.cause === 'string' && response.cause !== '' ? `${response.code}:${response.cause}` : response.code;
}

export interface UiaClientConfig {
  /** LineUia.exe 的完整路徑。 */
  exePath: string;
  /** 白名單路徑（`--whitelist`）；沒給時 LineUia 用 exe 同目錄的 uia-whitelist.json。 */
  whitelistPath?: string;
  /** 額外的啟動引數（例如測試用 `--pure`）。 */
  extraArgs?: readonly string[];
  /** 一次請求的上限（毫秒）。 */
  timeoutMs: number;
}

export interface UiaClient {
  /** 送一個指令（`command` 與參數），回傳 LineUia 的回應或 uia-client 的失敗。不丟例外。 */
  request(command: string, params: Record<string, unknown>, signal: AbortSignal): Promise<UiaResponse>;
}

/** stdout 的第一個非空行解析成回應；格式不對回 null。 */
export function parseUiaResponseLine(stdout: string): UiaResponse | null {
  const line = stdout.split(/\r?\n/).find((value) => value.trim().length > 0);
  if (line === undefined) return null;
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.ok === true) return record as UiaResponse;
  if (record.ok === false && typeof record.code === 'string' && /^uia_[a-z0-9_]+$/.test(record.code)) return record as UiaResponse;
  return null;
}

function failure(code: UiaClientErrorCode, cause?: string): UiaResponse {
  return cause ? { ok: false, code, cause } : { ok: false, code };
}

export function createUiaClient(config: UiaClientConfig): UiaClient {
  const args = [...(config.whitelistPath ? ['--whitelist', config.whitelistPath] : []), ...(config.extraArgs ?? [])];
  return {
    request(command, params, signal) {
      if (signal.aborted) return Promise.resolve(failure('uia_client_aborted'));
      return new Promise<UiaResponse>((resolve) => {
        let settled = false;
        let stdout = '';
        const child = spawn(config.exePath, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
        const finish = (response: UiaResponse): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          if (child.exitCode === null && child.signalCode === null) child.kill();
          resolve(response);
        };
        const onAbort = (): void => finish(failure('uia_client_aborted'));
        const timer = setTimeout(() => finish(failure('uia_client_timeout')), config.timeoutMs);
        signal.addEventListener('abort', onAbort, { once: true });
        child.on('error', (error: NodeJS.ErrnoException) => finish(failure('uia_client_spawn_failed', typeof error.code === 'string' ? error.code : undefined)));
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => { stdout += chunk; });
        child.on('close', () => finish(parseUiaResponseLine(stdout) ?? failure('uia_client_bad_response')));
        child.stdin.on('error', () => { /* 程序提早結束時寫入失敗；結果由 close 決定。 */ });
        child.stdin.end(`${JSON.stringify({ ...params, command })}\n`, 'utf8');
      });
    },
  };
}
