// T3.2 PermissionRepository、SettingsRepository：給定寫入的資料，斷言讀回的資料（in-memory DB，假資料在 tests/fixtures）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { PermissionRepository } from '../../src/main/db/repositories/permissions.ts';
import { SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import { effectiveLevel } from '../../src/main/permissions/index.ts';
import { FAKE_DIRECT, FAKE_GROUP } from '../fixtures/permissions.ts';
import {
  EXPECTED_DEFAULT_LEVEL, EXPECTED_DIRECT_LEVEL, EXPECTED_NO_PERMISSION_ROWS, EXPECTED_GROUP_LEVEL, EXPECTED_INVALID_LEVEL_ERROR, EXPECTED_PERMISSION_ROWS,
  EXPECTED_SEND_STOPPED_OFF, EXPECTED_SEND_STOPPED_ON, FAKE_GARBAGE_SEND_STOPPED_INSERT, FAKE_INVALID_LEVEL, FAKE_INVALID_LEVEL_INSERT,
  FAKE_LEVEL_WRITES, FAKE_OTHER_TYPE_SAME_ID, FAKE_SEND_STOPPED_OFF, FAKE_SEND_STOPPED_ON, SELECT_SEND_STOPPED,
  EXPECTED_SEND_STOPPED_AFTER_OFF, EXPECTED_SEND_STOPPED_AFTER_ON, EXPECTED_SEND_STOPPED_DEFAULT, EXPECTED_SEND_STOPPED_FOR_GARBAGE,
  EXPECTED_UPDATED_AT_VALID, EXPECTED_DEFAULT_PERMISSION_AFTER_WRITE, EXPECTED_DEFAULT_PERMISSION_FOR_GARBAGE,
  EXPECTED_INITIAL_DEFAULT_PERMISSION, EXPECTED_LEVEL_AFTER_CLEAR, FAKE_DEFAULT_PERMISSION_WRITE, FAKE_GARBAGE_DEFAULT_PERMISSION_INSERT,
} from '../fixtures/permissions-repository-data.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, permissions: new PermissionRepository(db), settings: new SettingsRepository(db) };
}

describe('PermissionRepository', () => {
  it('returns null for a chat that was never set, which the policy treats as read', () => {
    const { permissions } = setup();
    expect(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId)).toBeNull();
    expect(effectiveLevel(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId))).toBe(EXPECTED_DEFAULT_LEVEL);
    expect(permissions.listPermissions()).toEqual(EXPECTED_NO_PERMISSION_ROWS);
  });

  it('stores and overwrites the level per chat', () => {
    const { permissions } = setup();
    for (const [target, level] of FAKE_LEVEL_WRITES) permissions.setLevel(target.chatType, target.chatId, level);
    expect(permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId)).toBe(EXPECTED_DIRECT_LEVEL);
    expect(permissions.getLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId)).toBe(EXPECTED_GROUP_LEVEL);
    // 同一個 chatId、不同 chatType 是另一個聊天室。
    expect(permissions.getLevel(FAKE_OTHER_TYPE_SAME_ID.chatType, FAKE_OTHER_TYPE_SAME_ID.chatId)).toBeNull();
    const rows = permissions.listPermissions();
    expect(rows.map(({ chatType, chatId, level }) => ({ chatType, chatId, level }))).toEqual(EXPECTED_PERMISSION_ROWS);
    expect(rows.every((row) => Number.isSafeInteger(row.updatedAt) && row.updatedAt > 0)).toBe(EXPECTED_UPDATED_AT_VALID);
  });

  it('rejects an invalid level and leaves the table unchanged', () => {
    const { db, permissions } = setup();
    expect(() => permissions.setLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId, FAKE_INVALID_LEVEL as never)).toThrow(EXPECTED_INVALID_LEVEL_ERROR);
    expect(() => db.prepare(FAKE_INVALID_LEVEL_INSERT).run()).toThrow();
    expect(permissions.listPermissions()).toEqual(EXPECTED_NO_PERMISSION_ROWS);
  });
});

describe('PermissionRepository.clearLevel', () => {
  it('removes only that chat\'s own level', () => {
    const { permissions } = setup();
    for (const [target, level] of FAKE_LEVEL_WRITES) permissions.setLevel(target.chatType, target.chatId, level);
    permissions.clearLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId);
    expect([permissions.getLevel(FAKE_DIRECT.chatType, FAKE_DIRECT.chatId), permissions.getLevel(FAKE_GROUP.chatType, FAKE_GROUP.chatId)])
      .toEqual([EXPECTED_LEVEL_AFTER_CLEAR, EXPECTED_GROUP_LEVEL]);
  });
});

describe('SettingsRepository default permission level', () => {
  it('is read when nothing is stored, and round-trips a written level', () => {
    const { settings } = setup();
    expect(settings.getDefaultPermissionLevel()).toEqual(EXPECTED_INITIAL_DEFAULT_PERMISSION);
    settings.setDefaultPermissionLevel(FAKE_DEFAULT_PERMISSION_WRITE);
    expect(settings.getDefaultPermissionLevel()).toEqual(EXPECTED_DEFAULT_PERMISSION_AFTER_WRITE);
  });

  it('treats an unrecognized stored value as hidden', () => {
    const { db, settings } = setup();
    db.prepare(FAKE_GARBAGE_DEFAULT_PERMISSION_INSERT).run();
    expect(settings.getDefaultPermissionLevel()).toEqual(EXPECTED_DEFAULT_PERMISSION_FOR_GARBAGE);
  });
});

describe('SettingsRepository send-stop switch', () => {
  it('is off when nothing is stored', () => {
    expect(setup().settings.isSendStopped()).toBe(EXPECTED_SEND_STOPPED_DEFAULT);
  });

  it('round-trips on and off', () => {
    const { db, settings } = setup();
    settings.setSendStopped(FAKE_SEND_STOPPED_ON);
    expect(settings.isSendStopped()).toBe(EXPECTED_SEND_STOPPED_AFTER_ON);
    expect(db.prepare(SELECT_SEND_STOPPED).get()).toEqual(EXPECTED_SEND_STOPPED_ON);
    settings.setSendStopped(FAKE_SEND_STOPPED_OFF);
    expect(settings.isSendStopped()).toBe(EXPECTED_SEND_STOPPED_AFTER_OFF);
    expect(db.prepare(SELECT_SEND_STOPPED).get()).toEqual(EXPECTED_SEND_STOPPED_OFF);
  });

  it('treats an unrecognized stored value as on', () => {
    const { db, settings } = setup();
    db.prepare(FAKE_GARBAGE_SEND_STOPPED_INSERT).run();
    expect(settings.isSendStopped()).toBe(EXPECTED_SEND_STOPPED_FOR_GARBAGE);
  });
});
