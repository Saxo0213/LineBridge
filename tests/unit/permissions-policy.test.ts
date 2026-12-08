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
import { FAKE_COMMUNITY, FAKE_DIRECT, FAKE_GROUP, FAKE_GUARD_CONFIG, FAKE_READ_TOOL, FAKE_ROOM, FAKE_SEND_TOOL, FAKE_TARGET_ROWS,
  FAKE_THREAD, FAKE_UNMAPPED_TOOL } from '../fixtures/permissions.ts';

const POLICY = { unsendableChatTypes: FAKE_GUARD_CONFIG.unsendableChatTypes };

function decide(level: PermissionLevel | null, action: PermissionAction, sendStopped = false, chatType = FAKE_GROUP.chatType) {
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
    expect(decide(null, 'read')).toEqual({ outcome: 'allow' });
    expect(decide(null, 'find_window')).toEqual({ outcome: 'allow' });
    expect(decide(null, 'send')).toEqual({ outcome: 'deny', code: 'permission_read_only' });
    expect(decide(null, 'send')).toEqual(decide('read', 'send'));
  });

  it('follows the F5 level table', () => {
    const table: Array<[PermissionLevel, PermissionAction, ReturnType<typeof decide>]> = [
      ['hidden', 'read', { outcome: 'deny', code: 'permission_hidden' }],
      ['hidden', 'find_window', { outcome: 'deny', code: 'permission_hidden' }],
      ['hidden', 'send', { outcome: 'deny', code: 'permission_hidden' }],
      ['read', 'read', { outcome: 'allow' }],
      ['read', 'find_window', { outcome: 'allow' }],
      ['read', 'send', { outcome: 'deny', code: 'permission_read_only' }],
      ['confirm', 'read', { outcome: 'allow' }],
      ['confirm', 'find_window', { outcome: 'allow' }],
      ['confirm', 'send', { outcome: 'needs_approval' }],
      ['auto', 'read', { outcome: 'allow' }],
      ['auto', 'find_window', { outcome: 'allow' }],
      ['auto', 'send', { outcome: 'allow' }],
    ];
    for (const [level, action, expected] of table) expect(decide(level, action)).toEqual(expected);
  });

  it('denies every send while the global stop switch is on, but still allows reading', () => {
    for (const level of ['read', 'confirm', 'auto'] as const) {
      expect(decide(level, 'send', true)).toEqual({ outcome: 'deny', code: 'permission_send_stopped' });
      expect(decide(level, 'read', true)).toEqual({ outcome: 'allow' });
    }
  });

  it('denies sending to the configured chat types (community, thread) even at auto', () => {
    expect(decide('auto', 'send', false, FAKE_COMMUNITY.chatType)).toEqual({ outcome: 'deny', code: 'permission_chat_type_not_sendable' });
    expect(decide('confirm', 'send', false, FAKE_THREAD.chatType)).toEqual({ outcome: 'deny', code: 'permission_chat_type_not_sendable' });
    expect(decide('auto', 'read', false, FAKE_THREAD.chatType)).toEqual({ outcome: 'allow' });
    expect(decidePermission({ level: 'auto', action: 'send', chatType: 'community', sendStopped: false }, { unsendableChatTypes: [] }))
      .toEqual({ outcome: 'allow' });
  });
});

describe('hidden chats in read results', () => {
  it('isVisible is false only for hidden', () => {
    expect([null, 'hidden', 'read', 'confirm', 'auto'].map((level) => isVisible(level as PermissionLevel | null)))
      .toEqual([true, false, true, true, true]);
  });

  it('filterVisible removes hidden chats using the stored levels, and keeps new chats', () => {
    const { permissions } = setupStore();
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'hidden');
    permissions.setLevel(FAKE_ROOM.chatType, FAKE_ROOM.chatId, 'auto');
    const visible = filterVisible(FAKE_TARGET_ROWS, (chatType, chatId) => permissions.getLevel(chatType, chatId));
    expect(visible.map((row) => row.chatId)).toEqual([FAKE_DIRECT.chatId, FAKE_ROOM.chatId]);
  });
});

describe('targetFromArguments and parsePermissionChange', () => {
  it('extracts a chat only when chatType and chatId are both valid', () => {
    expect(targetFromArguments({ chatType: 'group', chatId: 'c1', extra: 1 })).toEqual({ chatType: 'group', chatId: 'c1' });
    expect(targetFromArguments({ chatId: 'c1' })).toBeNull();
    expect(targetFromArguments({ chatType: 'square', chatId: 'c1' })).toBeNull();
    expect(targetFromArguments({ chatType: 'group', chatId: '' })).toBeNull();
  });

  it('validates an IPC permission change and returns an error code', () => {
    expect(parsePermissionChange({ chatType: 'direct', chatId: 'u1', level: 'confirm' }))
      .toEqual({ ok: true, change: { chatType: 'direct', chatId: 'u1', level: 'confirm' } });
    expect(parsePermissionChange({ chatType: 'square', chatId: 'u1', level: 'read' })).toEqual({ ok: false, code: 'permission_invalid_chat_type' });
    expect(parsePermissionChange({ chatType: 'direct', chatId: 7, level: 'read' })).toEqual({ ok: false, code: 'permission_invalid_chat_id' });
    expect(parsePermissionChange({ chatType: 'direct', chatId: 'u1', level: 'admin' })).toEqual({ ok: false, code: 'permission_invalid_level' });
    expect(parsePermissionChange(null)).toEqual({ ok: false, code: 'permission_invalid_chat_type' });
  });
});

