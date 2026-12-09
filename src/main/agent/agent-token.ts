// F9〈agent 登記〉的 token（LineBridge 新寫）。
// - 格式 `lbt_<帳號資料夾>_<43 字元 base64url>`：agent 從 token 本身就看得出只能用在哪個 LINE 帳號（例如 a1）。
// - DB 只存 SHA-256。LineBridge 啟動的 agent 用執行期間才有的 token（不存檔），id 是 'launched'。
// - 判斷：沒有帶 token → 未登記；格式不對或查不到 → 無效；登記的帳號和目前的 LINE 帳號不同 → 其他帳號。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const LAUNCHED_AGENT_ID = 'launched';
const TOKEN_PATTERN = /^lbt_(a\d{1,4})_[A-Za-z0-9_-]{43}$/;
const BEARER_PATTERN = /^Bearer\s+(\S{1,128})$/i;

export function issueAgentToken(accountFolder: string): string {
  return `lbt_${accountFolder}_${randomBytes(32).toString('base64url')}`;
}

export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Authorization 標頭 → token；沒有或格式不對回 null（格式不對與沒帶分開判斷由 identifyAgent 處理）。 */
export function bearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = BEARER_PATTERN.exec(header.trim());
  return match?.[1] ?? '';
}

export type AgentIdentity =
  | { status: 'registered'; agentId: string; name: string }
  | { status: 'none' | 'invalid' | 'other_account' };

export interface AgentIdentifyDeps {
  /** token hash → 登記（含登記時的帳號鍵）。 */
  findByHash(tokenHash: string): { id: string; name: string; accountKey: string } | null;
  /** 目前 LINE 帳號的帳號鍵；還沒確認時為 null。 */
  currentAccountKey(): string | null;
  /** LineBridge 啟動的 agent 這次執行的 token。 */
  launchedToken: string;
  launchedName: string;
}

export function identifyAgent(token: string | null, deps: AgentIdentifyDeps): AgentIdentity {
  if (token === null) return { status: 'none' };
  if (!TOKEN_PATTERN.test(token)) return { status: 'invalid' };
  const a = Buffer.from(token);
  const b = Buffer.from(deps.launchedToken);
  if (a.length === b.length && timingSafeEqual(a, b)) return { status: 'registered', agentId: LAUNCHED_AGENT_ID, name: deps.launchedName };
  const found = deps.findByHash(hashAgentToken(token));
  if (!found) return { status: 'invalid' };
  if (found.accountKey !== deps.currentAccountKey()) return { status: 'other_account' };
  return { status: 'registered', agentId: found.id, name: found.name };
}
