// F9 通話工具、通話權限、通話狀態追蹤的假資料。
import type { CallStateView } from '../../src/main/mcp/index.ts';

export const RINGING: CallStateView = { phase: 'ringing', callId: 'call-1', chatId: 'uA', title: 'Fake A', chatType: 'direct', media: 'voice', camera: false };
export const ACTIVE: CallStateView = { ...RINGING, phase: 'active' };
export const NONE: CallStateView = { phase: 'none', callId: null, chatId: null, title: null, chatType: null, media: null, camera: null };

export const CALL_TOOL_CASES: { name: string; tool: string; args: Record<string, unknown>; state: CallStateView; error?: string; denied?: string;
  expected: unknown; expectedActs: unknown[] }[] = [
  { name: 'get_call_state returns the state and the caller', tool: 'get_call_state', args: {}, state: RINGING,
    expected: { ...RINGING, agent: { status: 'registered', name: 'Fake agent' } }, expectedActs: [] },
  { name: 'get_call_state reports a watch error', tool: 'get_call_state', args: {}, state: NONE, error: 'call_watch_unavailable',
    expected: { error: { code: 'call_watch_unavailable' }, agent: { status: 'registered', name: 'Fake agent' } }, expectedActs: [] },
  { name: 'answer_call answers the ringing call with the camera off', tool: 'answer_call', args: { callId: 'call-1' }, state: RINGING,
    expected: { ok: true }, expectedActs: [{ action: 'answer', options: { camera: false } }] },
  { name: 'answer_call with another callId', tool: 'answer_call', args: { callId: 'call-2' }, state: RINGING,
    expected: { error: { code: 'call_not_found' } }, expectedActs: [] },
  { name: 'answer_call on an active call', tool: 'answer_call', args: { callId: 'call-1' }, state: ACTIVE,
    expected: { error: { code: 'call_not_ringing' } }, expectedActs: [] },
  { name: 'hang_up on a ringing call', tool: 'hang_up', args: { callId: 'call-1' }, state: RINGING,
    expected: { error: { code: 'call_not_active' } }, expectedActs: [] },
  { name: 'set_camera turns the camera on', tool: 'set_camera', args: { callId: 'call-1', on: true }, state: ACTIVE,
    expected: { ok: true }, expectedActs: [{ action: 'set_camera', options: { camera: true } }] },
  { name: 'open_call_stream gives the url and token', tool: 'open_call_stream', args: { callId: 'call-1' }, state: ACTIVE,
    expected: { url: 'ws://127.0.0.1:38572/call-stream', token: 'fake-token' }, expectedActs: [] },
];

export const DENIED_CASE = { tool: 'answer_call', args: { callId: 'call-1' }, state: RINGING, denied: 'permission_call_answer_off',
  expected: { code: 'PERMISSION_DENIED', message: 'permission_call_answer_off' } };

export const DECIDE_CALL_CASES: { name: string; input: Parameters<typeof import('../../src/main/permissions/index.ts').decideCallAction>[0];
  expected: unknown }[] = [
  { name: 'answer with the switch on', input: { action: 'answer', chat: { level: 'read', callAnswer: true }, accountVerified: true,
    agent: 'registered' }, expected: { allowed: true } },
  { name: 'answer with the switch off', input: { action: 'answer', chat: { level: 'auto', callAnswer: false }, accountVerified: true,
    agent: 'registered' }, expected: { allowed: false, code: 'permission_call_answer_off' } },
  { name: 'hidden chat', input: { action: 'hang_up', chat: { level: 'hidden', callAnswer: true }, accountVerified: true, agent: 'registered' },
    expected: { allowed: false, code: 'permission_hidden' } },
  { name: 'decline needs no switch and no registration', input: { action: 'decline', chat: { level: 'read', callAnswer: false },
    accountVerified: false, agent: 'none' }, expected: { allowed: true } },
  { name: 'unknown chat cannot be answered', input: { action: 'answer', chat: null, accountVerified: true, agent: 'registered' },
    expected: { allowed: false, code: 'permission_call_chat_unknown' } },
  { name: 'unknown chat can be hung up', input: { action: 'hang_up', chat: null, accountVerified: true, agent: 'none' },
    expected: { allowed: true } },
  { name: 'stream needs a verified account', input: { action: 'open_stream', chat: { level: 'read', callAnswer: true }, accountVerified: false,
    agent: 'registered' }, expected: { allowed: false, code: 'permission_account_unverified' } },
  { name: 'answer needs a registered agent', input: { action: 'answer', chat: { level: 'read', callAnswer: true }, accountVerified: true,
    agent: 'none' }, expected: { allowed: false, code: 'permission_agent_not_registered' } },
  { name: 'an invalid token cannot turn the camera on', input: { action: 'set_camera', chat: { level: 'read', callAnswer: true },
    accountVerified: true, agent: 'invalid' }, expected: { allowed: false, code: 'permission_agent_token_invalid' } },
  { name: 'a token of another LINE account cannot open the stream', input: { action: 'open_stream',
    chat: { level: 'read', callAnswer: true }, accountVerified: true, agent: 'other_account' },
    expected: { allowed: false, code: 'permission_agent_other_account' } },
];

