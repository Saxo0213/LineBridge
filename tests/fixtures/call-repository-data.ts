// F9 call_answer、call_log 的假資料。
import type { CallLogRecord } from '../../src/main/db/index.ts';

export const FAKE_CALL_CHAT = { chatType: 'direct', chatId: 'u0000000000000000000000000000c001' } as const;
export const FAKE_OTHER_CHAT = { chatType: 'group', chatId: 'c0000000000000000000000000000c002' } as const;

export const EXPECTED_CALL_ANSWER_AFTER_ON = { single: true, other: null, otherWithDefaultOn: true,
  list: [{ chatType: 'direct', chatId: 'u0000000000000000000000000000c001', on: true }] };
/** 個別設成不可接聽：預設是可接聽也不能接。 */
export const EXPECTED_CALL_ANSWER_AFTER_OFF = { single: false, withDefaultOn: false,
  list: [{ chatType: 'direct', chatId: 'u0000000000000000000000000000c001', on: false }] };
/** 改回預設：沒有個別設定，跟著預設。 */
export const EXPECTED_CALL_ANSWER_AFTER_DEFAULT = { single: null, withDefaultOn: true, withDefaultOff: false, list: [] };
/** 接聽權限預設值：沒有記錄是不可接聽；寫入後讀回。 */
export const EXPECTED_DEFAULT_CALL_ANSWER = { before: false, afterOn: true, afterOff: false };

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
