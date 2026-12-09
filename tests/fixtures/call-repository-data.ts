// F9 call_answer、call_log 的假資料。
import type { CallLogRecord } from '../../src/main/db/index.ts';

export const FAKE_CALL_CHAT = { chatType: 'direct', chatId: 'u0000000000000000000000000000c001' } as const;
export const FAKE_OTHER_CHAT = { chatType: 'group', chatId: 'c0000000000000000000000000000c002' } as const;

export const EXPECTED_CALL_ANSWER_AFTER_ON = { single: true, other: false,
  list: [{ chatType: 'direct', chatId: 'u0000000000000000000000000000c001' }] };
export const EXPECTED_CALL_ANSWER_AFTER_OFF = { single: false, list: [] };

export const FAKE_CALL_LOGS: CallLogRecord[] = [
  { callId: 'call-1', chatType: 'direct', chatId: 'u0000000000000000000000000000c001', action: 'answer', result: 'ok' },
  { callId: 'call-1', chatType: 'direct', chatId: 'u0000000000000000000000000000c001', action: 'hang_up', result: 'call_not_active' },
];

/** 新到舊，不含 id 和 at。 */
export const EXPECTED_CALL_LOGS = [
  { callId: 'call-1', chatType: 'direct', chatId: 'u0000000000000000000000000000c001', action: 'hang_up', result: 'call_not_active' },
  { callId: 'call-1', chatType: 'direct', chatId: 'u0000000000000000000000000000c001', action: 'answer', result: 'ok' },
];

export const FAKE_AGENT_CONFIG_TEXT = '{"command":"C:\\\\fake\\\\agent.exe"}';
