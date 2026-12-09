// F9〈agent 登記〉〔補強〕：request_agent_registration（LineBridge 新增）。
// - 外部 agent 用 MCP 要求登記；儀表板顯示卡片，使用者按「確認」才登記並回傳 token。不需要 token 就能呼叫。
// - 工具不 import agent、db：目前帳號、詢問、登記都由注入的 port 提供（ARCHITECTURE〈模組依賴方向〉）。
// - 失敗回 `{ error: { code } }`（dispatcher 標成 isError）。token 原文只在這個回傳裡出現一次。
import { z } from 'zod';
import { McpDomainError, type McpTool } from '../../contracts.js';

export type RegistrationAnswer = 'approved' | 'rejected' | 'expired' | 'cancelled' | 'busy';

export interface RegistrationToolDeps {
  currentAccount(): { folder: string; verified: boolean };
  /** 等使用者在儀表板確認或取消。 */
  ask(request: { name: string; accountFolder: string }, signal: AbortSignal): Promise<RegistrationAnswer>;
  /** 登記並回傳 token 原文（只存 hash）。 */
  register(name: string, accountFolder: string): { token: string; accountFolder: string };
}

const hasControl = (value: string): boolean => [...value].some((char) => (char.codePointAt(0) ?? 0) < 0x20);
const InputSchema = z.object({
  name: z.string().max(100).refine((value) => value.trim().length > 0 && !hasControl(value)),
}).strict();

const ANSWER_CODES: Record<Exclude<RegistrationAnswer, 'approved'>, string> = {
  rejected: 'agent_registration_rejected',
  expired: 'agent_registration_expired',
  cancelled: 'agent_registration_cancelled',
  busy: 'agent_registration_busy',
};

export const REGISTRATION_TOOL_DEFINITION = {
  name: 'request_agent_registration',
  description: 'Asks the user to register you as an agent of LineBridge. A card with your `name` and the LINE account appears on the '
    + 'LineBridge dashboard; the user has 60 seconds to confirm. When the user confirms, you get `token` (shown only this once: keep it) '
    + 'and `accountFolder`. Send the token as `Authorization: Bearer <token>` (or set LINEBRIDGE_MCP_TOKEN for the stdio bridge) to use '
    + 'answer_call, set_camera and open_call_stream. The token works only for the LINE account in `accountFolder`; after the user '
    + 'switches the LINE account, ask again. Only one request can wait at a time.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['name'],
    properties: { name: { type: 'string', minLength: 1, maxLength: 100, description: 'Your name, shown to the user on the card.' } } },
} as const;

export function createRegistrationTool(deps: RegistrationToolDeps): McpTool {
  return {
    definition: REGISTRATION_TOOL_DEFINITION,
    precheck: (args) => {
      if (!InputSchema.safeParse(args).success) throw new McpDomainError('INVALID_INPUT', 'agent_invalid_input');
    },
    call: async (args, signal) => {
      const parsed = InputSchema.safeParse(args);
      if (!parsed.success) throw new McpDomainError('INVALID_INPUT', 'agent_invalid_input');
      const name = parsed.data.name.trim();
      const account = deps.currentAccount();
      if (!account.verified) return { error: { code: 'agent_account_unverified' } };
      const answer = await deps.ask({ name, accountFolder: account.folder }, signal);
      if (answer !== 'approved') return { error: { code: ANSWER_CODES[answer] } };
      // 卡片列的是詢問時的帳號；等待期間 LINE 帳號換了就不登記。
      const now = deps.currentAccount();
      if (!now.verified || now.folder !== account.folder) return { error: { code: 'agent_account_changed' } };
      const issued = deps.register(name, account.folder);
      return { token: issued.token, accountFolder: issued.accountFolder };
    },
  };
}
