// F9〈MCP 工具〉：get_call_state、answer_call、decline_call、hang_up、set_camera、open_call_stream（LineBridge 新增）。
// - 工具不 import call、uia、permissions、db（ARCHITECTURE〈模組依賴方向〉）：通話狀態、權限判斷、LINE 操作、串流 token 都由注入的 port 提供。
// - dispatcher 的權限判斷把這些工具當成 read（參數沒有聊天室）；通話的權限（hidden、可接聽、帳號確認、agent 登記）由 deps.authorize 判斷，
//   因為聊天室要從 callId 對應目前的通話才知道（F9〈權限〉）。拒絕時拋 PERMISSION_DENIED。
// - 呼叫者（context.caller）來自 MCP 的 Authorization 標頭；每筆通話紀錄註記 agent id。
// - 失敗回 `{ error: { code } }`（dispatcher 標成 isError）。每次呼叫寫一筆通話紀錄（只有代碼，不寫內容）。
import { z } from 'zod';
import { McpDomainError, type McpCaller, type McpTool, type McpToolCallContext } from '../../contracts.js';

export const CALL_TOOL_ERROR_CODES = ['call_invalid_input'] as const;

export type CallToolAction = 'answer' | 'decline' | 'hang_up' | 'set_camera' | 'open_stream';

/** 工具看到的通話狀態（hidden 聊天室的來電已經換成 none）。 */
export interface CallStateView {
  phase: 'none' | 'ringing' | 'active';
  callId: string | null;
  chatId: string | null;
  title: string | null;
  chatType: string | null;
  media: 'voice' | 'video' | null;
  camera: boolean | null;
}

export interface CallLogEntry {
  action: 'get_state' | CallToolAction;
  state: CallStateView;
  result: string;
  /** 登記的 agent id；沒有登記是 null。 */
  agentId: string | null;
}

export interface CallToolsDeps {
  /** 目前的通話；讀不到 LINE 的通話狀態時 error 是代碼。 */
  current(): { state: CallStateView; error: string | null };
  /** 權限判斷：null 是允許，否則是拒絕的代碼。 */
  authorize(action: CallToolAction, state: CallStateView, caller: McpCaller): string | null;
  /** 在 LINE 上操作（接聽、拒接、掛斷、鏡頭）。 */
  act(action: 'answer' | 'decline' | 'hang_up' | 'set_camera', options: { camera?: boolean }, signal: AbortSignal):
    Promise<{ ok: true } | { ok: false; code: string }>;
  /** 串流接口的網址與 token；串流伺服器沒有執行時回 null。 */
  openStream(callId: string, agentId: string | null): { url: string; token: string } | null;
  log(entry: CallLogEntry): void;
}

const CallIdSchema = z.string().min(1).max(100);
const schemas = {
  get_call_state: z.object({}).strict(),
  answer_call: z.object({ callId: CallIdSchema, camera: z.boolean().optional() }).strict(),
  decline_call: z.object({ callId: CallIdSchema }).strict(),
  hang_up: z.object({ callId: CallIdSchema }).strict(),
  set_camera: z.object({ callId: CallIdSchema, on: z.boolean() }).strict(),
  open_call_stream: z.object({ callId: CallIdSchema }).strict(),
};

const callIdProperty = { type: 'string', minLength: 1, maxLength: 100, description: 'callId from get_call_state.' };
const REGISTERED_NOTE = 'Needs an agent token, sent as `Authorization: Bearer lbt_…`; get one with request_agent_registration '
  + '(the user confirms on the LineBridge dashboard) or from the user ("Comms" page, "Agent registration"). '
  + 'A token works only for the LINE account it was registered for (the `aN` part of the token); after the user switches the LINE account, '
  + 'register again for that account. Calls work only when the LINE app is set to Traditional Chinese; in other LINE interface languages '
  + 'the call tools report `call_language_unsupported` and do not touch the call window.';

export const CALL_TOOL_DEFINITIONS = {
  get_call_state: {
    name: 'get_call_state',
    description: 'Returns the current LINE call on this computer: `phase` is `none`, `ringing` (incoming) or `active`, with `callId`, `chatId`, `title`, `chatType`, `media` (`voice` or `video`) and `camera`. `chatId` is null when the caller name matches no chat or several chats. Calls of hidden chats are not shown. `agent` tells whether your token is registered for the current LINE account.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  answer_call: {
    name: 'answer_call',
    description: `Answers the ringing call with this \`callId\`. Needs the "can answer" switch of the chat on the LineBridge dashboard. ${REGISTERED_NOTE} \`camera\` (default false) turns the camera on for a video call. LINE can come to the front for a moment.`,
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId'],
      properties: { callId: callIdProperty, camera: { type: 'boolean', description: 'Turn the camera on when answering. Default false.' } } },
  },
  decline_call: {
    name: 'decline_call',
    description: 'Declines the ringing call with this `callId`.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId'], properties: { callId: callIdProperty } },
  },
  hang_up: {
    name: 'hang_up',
    description: 'Ends the active call with this `callId`.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId'], properties: { callId: callIdProperty } },
  },
  set_camera: {
    name: 'set_camera',
    description: `Turns the LINE camera on or off during the active call. ${REGISTERED_NOTE} Which camera LINE uses is set in LINE; LineBridge does not send video into the call.`,
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId', 'on'],
      properties: { callId: callIdProperty, on: { type: 'boolean' } } },
  },
  open_call_stream: {
    name: 'open_call_stream',
    description: `Gives \`url\` and \`token\` of the local WebSocket that streams the audio (PCM16LE mono, 20 ms frames) and video (JPEG of the call window) of the active call to you. ${REGISTERED_NOTE} Send \`{"type":"hello","token":…,"audio":{"sampleRate":16000|24000},"video":{"fps":1-15}}\` as the first text frame. The stream goes one way only: LineBridge does not play your audio or video into the call.`,
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId'], properties: { callId: callIdProperty } },
  },
} as const;

