// F9 通話工具（注入假的狀態與操作）、通話權限、通話狀態追蹤：斷言輸入 → 輸出。
import { describe, expect, it } from 'vitest';
import { nextCallState, NO_CALL, pickCallChat, suppressLeftCall, type CallState, type ObservedCall, type ResolvedChat } from '../../src/main/call/index.ts';
import { createCallTools, McpDomainError, type CallStateView } from '../../src/main/mcp/index.ts';
import { decideCallAction } from '../../src/main/permissions/index.ts';
import { ACTIVE, CALL_TOOL_CASES, DECIDE_CALL_CASES, DENIED_CASE, NEXT_CALL_CASES, PICK_CALL_CHAT_CASES, PICK_NOW, PICK_WINDOW_MS, RINGING,
  SUPPRESS_LEFT_CASES } from '../fixtures/call-tools-data.ts';

function tools(state: CallStateView, error: string | null = null, denied: string | null = null) {
  const acts: unknown[] = [];
  const list = createCallTools({
    current: () => ({ state, error }),
    authorize: () => denied,
    act: (action, options) => { acts.push({ action, options }); return Promise.resolve({ ok: true }); },
    openStream: () => ({ url: 'ws://127.0.0.1:38572/call-stream', token: 'fake-token' }),
    log: () => undefined,
  });
  const call = (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const tool = list.find((t) => t.definition.name === name);
    if (!tool) throw new Error(`missing ${name}`);
    return tool.call(args, new AbortController().signal,
      { approved: false, caller: { status: 'registered', agentId: 'agent-1', name: 'Fake agent' } });
  };
  return { call, acts };
}

describe('call tools', () => {
  it.each(CALL_TOOL_CASES)('$name', async ({ tool, args, state, error, expected, expectedActs }) => {
    const { call, acts } = tools(state, error ?? null);
    expect({ result: await call(tool, args), acts }).toEqual({ result: expected, acts: expectedActs });
  });

  it('throws PERMISSION_DENIED when the chat may not be answered', async () => {
    const { call, acts } = tools(DENIED_CASE.state, null, DENIED_CASE.denied);
    const error = await call(DENIED_CASE.tool, DENIED_CASE.args).catch((e: unknown) => e);
    expect({ error: error instanceof McpDomainError ? { code: error.code, message: error.message } : error, acts })
      .toEqual({ error: DENIED_CASE.expected, acts: [] });
  });
});

describe('decideCallAction', () => {
  it.each(DECIDE_CALL_CASES)('$name', ({ input, expected }) => {
    expect(decideCallAction(input)).toEqual(expected);
  });
});

describe('nextCallState', () => {
  const prevOf: Record<string, CallState> = { none: NO_CALL, ringing: RINGING as CallState, active: ACTIVE as CallState,
    unnamed: { ...NO_CALL, phase: 'ringing', callId: 'call-3', media: 'voice', camera: false },
    ringingUnmatched: { ...(RINGING as CallState), chatId: null, chatType: null } };
  it.each(NEXT_CALL_CASES)('$name', ({ prev, observed, chat, newId, expected }) => {
    expect(nextCallState(prevOf[prev] ?? NO_CALL, observed as ObservedCall, chat as ResolvedChat, newId)).toEqual(expected);
  });
});

describe('suppressLeftCall', () => {
  const prevOf: Record<string, CallState> = { none: NO_CALL,
    activeG: { phase: 'active', callId: 'call-g', chatId: null, title: 'Fake G', chatType: null, media: 'voice', camera: false } };
  it.each(SUPPRESS_LEFT_CASES)('$name', ({ prev, observed, left, expected }) => {
    expect(suppressLeftCall(prevOf[prev] ?? NO_CALL, observed as ObservedCall, left)).toEqual(expected);
  });
});

describe('pickCallChat', () => {
  it.each(PICK_CALL_CHAT_CASES)('$name', ({ candidates, expected }) => {
    expect(pickCallChat(candidates as Parameters<typeof pickCallChat>[0], PICK_NOW, PICK_WINDOW_MS)).toEqual(expected);
  });
});
