// 照搬自 D:\LINEJS\apps\desktop\src\mcp-stdio-bridge\index.ts（F4〈Transport〉：stdin 的 NDJSON 轉成 POST 到 HTTP MCP server）。
// 建置成獨立的 out/main/mcp-stdio-bridge.mjs（electron.vite.config.ts 的 main input），由 client 設定用 `node` 執行。
// 修改的部分：
// - 環境變數 LINEJS_MCP_URL 改為 LINEBRIDGE_MCP_URL（F4〈Transport〉）。
// - `idFromPrefix`、`responseError` 加上 export，給 tests/unit/mcp-stdio-bridge.test.ts 測資料輸入輸出（邏輯不變）。
// - `runBridge` 的 `input`、`output` 明寫成 NodeJS.ReadableStream／WritableStream（原本由預設值推成 stdin／stdout 的型別），
//   測試才能傳入 PassThrough；預設值不變。
// - 兩個 catch 原本有未使用的 `error` 參數，改成不帶參數（lint 的 no-unused-vars）。
// - `idFromPrefix` 的 `match[1]!` 改成 `match[1] ?? ''`（lint 的 no-non-null-assertion；這個群組有比對到就一定有值，結果不變）。
// 刪除的部分（LineBridge 沒有的工具）：
// - `LONG_TOOL_NAMES` 拿掉 wait_for_admin_reply（只留 send_to_target）。
// - codex_assist 的 `CODEX_ASSIST_REQUEST_TIMEOUT_MS` 與 `requestTimeoutMs`、長 request 判斷中對應的分支。
// LINEJS 的 bridge 本來就不帶 token，沒有其他刪除。
// 〔補強〕（F9 agent 登記）：環境變數 LINEBRIDGE_MCP_TOKEN 有值時，每個 request 帶 `Authorization: Bearer <token>`
// （登記的 agent 才能接聽電話；token 只對登記時的 LINE 帳號有效）。沒有設定時和原本相同。
import { stdin, stdout } from 'node:process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_LINE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * A send_to_target call waits for the paced send queue. The send service budget is 600 s and the HTTP backstop is 605 s, so the
 * bridge waits a little longer and the server's own answer arrives first. Every other request keeps the short timeout.
 */
export const SEND_REQUEST_TIMEOUT_MS = 610_000;
/** send_to_target gets the long timeout and does not block other requests. */
// 〔補強〕和 HTTP server 的 sendToolNames（src/main/index.ts MCP_CONFIG）相同：request_agent_registration 等使用者確認（60 秒）；
// delete_message 走送出佇列；find_chat_window 與通話工具操作 LINE 介面，常超過 10 秒。
export const LONG_TOOL_NAMES: readonly string[] = ['send_to_target', 'delete_message', 'request_agent_registration', 'find_chat_window',
  'get_call_state', 'answer_call', 'decline_call', 'hang_up', 'set_camera'];
type JsonRpcId = string | number | null;
type JsonRpcRequest = { jsonrpc?: unknown; id?: JsonRpcId; method?: unknown; params?: unknown };

/** The timeout of one request: long only for a tools/call of send_to_target. */
export function requestTimeoutMs(request: JsonRpcRequest): number {
  const params = request.params;
  const isTool = request.method === 'tools/call' && !!params && typeof params === 'object' && !Array.isArray(params);
  const isSend = isTool && LONG_TOOL_NAMES.includes((params as { name?: unknown }).name as string);
  return isSend ? SEND_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
}