function parse<K extends keyof typeof schemas>(name: K, args: Record<string, unknown>): z.infer<(typeof schemas)[K]> {
  const parsed = schemas[name].safeParse(args);
  if (!parsed.success) throw new McpDomainError('INVALID_INPUT', 'call_invalid_input');
  return parsed.data as z.infer<(typeof schemas)[K]>;
}

const callerOf = (context?: McpToolCallContext): McpCaller => context?.caller ?? { status: 'none' };
const agentIdOf = (caller: McpCaller): string | null => caller.status === 'registered' ? caller.agentId : null;

/** get_call_state 的 agent 欄位：呼叫者的登記狀態（registered 時帶名稱）。 */
function agentView(caller: McpCaller): { status: McpCaller['status']; name: string | null } {
  return { status: caller.status, name: caller.status === 'registered' ? caller.name : null };
}

export function createCallTools(deps: CallToolsDeps): McpTool[] {
  /** callId 要是目前這一通，而且在需要的階段；然後判斷權限。 */
  const guard = (action: CallToolAction, callId: string, phases: readonly ('ringing' | 'active')[], caller: McpCaller):
    { ok: true; state: CallStateView } | { ok: false; error: { code: string } } => {
    const { state, error } = deps.current();
    const agentId = agentIdOf(caller);
    const fail = (code: string): { ok: false; error: { code: string } } => {
      deps.log({ action, state, result: code, agentId });
      return { ok: false, error: { code } };
    };
    if (error) return fail(error);
    if (state.callId !== callId || state.phase === 'none') return fail('call_not_found');
    if (!phases.includes(state.phase)) return fail(phases.includes('ringing') ? 'call_not_ringing' : 'call_not_active');
    const denied = deps.authorize(action, state, caller);
    if (denied) {
      deps.log({ action, state, result: denied, agentId });
      throw new McpDomainError('PERMISSION_DENIED', denied);
    }
    return { ok: true, state };
  };

  const operate = async (action: 'answer' | 'decline' | 'hang_up' | 'set_camera', callId: string, phases: readonly ('ringing' | 'active')[],
    options: { camera?: boolean }, signal: AbortSignal, caller: McpCaller): Promise<unknown> => {
    const checked = guard(action, callId, phases, caller);
    if (!checked.ok) return { error: checked.error };
    const result = await deps.act(action, options, signal);
    deps.log({ action, state: checked.state, result: result.ok ? 'ok' : result.code, agentId: agentIdOf(caller) });
    return result.ok ? { ok: true } : { error: { code: result.code } };
  };

  return [
    { definition: CALL_TOOL_DEFINITIONS.get_call_state, call: (args, _signal, context) => {
      parse('get_call_state', args);
      const caller = callerOf(context);
      const { state, error } = deps.current();
      deps.log({ action: 'get_state', state, result: error ?? 'ok', agentId: agentIdOf(caller) });
      return Promise.resolve(error ? { error: { code: error }, agent: agentView(caller) } : { ...state, agent: agentView(caller) });
    } },
    { definition: CALL_TOOL_DEFINITIONS.answer_call, call: (args, signal, context) => {
      const input = parse('answer_call', args);
      return operate('answer', input.callId, ['ringing'], { camera: input.camera ?? false }, signal, callerOf(context));
    } },
    { definition: CALL_TOOL_DEFINITIONS.decline_call, call: (args, signal, context) =>
      operate('decline', parse('decline_call', args).callId, ['ringing'], {}, signal, callerOf(context)) },
    { definition: CALL_TOOL_DEFINITIONS.hang_up, call: (args, signal, context) =>
      operate('hang_up', parse('hang_up', args).callId, ['active'], {}, signal, callerOf(context)) },
    { definition: CALL_TOOL_DEFINITIONS.set_camera, call: (args, signal, context) => {
      const input = parse('set_camera', args);
      return operate('set_camera', input.callId, ['active'], { camera: input.on }, signal, callerOf(context));
    } },
    { definition: CALL_TOOL_DEFINITIONS.open_call_stream, call: (args, _signal, context) => {
      const input = parse('open_call_stream', args);
      const caller = callerOf(context);
      const checked = guard('open_stream', input.callId, ['active'], caller);
      if (!checked.ok) return Promise.resolve({ error: checked.error });
      const opened = deps.openStream(input.callId, agentIdOf(caller));
      deps.log({ action: 'open_stream', state: checked.state, result: opened ? 'ok' : 'stream_unavailable', agentId: agentIdOf(caller) });
      return Promise.resolve(opened ?? { error: { code: 'stream_unavailable' } });
    } },
  ];
}
