// F9 agent 設定（純函式）與觸發器（用 node 執行假的 ACP agent）：斷言每一輪的結果與交給使用者的工具詢問。
import { afterEach, describe, expect, it } from 'vitest';
import { agentWantsEvent, AgentRunner, parseAgentConfigText, type AgentConfig, type AgentEvent, type AgentPermissionQuestion,
  type AgentTurnResult } from '../../src/main/agent/index.ts';
import {
  AGENT_WANTS_EVENT_CASES, EXPECTED_ASKED_QUESTIONS, EXPECTED_CALL_FIRST, EXPECTED_COMMAND_MISSING, EXPECTED_COMPLETED_MESSAGE,
  EXPECTED_HALT_RESULT, FAKE_ASK_EVENT, FAKE_CALL_EVENT, FAKE_HANG_EVENT, FAKE_MCP_ENDPOINT, FAKE_MESSAGE_EVENT, FAKE_RUNNER_CONFIG,
  PARSE_AGENT_CONFIG_CASES,
} from '../fixtures/agent-runner-data.ts';

describe('parseAgentConfigText', () => {
  it.each(PARSE_AGENT_CONFIG_CASES)('$name', ({ text, expected }) => {
    expect(parseAgentConfigText(text)).toEqual(expected);
  });
});

describe('agentWantsEvent', () => {
  it.each(AGENT_WANTS_EVENT_CASES)('$name', ({ text, event, expected }) => {
    expect(agentWantsEvent(parseAgentConfigText(text), event)).toEqual(expected);
  });
});

const runners: AgentRunner[] = [];
afterEach(async () => { await Promise.all(runners.splice(0).map((runner) => runner.halt())); });

function setup(config: AgentConfig, answer: 'allow' | 'reject' | 'cancelled' = 'allow', pathProblem: 'COMMAND_NOT_FOUND' | null = null) {
  const results: AgentTurnResult[] = [];
  const questions: AgentPermissionQuestion[] = [];
  const waiters: Array<{ count: number; resolve: () => void }> = [];
  const runner = new AgentRunner({
    getConfig: () => config,
    mcpEndpoint: () => FAKE_MCP_ENDPOINT,
    checkPaths: () => Promise.resolve(pathProblem),
    askUser: (question) => { questions.push(question); return Promise.resolve(answer); },
    onTurn: (result) => {
      results.push(result);
      for (const waiter of waiters) if (results.length >= waiter.count) waiter.resolve();
    },
  });
  runners.push(runner);
  const turns = (count: number): Promise<AgentTurnResult[]> => new Promise((resolve) => {
    if (results.length >= count) { resolve(results); return; }
    waiters.push({ count, resolve: () => resolve(results) });
  });
  return { runner, results, questions, turns };
}

describe('AgentRunner', () => {
  it('runs one event as one turn', async () => {
    const { runner, turns } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events] });
    runner.enqueue(FAKE_MESSAGE_EVENT);
    expect(await turns(1)).toEqual(EXPECTED_COMPLETED_MESSAGE);
  }, 20_000);

  it('runs a waiting call before the waiting messages', async () => {
    const { runner, turns } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events] });
    const other: AgentEvent = { ...FAKE_MESSAGE_EVENT, chatId: 'u0000000000000000000000000000a002' } as AgentEvent;
    runner.enqueue(FAKE_MESSAGE_EVENT);
    runner.enqueue(other);
    runner.enqueue(FAKE_CALL_EVENT);
    expect(await turns(3)).toEqual(EXPECTED_CALL_FIRST);
  }, 20_000);

  it('asks the user about a tool that is not allowed', async () => {
    const { runner, questions, turns } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events] });
    runner.enqueue(FAKE_ASK_EVENT);
    expect({ results: await turns(1), questions }).toEqual({ results: EXPECTED_COMPLETED_MESSAGE, questions: EXPECTED_ASKED_QUESTIONS });
  }, 20_000);

  it('does not ask about an allowed tool kind', async () => {
    const { runner, questions, turns } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: ['execute'], events: [...FAKE_RUNNER_CONFIG.events] });
    runner.enqueue(FAKE_ASK_EVENT);
    expect({ results: await turns(1), questions }).toEqual({ results: EXPECTED_COMPLETED_MESSAGE, questions: [] });
  }, 20_000);

  it('cancels the running turn at halt', async () => {
    const { runner, results } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events] });
    runner.enqueue(FAKE_HANG_EVENT);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await runner.halt();
    expect(results).toEqual(EXPECTED_HALT_RESULT);
  }, 30_000);

  it('fails the turn when the command is missing', async () => {
    const { runner, turns } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events] },
      'allow', 'COMMAND_NOT_FOUND');
    runner.enqueue(FAKE_MESSAGE_EVENT);
    expect({ results: await turns(1), state: runner.state }).toEqual({ results: EXPECTED_COMMAND_MISSING, state: 'error' });
  }, 20_000);

  it('drops the events when the agent is disabled', async () => {
    const { runner, results } = setup({ ...FAKE_RUNNER_CONFIG, args: [...FAKE_RUNNER_CONFIG.args], permissionAllow: [], events: [...FAKE_RUNNER_CONFIG.events], enabled: false });
    runner.enqueue(FAKE_MESSAGE_EVENT);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect({ results, queued: runner.queued, state: runner.state }).toEqual({ results: [], queued: 0, state: 'stopped' });
  });
});
