// T3.2 PermissionRepository、SettingsRepository：給定寫入的資料，斷言讀回的資料（in-memory DB，只用假資料）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PermissionRepository } from '../../src/main/db/repositories/permissions.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { effectiveLevel } from '../../src/main/permissions/index.ts';
import { FAKE_DIRECT, FAKE_GROUP } from '../fixtures/permissions.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, permissions: new PermissionRepository(db), settings: new SettingsRepository(db) };
}

describe('PermissionRepository', () => {
  it('returns null for a chat that was never set, which the policy treats as read', () => {
    const { permissions } = setup();
    expect(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId)).toBeNull();
    expect(effectiveLevel(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId))).toBe('read');
    expect(permissions.listPermissions()).toEqual([]);
  });

  it('stores and overwrites the level per chat', () => {
    const { permissions } = setup();
    permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, 'hidden');
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'confirm');
    permissions.setLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId, 'auto');
    expect(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId)).toBe('hidden');
    expect(permissions.getLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId)).toBe('auto');
    // 同一個 chatId、不同 chatType 是另一個聊天室。
    expect(permissions.getLevel('group', FAKE_DIRECT.chatId)).toBeNull();
    const rows = permissions.listPermissions();
    expect(rows.map(({ chatType, chatId, level }) => ({ chatType, chatId, level }))).toEqual([
      { chatType: 'direct', chatId: FAKE_DIRECT.chatId, level: 'hidden' },
      { chatType: 'group', chatId: FAKE_GROUP.chatId, level: 'auto' },
    ]);
    expect(rows.every((row) => Number.isSafeInteger(row.updatedAt) && row.updatedAt > 0)).toBe(true);
  });

  it('rejects an invalid level and leaves the table unchanged', () => {
    const { db, permissions } = setup();
    expect(() => permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, 'admin' as never)).toThrow('permission_invalid_level');
    expect(() => db.prepare("INSERT INTO permissions(chat_type, chat_id, level) VALUES ('direct', 'x', 'admin')").run()).toThrow();
    expect(permissions.listPermissions()).toEqual([]);
  });
});

describe('SettingsRepository send-stop switch', () => {
  it('is off when nothing is stored', () => {
    expect(setup().settings.isSendStopped()).toBe(false);
  });

  it('round-trips on and off', () => {
    const { db, settings } = setup();
    settings.setSendStopped(true);
    expect(settings.isSendStopped()).toBe(true);
    expect(db.prepare("SELECT value FROM settings WHERE key = 'send_stopped'").get()).toEqual({ value: 'true' });
    settings.setSendStopped(false);
    expect(settings.isSendStopped()).toBe(false);
    expect(db.prepare("SELECT value FROM settings WHERE key = 'send_stopped'").get()).toEqual({ value: 'false' });
  });

  it('treats an unrecognized stored value as on', () => {
    const { db, settings } = setup();
    db.prepare("INSERT INTO settings(key, value) VALUES ('send_stopped', 'garbage')").run();
    expect(settings.isSendStopped()).toBe(true);
  });
});
