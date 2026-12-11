// T3.2 權限判斷：給定等級、動作、聊天室類型與停送開關，斷言判斷結果；給定 JSON-RPC 呼叫，斷言 dispatcher 的回應（只用假資料）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PermissionRepository } from '../../src/main/db/repositories/permissions.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { createToolRegistry, McpDispatcher } from '../../src/main/mcp/index.ts';
import { createPermissionGuard, decidePermission, filterVisible, isVisible, parsePermissionChange, targetFromArguments,
  type ChatTarget, type PermissionAction, type PermissionLevel, type PermissionStore } from '../../src/main/permissions/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_MCP_CONFIG, rpcToolsCall } from '../fixtures/mcp.ts';
import { FAKE_DIRECT, FAKE_GROUP, FAKE_GUARD_CONFIG, FAKE_READ_TOOL, FAKE_SEND_TOOL, FAKE_TARGET_ROWS,
  FAKE_UNMAPPED_TOOL } from '../fixtures/permissions.ts';
import {
  EXPECTED_FAKE_READ_RESULT, FAKE_SEND_NOT_STOPPED, FAKE_SEND_STOPPED_ON, FILTER_VISIBLE_CASE, FIND_WINDOW_CALL, GUARD_ALLOWED, LEVEL_TABLE,
  LEVELS, LOOSE_RATE_LIMIT, OK_HTTP_STATUS, PERMISSION_CHANGE_CASES, PERMISSION_CODES, READ_ARGS_WITHOUT_CHAT, SEND_ARGS_WITHOUT_CHAT,
  SEND_CALL_WITHOUT_ARGS, SEND_STOPPED_CASE, TARGET_FROM_ARGUMENTS_CASES, TOOL_NAMES, UNSENDABLE_CHAT_TYPE_CASE, UNSET_EQUALS_READ_CASE,
  UNSET_LEVEL_CASES, VISIBILITY_CASE, deniedResponse, guardDenied, FAKE_NO_RESOLVED_TARGETS, FAKE_UNRESOLVABLE_TARGETS, FAKE_UNSET_LEVEL,
} from '../fixtures/permissions-policy-data.ts';

const POLICY = { unsendableChatTypes: FAKE_GUARD_CONFIG.unsendableChatTypes };

function decide(level: PermissionLevel | null, action: PermissionAction, sendStopped = FAKE_SEND_NOT_STOPPED, chatType = FAKE_GROUP.chatType) {
  return decidePermission({ level, action, chatType, sendStopped }, POLICY);
}

function setupStore() {
  const db = openDatabase(':memory:');
  migrate(db);
  const permissions = new PermissionRepository(db);
  const settings = new SettingsRepository(db);
  const store: PermissionStore = {
    getLevel: (chatType, chatId) => permissions.getLevel(chatType, chatId),
    isSendStopped: () => settings.isSendStopped(),
  };
  return { permissions, settings, store };
}

describe('decidePermission (F5 權限等級)', () => {
  it('treats a chat that was never set as read', () => {
    for (const [action, expected] of UNSET_LEVEL_CASES) expect(decide(FAKE_UNSET_LEVEL, action)).toEqual(expected);
    const { unsetLevel, readLevel, action } = UNSET_EQUALS_READ_CASE;
    expect(decide(unsetLevel, action)).toEqual(decide(readLevel, action));
  });

  it('follows the F5 level table', () => {
    for (const [level, action, expected] of LEVEL_TABLE) expect(decide(level, action)).toEqual(expected);
  });

  it('denies every send while the global stop switch is on, but still allows reading', () => {
    for (const level of SEND_STOPPED_CASE.levels) {
      expect(decide(level, SEND_STOPPED_CASE.sendAction, SEND_STOPPED_CASE.stopped)).toEqual(SEND_STOPPED_CASE.expectedSend);
      expect(decide(level, SEND_STOPPED_CASE.readAction, SEND_STOPPED_CASE.stopped)).toEqual(SEND_STOPPED_CASE.expectedRead);
    }
  });

  it('uses normal permission levels for community and thread unless a type is explicitly blocked', () => {
    for (const [level, action, chatType, expected] of UNSENDABLE_CHAT_TYPE_CASE.calls) {
      expect(decide(level, action, FAKE_SEND_NOT_STOPPED, chatType)).toEqual(expected);
    }
    expect(decidePermission(UNSENDABLE_CHAT_TYPE_CASE.emptyPolicyInput, UNSENDABLE_CHAT_TYPE_CASE.emptyPolicy))
      .toEqual(UNSENDABLE_CHAT_TYPE_CASE.expectedWithEmptyPolicy);
    expect(decidePermission(UNSENDABLE_CHAT_TYPE_CASE.emptyPolicyInput, UNSENDABLE_CHAT_TYPE_CASE.explicitPolicy))
      .toEqual(UNSENDABLE_CHAT_TYPE_CASE.expectedWithExplicitPolicy);
  });
});

describe('hidden chats in read results', () => {
  it('isVisible is false only for hidden', () => {
    expect(VISIBILITY_CASE.levels.map((level) => isVisible(level))).toEqual(VISIBILITY_CASE.expected);
  });

  it('filterVisible removes hidden chats using the stored levels, and keeps new chats', () => {
    const { permissions } = setupStore();
    for (const { chatType, chatId, level } of FILTER_VISIBLE_CASE.stored) permissions.setLevel(chatType, chatId, level);
    const visible = filterVisible(FAKE_TARGET_ROWS, (chatType, chatId) => permissions.getLevel(chatType, chatId));
    expect(visible.map((row) => row.chatId)).toEqual(FILTER_VISIBLE_CASE.expectedChatIds);
  });
});

