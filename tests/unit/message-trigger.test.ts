// F9 MessageTrigger（水位與觸發）與 PermissionQuestions（儀表板確認／取消）：斷言排進佇列的事件與回答結果。
import { describe, expect, it } from 'vitest';
import { MessageTrigger, PermissionQuestions, type AgentEvent } from '../../src/main/agent/index.ts';
import {
  EXPECTED_EVENTS_AFTER_MONITORING, EXPECTED_NOT_WANTED, FAKE_QUESTION, FAKE_ROWS_AFTER, FAKE_ROWS_BEFORE, type FakeRow,
} from '../fixtures/message-trigger-data.ts';

function setup(wanted: boolean) {
  const rows: FakeRow[] = [...FAKE_ROWS_BEFORE];
  const enqueued: AgentEvent[] = [];
  const trigger = new MessageTrigger({
    wanted: () => wanted,
    maxRowid: () => rows.reduce((max, row) => Math.max(max, row.rowid), 0),
    listAfter: (after, limit) => rows.filter((row) => row.rowid > after && !row.own).slice(0, limit)
      .map((row) => ({ rowid: row.rowid, messageId: row.messageId, chatType: row.chatType, chatId: row.chatId, title: row.title })),
    isHidden: () => false,
    enqueue: (event) => enqueued.push(event),
  });
  return { rows, enqueued, trigger };
}

describe('MessageTrigger', () => {
  it('ignores rounds before monitoring and then sends only the new messages of others', () => {
    const { rows, enqueued, trigger } = setup(true);
    const beforeMonitoring = trigger.onRoundComplete();
    trigger.onMonitoring();
    rows.push(...FAKE_ROWS_AFTER);
    trigger.onRoundComplete();
    expect({ beforeMonitoring, enqueued, watermark: trigger.currentWatermark }).toEqual(EXPECTED_EVENTS_AFTER_MONITORING);
  });

  it('only moves the watermark when the agent does not want messages', () => {
    const { rows, enqueued, trigger } = setup(false);
    trigger.onMonitoring();
    rows.push(...FAKE_ROWS_AFTER);
    const count = trigger.onRoundComplete();
    expect({ count, enqueued, watermark: trigger.currentWatermark }).toEqual(EXPECTED_NOT_WANTED);
  });
});

describe('PermissionQuestions', () => {
  it('gives the dashboard decision to the agent', async () => {
    const questions = new PermissionQuestions();
    const answer = questions.ask(FAKE_QUESTION, new AbortController().signal);
    const listed = questions.list().map(({ title, kind }) => ({ title, kind }));
    const decided = questions.decide(questions.list()[0]?.id ?? '', 'allow');
    expect({ listed, decided, answer: await answer, after: questions.list() })
      .toEqual({ listed: [FAKE_QUESTION], decided: true, answer: 'allow', after: [] });
  });

  it('answers cancelled when the time runs out', async () => {
    const questions = new PermissionQuestions(20);
    expect({ answer: await questions.ask(FAKE_QUESTION, new AbortController().signal), after: questions.list() })
      .toEqual({ answer: 'cancelled', after: [] });
  });

  it('answers cancelled when the turn ends', async () => {
    const questions = new PermissionQuestions();
    const turn = new AbortController();
    const answer = questions.ask(FAKE_QUESTION, turn.signal);
    turn.abort();
    expect({ answer: await answer, late: questions.decide('not-there', 'allow') }).toEqual({ answer: 'cancelled', late: false });
  });
});
