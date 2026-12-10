// F3〈標註〉：「@名稱」對到成員（照搬 LINEJS resolveAgentMentions）與 LineBridge 的標註計畫。
import { describe, expect, it } from 'vitest';
import { planMentions, resolveAgentMentions } from '../../src/main/mcp/tools/uia/agent-mentions.ts';
import { PLAN_CASES, RESOLVE_CASES, RESOLVE_SELF } from '../fixtures/mention-data.ts';

describe('resolveAgentMentions', () => {
  it.each(RESOLVE_CASES)('$text', (c) => {
    const mentions = resolveAgentMentions(c.text, c.candidates, RESOLVE_SELF, c.chatType);
    expect(mentions.map((m) => ({ slice: c.text.slice(m.start, m.end), userId: m.userId }))).toEqual(c.expected);
  });
});

describe('planMentions', () => {
  it.each(PLAN_CASES)('$text ($chatType)', (c) => {
    expect(planMentions(c.text, c.candidates, null, c.chatType)).toEqual(c.expected);
  });
});