describe('targetFromArguments and parsePermissionChange', () => {
  it('extracts a chat only when chatType and chatId are both valid', () => {
    for (const [input, expected] of TARGET_FROM_ARGUMENTS_CASES) expect(targetFromArguments(input)).toEqual(expected);
  });

  it('validates an IPC permission change and returns an error code', () => {
    for (const [input, expected] of PERMISSION_CHANGE_CASES) expect(parsePermissionChange(input)).toEqual(expected);
  });
});

describe('createPermissionGuard with the dispatcher', () => {
  function setupDispatcher() {
    const ctx = setupStore();
    const dispatcher = new McpDispatcher({
      config: FAKE_MCP_CONFIG,
      tools: createToolRegistry([FAKE_READ_TOOL, FAKE_SEND_TOOL, FAKE_UNMAPPED_TOOL]),
      rateLimiter: new SlidingWindowRateLimiter(LOOSE_RATE_LIMIT),
      guard: createPermissionGuard({ store: ctx.store, config: FAKE_GUARD_CONFIG }),
    });
    return { ...ctx, dispatcher };
  }

  it('lets a read tool reach a new chat (default read)', async () => {
    const { dispatcher } = setupDispatcher();
    const result = await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.read, FAKE_DIRECT));
    expect(result.httpStatus).toBe(OK_HTTP_STATUS);
    expect((result.body?.result as { structuredContent: unknown }).structuredContent).toEqual(EXPECTED_FAKE_READ_RESULT);
  });

  it('blocks a read tool for a hidden chat', async () => {
    const { dispatcher, permissions } = setupDispatcher();
    permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, LEVELS.hidden);
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.read, FAKE_DIRECT))).toEqual(deniedResponse(PERMISSION_CODES.hidden));
  });

  it('allows a read call without a chat (results are filtered by filterVisible instead)', async () => {
    const { dispatcher } = setupDispatcher();
    expect((await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.read, READ_ARGS_WITHOUT_CHAT))).httpStatus).toBe(OK_HTTP_STATUS);
  });

  it('applies the send rules: read denied, confirm needs approval, auto allowed, stop switch, missing chat', async () => {
    const { dispatcher, permissions, settings } = setupDispatcher();
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.send, FAKE_GROUP))).toEqual(deniedResponse(PERMISSION_CODES.readOnly));
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, LEVELS.confirm);
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.send, FAKE_GROUP)))
      .toEqual(deniedResponse(PERMISSION_CODES.approvalRequired));
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, LEVELS.auto);
    expect((await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.send, FAKE_GROUP))).httpStatus).toBe(OK_HTTP_STATUS);
    settings.setSendStopped(FAKE_SEND_STOPPED_ON);
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.send, FAKE_GROUP))).toEqual(deniedResponse(PERMISSION_CODES.sendStopped));
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.send, SEND_ARGS_WITHOUT_CHAT)))
      .toEqual(deniedResponse(PERMISSION_CODES.targetRequired));
  });

  it('denies a tool that has no action in the config', async () => {
    const { dispatcher } = setupDispatcher();
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall(TOOL_NAMES.unmapped, FAKE_DIRECT)))
      .toEqual(deniedResponse(PERMISSION_CODES.toolNotMapped));
  });
});

describe('createPermissionGuard with several resolved chats (T5.2 find_chat_window by name)', () => {
  const signal = new AbortController().signal;

  function guardFor(targets: readonly ChatTarget[] | null) {
    const ctx = setupStore();
    return { ...ctx, guard: createPermissionGuard({ store: ctx.store, config: FAKE_GUARD_CONFIG, resolveTarget: () => targets }) };
  }

  it('allows find_window only when every same-name chat allows it', async () => {
    const { guard, permissions } = guardFor([FAKE_DIRECT, FAKE_GROUP]);
    expect(await guard.check(FIND_WINDOW_CALL, signal)).toEqual(GUARD_ALLOWED);
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, LEVELS.hidden);
    expect(await guard.check(FIND_WINDOW_CALL, signal)).toEqual(guardDenied(PERMISSION_CODES.hidden));
  });

  it('denies find_window when no chat is resolved (empty list or null)', async () => {
    expect(await guardFor(FAKE_NO_RESOLVED_TARGETS).guard.check(FIND_WINDOW_CALL, signal)).toEqual(guardDenied(PERMISSION_CODES.targetRequired));
    expect(await guardFor(FAKE_UNRESOLVABLE_TARGETS).guard.check(FIND_WINDOW_CALL, signal)).toEqual(guardDenied(PERMISSION_CODES.targetRequired));
  });

  it('returns the first deny before any approval, and approval when one chat is confirm', async () => {
    const { guard, permissions } = guardFor([FAKE_DIRECT, FAKE_GROUP]);
    permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, LEVELS.confirm);
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, LEVELS.auto);
    expect(await guard.check(SEND_CALL_WITHOUT_ARGS, signal)).toEqual(guardDenied(PERMISSION_CODES.approvalRequired));
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, LEVELS.read);
    expect(await guard.check(SEND_CALL_WITHOUT_ARGS, signal)).toEqual(guardDenied(PERMISSION_CODES.readOnly));
  });
});
