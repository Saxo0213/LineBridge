// F9〈設定〉「測試」：agent 只跑 initialize，然後結束程序（LineBridge 新寫）。不開 session、不送 prompt。
import { AcpClient, AcpError } from './acp/index.js';
import type { AgentConfig } from './agent-config.js';
import type { AcpBotPathProblem } from './agent-paths.js';
import type { AgentClient } from './agent-runner.js';

export const AGENT_TEST_TIMEOUT_MS = 15_000;

export type AgentTestResult = { ok: true; agentName: string | null } | { ok: false; code: string };

export interface AgentTestDeps {
  checkPaths(config: AgentConfig): Promise<AcpBotPathProblem | null>;
  createClient?(): Pick<AgentClient, 'start' | 'initialize' | 'close'>;
  timeoutMs?: number;
}

export async function testAgent(config: Pick<AgentConfig, 'command' | 'args' | 'cwd'>, deps: AgentTestDeps): Promise<AgentTestResult> {
  const problem = await deps.checkPaths(config as AgentConfig);
  if (problem === 'COMMAND_NOT_FOUND') return { ok: false, code: 'agent_command_not_found' };
  if (problem === 'CWD_NOT_FOUND') return { ok: false, code: 'agent_cwd_not_found' };
  const client = deps.createClient?.() ?? new AcpClient();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new AcpError('ACP_TURN_TIMEOUT', 'agent_test_timeout')), deps.timeoutMs ?? AGENT_TEST_TIMEOUT_MS);
  });
  try {
    const info = await Promise.race([(async () => {
      await client.start({ command: config.command, args: config.args, cwd: config.cwd });
      return client.initialize();
    })(), deadline]);
    return { ok: true, agentName: info.title ?? info.name ?? null };
  } catch (error) {
    return { ok: false, code: error instanceof AcpError ? error.code : 'agent_test_failed' };
  } finally {
    if (timer) clearTimeout(timer);
    await client.close().catch(() => undefined);
  }
}
