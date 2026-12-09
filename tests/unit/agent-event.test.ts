// M11 agent 事件佇列與 prompt：純函式的輸入輸出。
import { describe, expect, it } from 'vitest';
import { dequeueEvent, enqueueEvent, eventPrompt } from '../../src/main/agent/index.ts';
import { DEQUEUE_CASES, ENQUEUE_CASES, MERGE_CAP_CASE, PROMPT_CASES } from '../fixtures/agent-event-data.ts';

describe('enqueueEvent', () => {
  it.each(ENQUEUE_CASES)('$name', ({ queue, event, expected }) => {
    expect(enqueueEvent(queue, event)).toEqual(expected);
  });

  it('keeps only the newest 100 message ids after a merge', () => {
    expect(enqueueEvent(MERGE_CAP_CASE.queue, MERGE_CAP_CASE.event)).toEqual(MERGE_CAP_CASE.expected);
  });
});

describe('dequeueEvent', () => {
  it.each(DEQUEUE_CASES)('$name', ({ queue, expected }) => {
    expect(dequeueEvent(queue)).toEqual(expected);
  });
});

describe('eventPrompt', () => {
  it.each(PROMPT_CASES)('$name', ({ event, expected }) => {
    expect(eventPrompt(event)).toEqual(expected);
  });
});
