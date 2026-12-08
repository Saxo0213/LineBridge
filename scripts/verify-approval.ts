// T5.4 驗收：實際執行核准元件（真的計時器、in-memory DB、假資料），印出 pending_sends 與 send_log 的資料列。
// 用法：npm run verify:approval
// 流程：建立三筆 confirm 送出 → 第一筆核准、第二筆拒絕（直接呼叫 reject(id)，T4.5 的卡片之後會呼叫同一個函式）、第三筆等到逾時。
// 每筆的結果照 F5〈規則〉寫 send_log（核准的寫 queued，交給送出佇列；拒絕、逾時各寫一筆）。不碰 LINE、不送出。
import { migrate, openDatabase, PendingSendRepository, SendLogRepository } from '../src/main/db/index.js';
import { createApprovalBroker, type PendingSendView } from '../src/main/permissions/index.js';
import { approvalLogState, createSendLogger } from '../src/main/system/index.js';

const TIMEOUT_MS = 1_500;

async function main(): Promise<number> {
  const db = openDatabase(':memory:');
  migrate(db);
  const pending = new PendingSendRepository(db);
  const sendLog = new SendLogRepository(db);
  const logger = createSendLogger(sendLog);
  // 預設計時器會 unref（不撐住 Electron 主程序）；這支腳本沒有其他工作撐住 node，所以用一般的 setTimeout 等逾時。
  const broker = createApprovalBroker({ store: pending, config: { timeoutMs: TIMEOUT_MS }, setTimer: (callback, ms) => setTimeout(callback, ms) });
  const events: string[] = [];
  const created: PendingSendView[] = [];
  broker.onPendingSendCreated((view) => { created.push(view); events.push(`pendingSendCreated ${view.chatType}/${view.chatId}`); });
  broker.onPendingSendDecided((decided) => events.push(`pendingSendDecided ${decided.state}`));

  const requests = [
    { chatType: 'direct', chatId: 'fake-direct-1', items: [{ type: 'text', text: 'fake approve' }] },
    { chatType: 'group', chatId: 'fake-group-1', items: [{ type: 'text', text: 'fake reject' }] },
    { chatType: 'direct', chatId: 'fake-direct-2', items: [{ type: 'text', text: 'fake expire' }] },
  ];
  const started = Date.now();
  const waits = requests.map(async (request) => {
    const requestedAt = logger.nextRequestedAt();
    const outcome = await broker.request(request, new AbortController().signal);
    const logged = approvalLogState(outcome.outcome, 'code' in outcome ? outcome.code : undefined);
    const text = (request.items[0] as { text: string }).text;
    logger.record({ chatType: request.chatType, chatId: request.chatId, text, requestedAt,
      ...(logged ?? { state: 'queued' as const }) });
    return { chatId: request.chatId, outcome: outcome.outcome, waitedMs: Date.now() - started };
  });

  // MCP 呼叫在等待中：pending_sends 三筆都是 pending。
  console.log('pending while waiting:', pending.listPending().map((row) => `${row.chatId}=${row.state}`).join(', '));
  const [first, second] = created;
  if (!first || !second) return 1;
  console.log('approve(first):', JSON.stringify(broker.approve(first.id)));
  console.log('reject(second):', JSON.stringify(broker.reject(second.id)));
  const results = await Promise.all(waits);
  console.log('approve(second) again:', JSON.stringify(broker.approve(second.id)));

  console.log('events:', events.join(' | '));
  console.log('results:', JSON.stringify(results));
  const ids = new Map(created.map((view) => [view.id, view.chatId] as const));
  console.log('pending_sends:', [...ids.keys()].map((id) => {
    const row = pending.get(id);
    return `${ids.get(id)}=${row?.state}${row?.decidedAt ? ' (decided)' : ''}`;
  }).join(', '));
  console.log('send_log:', sendLog.listRecent(10).reverse().map((row) => `${row.chatId}=${row.state}${row.error ? `/${row.error}` : ''}`).join(', '));
  db.close();
  return 0;
}

process.exitCode = await main();
