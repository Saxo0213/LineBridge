// 假的 ACP agent（M11 測試用）：stdin/stdout 一行一則 JSON-RPC。不連網路、不讀寫檔案。
// - initialize → protocolVersion 1、agentInfo fake-agent、loadSession false。
// - session/new → sessionId fake-session。
// - session/prompt：prompt 文字是 "ask" 時先送 session/request_permission，回覆 "allowed:<optionId>" 或 "cancelled"；
//   其他文字回 "echo:<文字>"，分兩個 agent_message_chunk 送出，再回 stopReason end_turn。
//   文字是 "hang" 時不回覆（測逾時）。
//   觸發器的事件 JSON：title 是 "ask"／"hang" 時和上面相同。
import { createInterface } from 'node:readline';

let nextId = 1000;
const waiting = new Map();
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const chunk = (sessionId, text) => send({ method: 'session/update', params: { sessionId,
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined && waiting.has(message.id)) {
    waiting.get(message.id)(message.result);
    waiting.delete(message.id);
    return;
  }
  if (message.method === 'initialize') {
    send({ id: message.id, result: { protocolVersion: 1, agentInfo: { name: 'fake-agent', title: 'Fake', version: '0' },
      agentCapabilities: { loadSession: false, promptCapabilities: { image: false } }, authMethods: [] } });
  } else if (message.method === 'session/new') {
    send({ id: message.id, result: { sessionId: 'fake-session' } });
  } else if (message.method === 'session/prompt') {
    const { sessionId, prompt } = message.params;
    const text = prompt[0].text;
    let title = null;
    try { title = JSON.parse(text).title ?? null; } catch { /* 不是事件 JSON */ }
    if (text === 'hang' || title === 'hang') return;
    if (text === 'ask' || title === 'ask') {
      const id = nextId++;
      waiting.set(id, (result) => {
        const outcome = result.outcome.outcome === 'selected' ? `allowed:${result.outcome.optionId}` : 'cancelled';
        chunk(sessionId, outcome);
        send({ id: message.id, result: { stopReason: 'end_turn' } });
      });
      send({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 't1', title: 'fake tool', kind: 'execute' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
      return;
    }
    chunk(sessionId, 'echo:');
    chunk(sessionId, text);
    send({ id: message.id, result: { stopReason: 'end_turn' } });
  } else if (message.method === 'session/cancel') {
    // 不回覆：client 5 秒後結束程序。
  } else if (message.id !== undefined) {
    send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
  }
});
