// T3.2 權限測試的假資料：假聊天室、假設定、假工具。不含任何真實聊天內容。
import type { McpTool } from '../../src/main/mcp/index.ts';
import type { ChatTarget, PermissionGuardConfig } from '../../src/main/permissions/index.ts';

export const FAKE_DIRECT: ChatTarget = { chatType: 'direct', chatId: 'u-fake-direct-0001' };
export const FAKE_GROUP: ChatTarget = { chatType: 'group', chatId: 'c-fake-group-0001' };
export const FAKE_ROOM: ChatTarget = { chatType: 'room', chatId: 'r-fake-room-0001' };
export const FAKE_COMMUNITY: ChatTarget = { chatType: 'community', chatId: 'm-fake-community-0001' };
export const FAKE_THREAD: ChatTarget = { chatType: 'thread', chatId: 't-fake-thread-0001' };

/** 讀取結果的假資料（形狀接近 list_targets 的一列）。 */
export const FAKE_TARGET_ROWS = [
  { ...FAKE_DIRECT, title: 'Fake Person A' },
  { ...FAKE_GROUP, title: 'Fake Group B' },
  { ...FAKE_ROOM, title: 'Fake Room C' },
];

export const FAKE_GUARD_CONFIG: PermissionGuardConfig = {
  unsendableChatTypes: ['community', 'thread'],
  toolActions: { fake_read: 'read', fake_find_window: 'find_window', fake_send: 'send' },
};

function fakeTool(name: string): McpTool {
  return {
    definition: { name, description: 'Fake tool for tests.', inputSchema: { type: 'object' } },
    call: (args) => Promise.resolve({ called: name, args }),
  };
}

export const FAKE_READ_TOOL = fakeTool('fake_read');
export const FAKE_SEND_TOOL = fakeTool('fake_send');
export const FAKE_UNMAPPED_TOOL = fakeTool('fake_unmapped');