export function responseError(id: JsonRpcId, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } });
}
export function idFromPrefix(line: string): JsonRpcId {
  const match = /"id"\s*:\s*("(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?|null)/.exec(line);
  if (!match) return null;
  try { return JSON.parse(match[1] ?? '') as JsonRpcId; } catch { return null; }
}

export async function runBridge(env: NodeJS.ProcessEnv, input: NodeJS.ReadableStream = stdin, output: NodeJS.WritableStream = stdout): Promise<void> {
  const endpointText = env.LINEBRIDGE_MCP_URL;
  if (!endpointText) throw new Error('LINEBRIDGE_MCP_URL is required.');
  const endpoint = new URL(endpointText);
  if (endpoint.hostname !== '127.0.0.1' || endpoint.protocol !== 'http:') throw new Error('MCP bridge only accepts an http URL on 127.0.0.1.');
  const token = env.LINEBRIDGE_MCP_TOKEN?.trim() ?? '';
  if (token && !/^[\x21-\x7e]{1,128}$/.test(token)) throw new Error('LINEBRIDGE_MCP_TOKEN is not valid.');
  let sessionId: string | null = null;
  let queued = Promise.resolve();
  let line = Buffer.alloc(0);
  let overLimit = false;
  let ended = false;
  /** Sends in progress; the process waits for them after stdin ends (each one ends by its own timeout). */
  const sends = new Set<Promise<void>>();

  const processLine = async (bytes: Buffer, tooLong: boolean): Promise<void> => {
    const text = bytes.toString('utf8');
    let request: JsonRpcRequest | undefined;
    try { request = JSON.parse(text) as JsonRpcRequest; } catch { /* Report a parse error below. */ }
    const id = request && Object.hasOwn(request, 'id') ? request.id ?? null : idFromPrefix(text);
    if (tooLong) { output.write(`${responseError(id, 'Request line exceeds 64 KiB.')}\n`); return; }
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      if (request && Object.hasOwn(request, 'id')) output.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC request.' } })}\n`);
      return;
    }
    const hasId = Object.hasOwn(request, 'id');
    const timeoutMs = requestTimeoutMs(request);
    const forward = async (): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Request timed out.')), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      };
      if (sessionId) headers['Mcp-Session-Id'] = sessionId;
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch(endpoint, { method: 'POST', headers, body: text, signal: controller.signal, redirect: 'error' });
      const returnedSession = response.headers.get('Mcp-Session-Id');
      if (returnedSession) sessionId = returnedSession;
      const body = await response.text();
      if (!hasId) return;
      if (!response.ok) { output.write(`${responseError(id, `HTTP ${response.status}`)}\n`); return; }
      if (response.status === 202 || !body.trim()) return;
      let parsed: unknown;
      try { parsed = JSON.parse(body); } catch { output.write(`${responseError(id, 'MCP server returned an invalid JSON response.')}\n`); return; }
      output.write(`${JSON.stringify(parsed)}\n`);
    } catch {
      if (hasId) output.write(`${responseError(id, controller.signal.aborted ? 'Request timed out.' : 'MCP connection failed.')}\n`);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    };
    if (timeoutMs === SEND_REQUEST_TIMEOUT_MS) {
      // A send waits for the paced send queue (up to 600 s). It must not block the line loop: later requests go on while it runs.
      // Each answer is one synchronous write of one whole line, so lines from parallel requests never interleave.
      const running = forward().catch(() => undefined).finally(() => { sends.delete(running); });
      sends.add(running);
      return;
    }
    await forward();
  };
  const enqueueLine = (bytes: Buffer, tooLong: boolean) => {
    queued = queued.then(() => processLine(bytes, tooLong)).catch(() => undefined);
  };
  const onData = (chunk: Buffer | string) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    let offset = 0;
    while (offset < bytes.length) {
      const newline = bytes.indexOf(0x0a, offset);
      const end = newline < 0 ? bytes.length : newline;
      const piece = bytes.subarray(offset, end);
      if (!overLimit) {
        if (line.length + piece.length > MAX_LINE_BYTES) {
          const remaining = Math.max(0, MAX_LINE_BYTES - line.length);
          line = Buffer.concat([line, piece.subarray(0, remaining)]);
          overLimit = true;
        } else line = Buffer.concat([line, piece]);
      }
      if (newline < 0) break;
      enqueueLine(line, overLimit);
      line = Buffer.alloc(0);
      overLimit = false;
      offset = newline + 1;
    }
  };
  const onEnd = () => {
    if (ended) return;
    ended = true;
    if (line.length || overLimit) enqueueLine(line, overLimit);
    input.removeListener('data', onData);
    input.removeListener('end', onEnd);
  };
  input.on('data', onData);
  input.once('end', onEnd);
  await new Promise<void>((resolve) => {
    input.once('close', () => resolve());
    input.once('end', () => resolve());
  });
  await queued;
  while (sends.size > 0) await Promise.allSettled([...sends]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void runBridge(process.env).catch(() => {
    process.stderr.write('MCP bridge failed. Check the 127.0.0.1 endpoint configuration.\n');
    process.exitCode = 1;
  });
}
