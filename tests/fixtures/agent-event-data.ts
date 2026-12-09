// M11 agent 事件佇列與 prompt 的假資料。
import type { AgentEvent } from '../../src/main/agent/index.ts';

const call = (callId: string): AgentEvent => ({ event: 'call_incoming', callId, chatId: 'ufakecall', title: 'Fake Caller', chatType: 'direct',
  media: 'voice' });
const msg = (chatId: string, messageIds: string[], title = 'Fake Chat'): AgentEvent => ({ event: 'message_received', chatId, title,
  chatType: 'group', messageIds });

export const ENQUEUE_CASES: Array<{ name: string; queue: AgentEvent[]; event: AgentEvent; expected: AgentEvent[] }> = [
  { name: 'message to an empty queue', queue: [], event: msg('cA', ['m1']), expected: [msg('cA', ['m1'])] },
  { name: 'call goes before queued messages', queue: [msg('cA', ['m1']), msg('cB', ['m2'])], event: call('k1'),
    expected: [call('k1'), msg('cA', ['m1']), msg('cB', ['m2'])] },
  { name: 'calls keep their order', queue: [call('k1'), msg('cA', ['m1'])], event: call('k2'),
    expected: [call('k1'), call('k2'), msg('cA', ['m1'])] },
  { name: 'message of a queued chat is merged and takes the newest title', queue: [msg('cA', ['m1', 'm2']), msg('cB', ['m9'])],
    event: msg('cA', ['m2', 'm3'], 'Renamed'), expected: [msg('cA', ['m1', 'm2', 'm3'], 'Renamed'), msg('cB', ['m9'])] },
  { name: 'message of another chat type is not merged',
    queue: [{ event: 'message_received', chatId: 'cA', title: 'Fake Chat', chatType: 'direct', messageIds: ['m1'] }], event: msg('cA', ['m2']),
    expected: [{ event: 'message_received', chatId: 'cA', title: 'Fake Chat', chatType: 'direct', messageIds: ['m1'] }, msg('cA', ['m2'])] },
];

const ids = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);
/** 合併後超過 100 個 id：保留最新的 100 個。 */
export const MERGE_CAP_CASE = { queue: [msg('cA', ids(1, 90))], event: msg('cA', ids(91, 120)), expected: [msg('cA', ids(21, 120))] };

export const DEQUEUE_CASES: Array<{ name: string; queue: AgentEvent[]; expected: { next: AgentEvent | null; rest: AgentEvent[] } }> = [
  { name: 'empty', queue: [], expected: { next: null, rest: [] } },
  { name: 'first item', queue: [call('k1'), msg('cA', ['m1'])], expected: { next: call('k1'), rest: [msg('cA', ['m1'])] } },
];

export const PROMPT_CASES: Array<{ name: string; event: AgentEvent; expected: string }> = [
  { name: 'call', event: call('k1'),
    expected: '{"event":"call_incoming","callId":"k1","chatId":"ufakecall","title":"Fake Caller","chatType":"direct","media":"voice"}' },
  { name: 'message', event: msg('cA', ['m1', 'm2']),
    expected: '{"event":"message_received","chatId":"cA","title":"Fake Chat","chatType":"group","messageIds":["m1","m2"]}' },
];
