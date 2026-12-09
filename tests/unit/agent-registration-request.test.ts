// F9 agent 登記要求：RegistrationRequests 與 request_agent_registration。斷言輸入 → 輸出。
import { describe, expect, it } from 'vitest';
import { RegistrationRequests } from '../../src/main/agent/index.ts';
import { McpDomainError } from '../../src/main/mcp/contracts.ts';
import { createRegistrationTool } from '../../src/main/mcp/index.ts';
import {
  EXPECTED_ABORTED, EXPECTED_EXPIRED, EXPECTED_QUEUE, EXPECTED_REJECTED, FAKE_NOW, FAKE_REQUEST, FAKE_TIMEOUT_MS, INVALID_TOOL_ARGS,
  REGISTRATION_TOOL_CASES,
} from '../fixtures/agent-registration-request-data.ts';

const withoutId = (items: { name: string; accountFolder: string; expiresAt: number }[]) =>
  items.map(({ name, accountFolder, expiresAt }) => ({ name, accountFolder, expiresAt }));

describe('RegistrationRequests', () => {
  it('keeps one request, answers busy to a second one, and ends with the decision', async () => {
    const queue = new RegistrationRequests(FAKE_TIMEOUT_MS, () => FAKE_NOW);
    const answer = queue.ask(FAKE_REQUEST, new AbortController().signal);
    const pending = queue.list();
    const secondAsk = await queue.ask(FAKE_REQUEST, new AbortController().signal);
    const decideUnknown = queue.decide('00000000-0000-4000-8000-000000000000', true);
    const decideKnown = queue.decide(pending[0]?.id ?? '', true);
    expect({ pending: withoutId(pending), secondAsk, decideUnknown, decideKnown, answer: await answer, afterAnswer: queue.list() })
      .toEqual(EXPECTED_QUEUE);
  });

  it('answers rejected when the user cancels', async () => {
    const queue = new RegistrationRequests(FAKE_TIMEOUT_MS, () => FAKE_NOW);
    const answer = queue.ask(FAKE_REQUEST, new AbortController().signal);
    queue.decide(queue.list()[0]?.id ?? '', false);
    expect(await answer).toEqual(EXPECTED_REJECTED);
  });

  it('answers cancelled when the MCP request ends', async () => {
    const queue = new RegistrationRequests(FAKE_TIMEOUT_MS, () => FAKE_NOW);
    const aborted = new AbortController();
    aborted.abort();
    const beforeAsk = await queue.ask(FAKE_REQUEST, aborted.signal);
    const live = new AbortController();
    const answer = queue.ask(FAKE_REQUEST, live.signal);
    live.abort();
    expect({ beforeAsk, duringAsk: await answer, afterAbort: queue.list() }).toEqual(EXPECTED_ABORTED);
  });

  it('answers expired when nobody answers in time', async () => {
    const queue = new RegistrationRequests(5, () => FAKE_NOW);
    const answer = await queue.ask(FAKE_REQUEST, new AbortController().signal);
    expect({ answer, afterExpire: queue.list() }).toEqual(EXPECTED_EXPIRED);
  });
});

describe('request_agent_registration', () => {
  it.each(REGISTRATION_TOOL_CASES)('$name', async ({ args, accounts, answer, expected }) => {
    const asked: { name: string; accountFolder: string }[] = [];
    const registered: { name: string; accountFolder: string }[] = [];
    let reads = 0;
    const tool = createRegistrationTool({
      currentAccount: () => accounts[Math.min(reads++, 1)] ?? accounts[1],
      ask: (request) => { asked.push(request); return Promise.resolve(answer); },
      register: (name, accountFolder) => { registered.push({ name, accountFolder }); return { token: `fake-token-${accountFolder}`, accountFolder }; },
    });
    const result = await tool.call(args, new AbortController().signal);
    expect({ result, asked, registered }).toEqual(expected);
  });

  it.each(INVALID_TOOL_ARGS)('refuses input: $name', ({ args }) => {
    const tool = createRegistrationTool({
      currentAccount: () => ({ folder: 'a2', verified: true }),
      ask: () => Promise.resolve('approved'),
      register: () => ({ token: 'x', accountFolder: 'a2' }),
    });
    let code: string | null = null;
    try { tool.precheck?.(args); } catch (error) { code = error instanceof McpDomainError ? `${error.code}:${error.message}` : 'other'; }
    expect(code).toEqual('INVALID_INPUT:agent_invalid_input');
  });
});
