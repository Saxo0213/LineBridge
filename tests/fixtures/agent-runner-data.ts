// F9 agent 設定與觸發器的假資料。runner 用 node 執行 tests/fixtures/fake-acp-agent.mjs。
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentEvent } from '../../src/main/agent/index.ts';

const FAKE_AGENT_SCRIPT = fileURLToPath(new URL('./fake-acp-agent.mjs', import.meta.url));

export const FAKE_RUNNER_CONFIG = {
  command: process.execPath,
  args: [FAKE_AGENT_SCRIPT],
  cwd: dirname(FAKE_AGENT_SCRIPT),
  permissionAllow: [],
  idleMinutes: 1,
  events: ['call_incoming', 'message_received'],
  enabled: true,
} as const;

export const FAKE_MCP_ENDPOINT = 'http://127.0.0.1:38571/mcp';

const chat = { chatId: 'u0000000000000000000000000000a001', chatType: 'direct' } as const;
export const FAKE_MESSAGE_EVENT: AgentEvent = { event: 'message_received', ...chat, title: 'fake chat', messageIds: ['m1'] };
export const FAKE_ASK_EVENT: AgentEvent = { event: 'message_received', ...chat, title: 'ask', messageIds: ['m2'] };
export const FAKE_HANG_EVENT: AgentEvent = { event: 'message_received', ...chat, title: 'hang', messageIds: ['m3'] };
export const FAKE_CALL_EVENT: AgentEvent = { event: 'call_incoming', callId: 'call-1', ...chat, title: 'fake chat', media: 'voice' };

export const EXPECTED_COMPLETED_MESSAGE = [{ event: 'message_received', status: 'completed', stopReason: 'end_turn', code: null }];
export const EXPECTED_CALL_FIRST = [
  { event: 'message_received', status: 'completed', stopReason: 'end_turn', code: null },
  { event: 'call_incoming', status: 'completed', stopReason: 'end_turn', code: null },
  { event: 'message_received', status: 'completed', stopReason: 'end_turn', code: null },
];
export const EXPECTED_ASKED_QUESTIONS = [{ title: 'fake tool', kind: 'execute' }];
export const EXPECTED_HALT_RESULT = [{ event: 'message_received', status: 'cancelled', stopReason: null, code: 'ACP_CANCELLED' }];
export const EXPECTED_COMMAND_MISSING = [{ event: 'message_received', status: 'failed', stopReason: null, code: 'ACP_SPAWN_FAILED' }];

/** parseAgentConfigText：輸入文字 → 設定或 null。 */
export const PARSE_AGENT_CONFIG_CASES: { name: string; text: string | null; expected: unknown }[] = [
  { name: 'nothing stored', text: null, expected: null },
  { name: 'not JSON', text: '{', expected: null },
  { name: 'defaults are filled in', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a"}',
    expected: { command: 'C:\\a\\agent.exe', args: [], cwd: 'C:\\a', permissionAllow: [], idleMinutes: 30,
      events: [], enabled: false } },
  { name: 'a stored turn time limit is dropped', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","turnTimeoutMinutes":10}',
    expected: { command: 'C:\\a\\agent.exe', args: [], cwd: 'C:\\a', permissionAllow: [], idleMinutes: 30,
      events: [], enabled: false } },
  { name: 'duplicate kinds and events are removed',
    text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","permissionAllow":["read","read"],"events":["call_incoming","call_incoming"],"enabled":true}',
    expected: { command: 'C:\\a\\agent.exe', args: [], cwd: 'C:\\a', permissionAllow: ['read'], idleMinutes: 30,
      events: ['call_incoming'], enabled: true } },
  { name: 'a .cmd command is refused', text: '{"command":"C:\\\\a\\\\agent.cmd","cwd":"C:\\\\a"}', expected: null },
  { name: 'a relative command is refused', text: '{"command":"agent.exe","cwd":"C:\\\\a"}', expected: null },
  { name: 'an unknown field is refused', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","token":"x"}', expected: null },
  { name: 'idle minutes out of range', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","idleMinutes":0}', expected: null },
];

export const AGENT_WANTS_EVENT_CASES: { name: string; text: string | null; event: 'call_incoming' | 'message_received'; expected: boolean }[] = [
  { name: 'no config', text: null, event: 'call_incoming', expected: false },
  { name: 'disabled', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","events":["call_incoming"]}', event: 'call_incoming', expected: false },
  { name: 'enabled with the event', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","events":["call_incoming"],"enabled":true}',
    event: 'call_incoming', expected: true },
  { name: 'enabled without the event', text: '{"command":"C:\\\\a\\\\agent.exe","cwd":"C:\\\\a","events":["call_incoming"],"enabled":true}',
    event: 'message_received', expected: false },
];