export const NEXT_CALL_CASES = [
  { name: 'a new ringing call gets the new id', prev: 'none', newId: 'call-1',
    observed: { phase: 'ringing', title: 'Fake A', media: 'voice', camera: false }, chat: { chatType: 'direct', chatId: 'uA' }, expected: RINGING },
  { name: 'ringing to active keeps the id', prev: 'ringing', newId: 'call-9',
    observed: { phase: 'active', title: 'Fake A', media: 'voice', camera: false }, chat: { chatType: 'direct', chatId: 'uA' }, expected: ACTIVE },
  { name: 'another caller is another call', prev: 'ringing', newId: 'call-2',
    observed: { phase: 'ringing', title: 'Fake B', media: 'video', camera: false }, chat: null,
    expected: { phase: 'ringing', callId: 'call-2', chatId: null, title: 'Fake B', chatType: null, media: 'video', camera: false } },
  { name: 'the call ends', prev: 'active', newId: 'call-9', observed: { phase: 'none' }, chat: null, expected: NONE },
  { name: 'an answered 1:1 voice call without a name keeps the caller', prev: 'ringing', newId: 'call-9',
    observed: { phase: 'active', title: null, media: 'voice', camera: false }, chat: null, expected: ACTIVE },
  { name: 'a ringing call whose name could not be read has no chat', prev: 'none', newId: 'call-3',
    observed: { phase: 'ringing', title: null, media: 'voice', camera: false }, chat: null,
    expected: { phase: 'ringing', callId: 'call-3', chatId: null, title: null, chatType: null, media: 'voice', camera: false } },
  { name: 'an answered video call keeps the chat matched while ringing', prev: 'ringing', newId: 'call-9',
    observed: { phase: 'active', title: 'Fake A', media: 'video', camera: null }, chat: null,
    expected: { ...ACTIVE, media: 'video', camera: null } },
  { name: 'a name read later fills in the same call', prev: 'unnamed', newId: 'call-9',
    observed: { phase: 'ringing', title: 'Fake A', media: 'voice', camera: false }, chat: { chatType: 'direct', chatId: 'uA' },
    expected: { ...RINGING, callId: 'call-3' } },
  { name: 'a ringing call matched later keeps the id and fills in the chat', prev: 'ringingUnmatched', newId: 'call-9',
    observed: { phase: 'ringing', title: 'Fake A', media: 'voice', camera: false }, chat: { chatType: 'direct', chatId: 'uA' },
    expected: RINGING },
] as const;

/** 自己離開、群組通話還在進行：同名的 ringing 不是新的來電。 */
const VOICE_RING = { phase: 'ringing', title: 'Fake G', media: 'voice', camera: false } as const;
export const SUPPRESS_LEFT_CASES = [
  { name: 'active to ringing with the same name is our own leave', prev: 'activeG', observed: VOICE_RING, left: null,
    expected: { observed: { phase: 'none' }, left: 'Fake G' } },
  { name: 'the same group keeps ringing after we left', prev: 'none', observed: VOICE_RING, left: 'Fake G',
    expected: { observed: { phase: 'none' }, left: 'Fake G' } },
  { name: 'the group call ends', prev: 'none', observed: { phase: 'none' }, left: 'Fake G', expected: { observed: { phase: 'none' }, left: null } },
  { name: 'another group rings', prev: 'none', observed: { ...VOICE_RING, title: 'Fake H' }, left: 'Fake G',
    expected: { observed: { ...VOICE_RING, title: 'Fake H' }, left: null } },
  { name: 'a ringing call with no leave passes through', prev: 'none', observed: VOICE_RING, left: null,
    expected: { observed: VOICE_RING, left: null } },
] as const;

/** 同名聊天室：選最近（10 分鐘內）有通話事件、而且比其他都新的那一個。 */
const NOW = 1_800_000_000_000;
export const PICK_CALL_CHAT_CASES = [
  { name: 'a single candidate is the chat', candidates: [{ chatType: 'group', chatId: 'cA', lastCallAt: null }],
    expected: { chatType: 'group', chatId: 'cA' } },
  { name: 'the one with the newest recent call event', candidates: [{ chatType: 'group', chatId: 'cA', lastCallAt: NOW - 600_000 },
    { chatType: 'group', chatId: 'cB', lastCallAt: NOW - 5_000 }], expected: { chatType: 'group', chatId: 'cB' } },
  { name: 'call events too old do not count', candidates: [{ chatType: 'group', chatId: 'cA', lastCallAt: NOW - 700_000 },
    { chatType: 'group', chatId: 'cB', lastCallAt: null }], expected: null },
  { name: 'a tie is ambiguous', candidates: [{ chatType: 'group', chatId: 'cA', lastCallAt: NOW - 5_000 },
    { chatType: 'group', chatId: 'cB', lastCallAt: NOW - 5_000 }], expected: null },
  { name: 'no candidates', candidates: [], expected: null },
] as const;
export const PICK_NOW = NOW;
export const PICK_WINDOW_MS = 600_000;
