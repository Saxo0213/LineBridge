// F9 agent 觸發器的對外介面（M11，ARCHITECTURE〈模組化介面〉）。
import type { ChatType } from '../../shared/contracts/account.js';

/** 觸發 agent 的事件（F9〈agent 觸發器〉）。 */
export type AgentEvent =
  | { event: 'call_incoming'; callId: string; chatId: string; title: string; chatType: ChatType; media: 'voice' | 'video' }
  | { event: 'message_received'; chatId: string; title: string; chatType: ChatType; messageIds: string[] };

export type AgentEventName = AgentEvent['event'];

/** 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）：ACP client 的代碼照 LINEJS，加上觸發器自己的。 */
export const AGENT_ERROR_CODES = [
  'ACP_SPAWN_FAILED', 'ACP_PROTOCOL_ERROR', 'ACP_AUTH_REQUIRED', 'ACP_TURN_TIMEOUT', 'ACP_PROCESS_EXITED', 'ACP_CANCELLED',
  'agent_not_configured', 'agent_command_not_found', 'agent_cwd_not_found',
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

export { dequeueEvent, enqueueEvent, MAX_MERGED_MESSAGE_IDS } from './event-queue.js';
export { eventPrompt } from './event-prompt.js';
export { messageEventsFrom, type IncomingMessage } from './message-events.js';
export { MAX_ROWS_PER_ROUND, MessageTrigger, type MessageTriggerDeps } from './message-trigger.js';
export { PERMISSION_QUESTION_TIMEOUT_MS, PermissionQuestions, type PendingPermissionQuestion } from './permission-questions.js';
export { REGISTRATION_REQUEST_TIMEOUT_MS, RegistrationRequests, type PendingRegistrationRequest, type RegistrationDecision,
  type RegistrationRequest } from './registration-requests.js';
export { checkAcpBotPaths, type AcpBotPathProblem } from './agent-paths.js';
export { AGENT_EVENT_NAMES, AGENT_TOOL_KINDS, AgentConfigSchema, agentWantsEvent, parseAgentConfigText, type AgentConfig,
  type AgentToolKind } from './agent-config.js';
export { bearerToken, hashAgentToken, identifyAgent, issueAgentToken, LAUNCHED_AGENT_ID, type AgentIdentifyDeps,
  type AgentIdentity } from './agent-token.js';
export { AGENT_TEST_TIMEOUT_MS, testAgent, type AgentTestDeps, type AgentTestResult } from './agent-test.js';
export { AgentRunner, type AgentClient, type AgentPermissionQuestion, type AgentRunnerDeps, type AgentRunnerState,
  type AgentTurnResult, type AgentTurnStatus } from './agent-runner.js';
