// F9 agent 登記：token 判斷、登記表、登記 IPC。斷言輸入 → 輸出。
import { describe, expect, it } from 'vitest';
import { bearerToken, hashAgentToken, identifyAgent, issueAgentToken } from '../../src/main/agent/index.ts';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { AgentRegistrationRepository } from '../../src/main/db/repositories/agent-registrations.ts';
import { createAgentIpcHandlers, type AgentIpcDeps } from '../../src/main/ipc/index.ts';
import {
  EXPECTED_REGISTRATION_ROWS, FAKE_LAUNCHED_TOKEN, FAKE_REGISTERED, FAKE_REGISTRATION, IDENTIFY_CASES, IPC_APPLY_REGISTER_CASES,
  IPC_REGISTER_CASES,
} from '../fixtures/agent-registry-data.ts';

describe('agent token', () => {
  it('issues a token that names the LINE account folder', () => {
    const token = issueAgentToken('a3');
    expect({ prefix: token.slice(0, 7), length: token.length, hashLength: hashAgentToken(token).length })
      .toEqual({ prefix: 'lbt_a3_', length: 50, hashLength: 64 });
  });

  it.each(IDENTIFY_CASES)('$name', ({ header, accountKey, expected }) => {
    const byHash = new Map(FAKE_REGISTERED.map((item) => [hashAgentToken(item.token), item]));
    expect(identifyAgent(bearerToken(header), {
      findByHash: (hash) => byHash.get(hash) ?? null,
      currentAccountKey: () => accountKey,
      launchedToken: FAKE_LAUNCHED_TOKEN,
      launchedName: 'Fake launched agent',
    })).toEqual(expected);
  });
});

describe('AgentRegistrationRepository', () => {
  it('adds, finds, touches and removes a registration', () => {
    const db = openDatabase(':memory:');
    migrate(db);
    const repo = new AgentRegistrationRepository(db);
    repo.add(FAKE_REGISTRATION);
    repo.touch(FAKE_REGISTRATION.id, 1234);
    const afterAdd = repo.list().map(({ id, name, accountKey, accountFolder, lastUsedAt }) => ({ id, name, accountKey, accountFolder, lastUsedAt }));
    const hit = repo.findByTokenHash(FAKE_REGISTRATION.tokenHash);
    const found = hit ? { id: hit.id, accountFolder: hit.accountFolder } : null;
    const missing = repo.findByTokenHash('0'.repeat(64));
    const removed = repo.remove(FAKE_REGISTRATION.id);
    const removedAgain = repo.remove(FAKE_REGISTRATION.id);
    expect({ afterAdd, found, missing, removed, removedAgain, afterRemove: repo.list() }).toEqual(EXPECTED_REGISTRATION_ROWS);
  });
});

function ipc(folder: string, verified: boolean) {
  const registered: { name: string; accountFolder: string }[] = [];
  const deps: AgentIpcDeps = {
    status: () => ({ config: null, state: 'stopped', lastErrorCode: null, queued: 0 }),
    validateConfig: () => ({ ok: false, code: 'config' }),
    writeConfig: () => undefined,
    testConfig: () => Promise.resolve({ ok: false, code: 'agent_test_failed' }),
    listQuestions: () => [],
    decideQuestion: () => false,
    currentAccount: () => ({ folder, verified }),
    listRegistrations: () => [],
    register: (name, accountFolder) => {
      registered.push({ name, accountFolder });
      return { id: 'fake-id', name, accountFolder, token: `fake-token-${accountFolder}` };
    },
    revoke: () => false,
    listCallAnswer: () => [],
    chatTitle: () => null,
    getCallAnswer: () => null,
    setCallAnswer: () => undefined,
    getDefaultCallAnswer: () => false,
    setDefaultCallAnswer: () => undefined,
    countDefaultCallAnswer: () => 0,
    listCaptureDevices: () => Promise.resolve([]),
    getCaptureDevice: () => null,
    setCaptureDevice: () => undefined,
    testCaptureDevice: () => Promise.resolve({ ok: false, code: 'media_failed' }),
  };
  return { handlers: createAgentIpcHandlers(deps), registered };
}

describe('agent registration IPC', () => {
  it.each(IPC_REGISTER_CASES)('$name', ({ verified, folder, input, expected }) => {
    expect(ipc(folder, verified).handlers.previewRegister(input)).toEqual(expected);
  });

  it.each(IPC_APPLY_REGISTER_CASES)('$name', ({ folder, input, expected, expectedRegistered }) => {
    const { handlers, registered } = ipc(folder, true);
    expect({ result: handlers.applyRegister(input), registered }).toEqual({ result: expected, registered: expectedRegistered });
  });
});
