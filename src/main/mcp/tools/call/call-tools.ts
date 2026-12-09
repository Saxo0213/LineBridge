// F9〈MCP 工具〉：get_call_state、answer_call、decline_call、hang_up、set_camera、open_call_stream（LineBridge 新增）。
// - 工具不 import call、uia、permissions、db（ARCHITECTURE〈模組依賴方向〉）：通話狀態、權限判斷、LINE 操作、串流 token 都由注入的 port 提供。
// - dispatcher 的權限判斷把這些工具當成 read（參數沒有聊天室）；通話的權限（hidden、可接聽、帳號確認）由 deps.authorize 判斷，
//   因為聊天室要從 callId 對應目前的通話才知道（F9〈權限〉）。拒絕時拋 PERMISSION_DENIED。
// - 失敗回 `{ error: { code } }`（dispatcher 標成 isError）。每次呼叫寫一筆通話紀錄（只有代碼，不寫內容）。
import { z } from 'zod';
import { McpDomainError, type McpTool } from '../../contracts.js';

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

export interface CallToolsDeps {
  /** 目前的通話；讀不到 LINE 的通話狀態時 error 是代碼。 */
  current(): { state: CallStateView; error: string | null };
  /** 權限判斷：null 是允許，否則是拒絕的代碼。 */
  authorize(action: CallToolAction, state: CallStateView): string | null;
  /** 在 LINE 上操作（接聽、拒接、掛斷、鏡頭）。 */
  act(action: 'answer' | 'decline' | 'hang_up' | 'set_camera', options: { camera?: boolean }, signal: AbortSignal):
    Promise<{ ok: true } | { ok: false; code: string }>;
  /** 串流接口的網址與 token；串流伺服器沒有執行時回 null。 */
  openStream(callId: string): { url: string; token: string } | null;
  log(entry: { action: 'get_state' | CallToolAction; state: CallStateView; result: string }): void;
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

export const CALL_TOOL_DEFINITIONS = {
  get_call_state: {
    name: 'get_call_state',
    description: 'Returns the current LINE call on this computer: `phase` is `none`, `ringing` (incoming) or `active`, with `callId`, `chatId`, `title`, `chatType`, `media` (`voice` or `video`) and `camera`. `chatId` is null when the caller name matches no chat or several chats. Calls of hidden chats are not shown.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  answer_call: {
    name: 'answer_call',
    description: 'Answers the ringing call with this `callId`. Needs the "can answer" switch of the chat on the LineBridge dashboard. `camera` (default false) turns the camera on for a video call. LINE can come to the front for a moment.',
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
    description: 'Turns the LINE camera on or off during the active call. Which camera LINE uses is set in LINE; LineBridge does not send video into the call.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId', 'on'],
      properties: { callId: callIdProperty, on: { type: 'boolean' } } },
  },
  open_call_stream: {
    name: 'open_call_stream',
    description: 'Gives `url` and `token` of the local WebSocket that streams the audio (PCM16LE mono, 20 ms frames) and video (JPEG of the call window) of the active call to you. Send `{"type":"hello","token":…,"audio":{"sampleRate":16000|24000},"video":{"fps":1-15}}` as the first text frame. The stream goes one way only: LineBridge does not play your audio or video into the call.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['callId'], properties: { callId: callIdProperty } },
  },
} as const;

function parse<K extends keyof typeof schemas>(name: K, args: Record<string, unknown>): z.infer<(typeof schemas)[K]> {
  const parsed = schemas[name].safeParse(args);
  if (!parsed.success) throw new McpDomainError('INVALID_INPUT', 'call_invalid_input');
  return parsed.data as z.infer<(typeof schemas)[K]>;
}

export function createCallTools(deps: CallToolsDeps): McpTool[] {
  /** callId 要是目前這一通，而且在需要的階段；然後判斷權限。 */
  const guard = (action: CallToolAction, callId: string, phases: readonly ('ringing' | 'active')[]):
    { ok: true; state: CallStateView } | { ok: false; error: { code: string } } => {
    const { state, error } = deps.current();
    const fail = (code: string): { ok: false; error: { code: string } } => {
      deps.log({ action, state, result: code });
      return { ok: false, error: { code } };
    };
    if (error) return fail(error);
    if (state.callId !== callId || state.phase === 'none') return fail('call_not_found');
    if (!phases.includes(state.phase)) return fail(phases.includes('ringing') ? 'call_not_ringing' : 'call_not_active');
    const denied = deps.authorize(action, state);
    if (denied) {
      deps.log({ action, state, result: denied });
      throw new McpDomainError('PERMISSION_DENIED', denied);
    }
    return { ok: true, state };
  };

  const operate = async (action: 'answer' | 'decline' | 'hang_up' | 'set_camera', callId: string, phases: readonly ('ringing' | 'active')[],
    options: { camera?: boolean }, signal: AbortSignal): Promise<unknown> => {
    const checked = guard(action, callId, phases);
    if (!checked.ok) return { error: checked.error };
    const result = await deps.act(action, options, signal);
    deps.log({ action, state: checked.state, result: result.ok ? 'ok' : result.code });
    return result.ok ? { ok: true } : { error: { code: result.code } };
  };

  return [
    { definition: CALL_TOOL_DEFINITIONS.get_call_state, call: (args) => {
      parse('get_call_state', args);
      const { state, error } = deps.current();
      deps.log({ action: 'get_state', state, result: error ?? 'ok' });
      return Promise.resolve(error ? { error: { code: error } } : state);
    } },
    { definition: CALL_TOOL_DEFINITIONS.answer_call, call: (args, signal) => {
      const input = parse('answer_call', args);
      return operate('answer', input.callId, ['ringing'], { camera: input.camera ?? false }, signal);
    } },
    { definition: CALL_TOOL_DEFINITIONS.decline_call, call: (args, signal) =>
      operate('decline', parse('decline_call', args).callId, ['ringing'], {}, signal) },
    { definition: CALL_TOOL_DEFINITIONS.hang_up, call: (args, signal) =>
      operate('hang_up', parse('hang_up', args).callId, ['active'], {}, signal) },
    { definition: CALL_TOOL_DEFINITIONS.set_camera, call: (args, signal) => {
      const input = parse('set_camera', args);
      return operate('set_camera', input.callId, ['active'], { camera: input.on }, signal);
    } },
    { definition: CALL_TOOL_DEFINITIONS.open_call_stream, call: (args) => {
      const input = parse('open_call_stream', args);
      const checked = guard('open_stream', input.callId, ['active']);
      if (!checked.ok) return Promise.resolve({ error: checked.error });
      const opened = deps.openStream(input.callId);
      deps.log({ action: 'open_stream', state: checked.state, result: opened ? 'ok' : 'stream_unavailable' });
      return Promise.resolve(opened ?? { error: { code: 'stream_unavailable' } });
    } },
  ];
}
