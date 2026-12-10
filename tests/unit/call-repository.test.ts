// F9 call_answer、call_log、agent 設定文字：寫入後讀回的結果。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { CallRepository } from '../../src/main/db/repositories/calls.ts';
import { SETTINGS_KEYS, SettingsRepository } from '../../src/main/db/repositories/settings.ts';
import {
  EXPECTED_CALL_ANSWER_AFTER_DEFAULT, EXPECTED_CALL_ANSWER_AFTER_OFF, EXPECTED_CALL_ANSWER_AFTER_ON, EXPECTED_CALL_LOGS, EXPECTED_DEFAULT_CALL_ANSWER, FAKE_AGENT_CONFIG_TEXT, FAKE_CALL_CHAT,
  FAKE_CALL_LOGS, FAKE_OTHER_CHAT,
} from '../fixtures/call-repository-data.ts';

function open(): CallRepository {
  const db = openDatabase(':memory:');
  migrate(db);
  return new CallRepository(db);
}

describe('CallRepository', () => {
  it('sets the call answer permission for one chat only', () => {
    const calls = open();
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, true);
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, true);
    expect({ single: calls.getCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId),
      other: calls.getCallAnswer(FAKE_OTHER_CHAT.chatType, FAKE_OTHER_CHAT.chatId),
      otherWithDefaultOn: calls.isCallAnswer(FAKE_OTHER_CHAT.chatType, FAKE_OTHER_CHAT.chatId, true), list: calls.listCallAnswer() })
      .toEqual(EXPECTED_CALL_ANSWER_AFTER_ON);
  });

  it('keeps an explicit off even when the default is on', () => {
    const calls = open();
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, true);
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, false);
    expect({ single: calls.getCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId),
      withDefaultOn: calls.isCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, true), list: calls.listCallAnswer() })
      .toEqual(EXPECTED_CALL_ANSWER_AFTER_OFF);
  });

  it('goes back to the default', () => {
    const calls = open();
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, false);
    calls.setCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, null);
    expect({ single: calls.getCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId),
      withDefaultOn: calls.isCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, true),
      withDefaultOff: calls.isCallAnswer(FAKE_CALL_CHAT.chatType, FAKE_CALL_CHAT.chatId, false), list: calls.listCallAnswer() })
      .toEqual(EXPECTED_CALL_ANSWER_AFTER_DEFAULT);
  });

  it('lists the call log newest first', () => {
    const calls = open();
    for (const record of FAKE_CALL_LOGS) calls.appendLog(record);
    expect(calls.listLog(10).map((row) => ({ callId: row.callId, chatType: row.chatType, chatId: row.chatId, action: row.action,
      result: row.result }))).toEqual(EXPECTED_CALL_LOGS);
  });
});

describe('SettingsRepository text values', () => {
  it('reads back the agent config text', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const settings = new SettingsRepository(db);
    const before = settings.getText(SETTINGS_KEYS.agentConfig);
    settings.setText(SETTINGS_KEYS.agentConfig, FAKE_AGENT_CONFIG_TEXT);
    expect({ before, after: settings.getText(SETTINGS_KEYS.agentConfig) }).toEqual({ before: null, after: FAKE_AGENT_CONFIG_TEXT });
  });

  it('reads back the default call answer permission (off when never set)', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const settings = new SettingsRepository(db);
    const before = settings.getDefaultCallAnswer();
    settings.setDefaultCallAnswer(true);
    const afterOn = settings.getDefaultCallAnswer();
    settings.setDefaultCallAnswer(false);
    expect({ before, afterOn, afterOff: settings.getDefaultCallAnswer() }).toEqual(EXPECTED_DEFAULT_CALL_ANSWER);
  });
});
