// M11 照搬的 ACP client 測試資料（假資料）。
import { fileURLToPath } from 'node:url';

export const FAKE_AGENT_SCRIPT = fileURLToPath(new URL('./fake-acp-agent.mjs', import.meta.url));

/** JsonRpcConnection：送出的第一個 request 寫出的那一行。 */
export const EXPECTED_REQUEST_LINE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } };
/** 分兩段送進 feed 的回覆（中間切在一行的一半），加上一行非 JSON 與一則通知。 */
export const FAKE_RESPONSE_CHUNKS = ['{"jsonrpc":"2.0","id":1,"res', 'ult":{"ok":true}}\r\nnot json\n{"jsonrpc":"2.0","method":"note","params":{"n":1}}\n'];
export const EXPECTED_RESPONSE_RESULT = { ok: true };
export const EXPECTED_NOTIFICATIONS = [{ method: 'note', params: { n: 1 } }];
/** agent 送來的 request：handler 回結果，連線寫出對應的 response。 */
export const FAKE_INCOMING_REQUEST = '{"jsonrpc":"2.0","id":"r1","method":"ping","params":{}}\n';
export const EXPECTED_INCOMING_RESPONSE = { jsonrpc: '2.0', id: 'r1', result: { pong: true } };
export const FAKE_UNKNOWN_REQUEST = '{"jsonrpc":"2.0","id":"r2","method":"unknown","params":{}}\n';
export const EXPECTED_UNKNOWN_RESPONSE = { jsonrpc: '2.0', id: 'r2', error: { code: -32601, message: 'Method not found: unknown' } };

export const EXPECTED_AGENT_INFO = { name: 'fake-agent', title: 'Fake', version: '0', loadSession: false, imageSupported: false, authMethods: [] };
export const EXPECTED_SESSION = { sessionId: 'fake-session', loaded: false };
export const FAKE_PROMPT_TEXT = 'hello';
export const EXPECTED_PROMPT_RESULT = { stopReason: 'end_turn', text: 'echo:hello' };
export const EXPECTED_PERMISSION_REQUEST = { toolCallId: 't1', title: 'fake tool', kind: 'execute',
  options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] };
export const EXPECTED_ALLOWED_RESULT = { stopReason: 'end_turn', text: 'allowed:allow' };
/** 回一個 agent 沒提供的選項 → client 回 cancelled。 */
export const FAKE_UNKNOWN_OPTION = 'not-an-option';
export const EXPECTED_CANCELLED_RESULT = { stopReason: 'end_turn', text: 'cancelled' };
export const FAKE_TIMEOUT_MS = 300;
export const EXPECTED_TIMEOUT_CODE = 'ACP_TURN_TIMEOUT';
export const EXPECTED_SPAWN_FAILED_CODE = 'ACP_SPAWN_FAILED';

/** redactSensitive：輸入 → 輸出。 */
export const REDACT_CASES: Array<{ name: string; input: string; expected: string }> = [
  { name: 'bearer header', input: 'authorization: Bearer abcdefgh123', expected: 'authorization: [REDACTED]' },
  { name: 'api key assignment', input: 'API_KEY=xyz123', expected: 'API_KEY=[REDACTED]' },
  { name: 'windows path', input: 'failed at C:\\Users\\fake\\a.txt', expected: 'failed at [REDACTED]' },
  { name: 'plain text', input: 'nothing secret', expected: 'nothing secret' },
];

/** buildChildEnvironment：只保留白名單，供應商金鑰類變數只列名稱。 */
export const FAKE_PARENT_ENV = { Path: 'C:\\fake', TEMP: 'C:\\tmp', OPENAI_API_KEY: 'sk-fake', MY_SECRET: 'x', ANTHROPIC_BASE_URL: 'u' };
export const EXPECTED_CHILD_ENV = { env: { PATH: 'C:\\fake', TEMP: 'C:\\tmp' }, isolatedOverrideNames: ['ANTHROPIC_BASE_URL', 'OPENAI_API_KEY'] };