describe('createPermissionGuard with the dispatcher', () => {
  function setupDispatcher() {
    const ctx = setupStore();
    const dispatcher = new McpDispatcher({
      config: FAKE_MCP_CONFIG,
      tools: createToolRegistry([FAKE_READ_TOOL, FAKE_SEND_TOOL, FAKE_UNMAPPED_TOOL]),
      rateLimiter: new SlidingWindowRateLimiter({ limit: 1000, windowMs: 60_000 }),
      guard: createPermissionGuard({ store: ctx.store, config: FAKE_GUARD_CONFIG }),
    });
    return { ...ctx, dispatcher };
  }

  function denied(code: string) {
    return { httpStatus: 403, body: { jsonrpc: '2.0', id: 5, error: { code: -32003, message: code, data: { code: 'PERMISSION_DENIED' } } } };
  }

  it('lets a read tool reach a new chat (default read)', async () => {
    const { dispatcher } = setupDispatcher();
    const result = await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_read', FAKE_DIRECT));
    expect(result.httpStatus).toBe(200);
    expect((result.body?.result as { structuredContent: unknown }).structuredContent).toEqual({ called: 'fake_read', args: FAKE_DIRECT });
  });

  it('blocks a read tool for a hidden chat', async () => {
    const { dispatcher, permissions } = setupDispatcher();
    permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, 'hidden');
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_read', FAKE_DIRECT))).toEqual(denied('permission_hidden'));
  });

  it('allows a read call without a chat (results are filtered by filterVisible instead)', async () => {
    const { dispatcher } = setupDispatcher();
    expect((await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_read', { query: 'x' }))).httpStatus).toBe(200);
  });

  it('applies the send rules: read denied, confirm needs approval, auto allowed, stop switch, missing chat', async () => {
    const { dispatcher, permissions, settings } = setupDispatcher();
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_send', FAKE_GROUP))).toEqual(denied('permission_read_only'));
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_send', FAKE_GROUP))).toEqual(denied('permission_approval_required'));
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect((await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_send', FAKE_GROUP))).httpStatus).toBe(200);
    settings.setSendStopped(true);
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_send', FAKE_GROUP))).toEqual(denied('permission_send_stopped'));
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_send', { text: 'x' }))).toEqual(denied('permission_target_required'));
  });

  it('denies a tool that has no action in the config', async () => {
    const { dispatcher } = setupDispatcher();
    expect(await dispatcher.handleExternalJsonRpc(rpcToolsCall('fake_unmapped', FAKE_DIRECT))).toEqual(denied('permission_tool_not_mapped'));
  });
});

describe('createPermissionGuard with several resolved chats (T5.2 find_chat_window by name)', () => {
  const signal = new AbortController().signal;
  const call = { toolName: 'fake_find_window', arguments: { title: 'Fake Person A' } };

  function guardFor(targets: readonly ChatTarget[] | null) {
    const ctx = setupStore();
    return { ...ctx, guard: createPermissionGuard({ store: ctx.store, config: FAKE_GUARD_CONFIG, resolveTarget: () => targets }) };
  }

  it('allows find_window only when every same-name chat allows it', async () => {
    const { guard, permissions } = guardFor([FAKE_DIRECT, FAKE_GROUP]);
    expect(await guard.check(call, signal)).toEqual({ allowed: true });
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'hidden');
    expect(await guard.check(call, signal)).toEqual({ allowed: false, code: 'permission_hidden' });
  });

  it('denies find_window when no chat is resolved (empty list or null)', async () => {
    expect(await guardFor([]).guard.check(call, signal)).toEqual({ allowed: false, code: 'permission_target_required' });
    expect(await guardFor(null).guard.check(call, signal)).toEqual({ allowed: false, code: 'permission_target_required' });
  });

  it('returns the first deny before any approval, and approval when one chat is confirm', async () => {
    const { guard, permissions } = guardFor([FAKE_DIRECT, FAKE_GROUP]);
    const send = { toolName: 'fake_send', arguments: {} };
    permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, 'confirm');
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(await guard.check(send, signal)).toEqual({ allowed: false, code: 'permission_approval_required' });
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'read');
    expect(await guard.check(send, signal)).toEqual({ allowed: false, code: 'permission_read_only' });
  });
});
