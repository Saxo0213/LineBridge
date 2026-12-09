// F9 agent 登記的假資料：token 判斷、登記表、登記 IPC。
export const FAKE_ACCOUNT_KEY = 'fakeaccountkey01';
export const FAKE_OTHER_ACCOUNT_KEY = 'fakeaccountkey02';
/** 格式正確的假 token（lbt_a1_ + 43 字元）。 */
export const FAKE_TOKEN_A1 = `lbt_a1_${'A'.repeat(43)}`;
export const FAKE_TOKEN_A2 = `lbt_a2_${'B'.repeat(43)}`;
export const FAKE_LAUNCHED_TOKEN = `lbt_a1_${'L'.repeat(43)}`;
export const FAKE_UNKNOWN_TOKEN = `lbt_a1_${'Z'.repeat(43)}`;

export const IDENTIFY_CASES: { name: string; header: string | undefined; accountKey: string | null; expected: unknown }[] = [
  { name: 'no header is not registered', header: undefined, accountKey: FAKE_ACCOUNT_KEY, expected: { status: 'none' } },
  { name: 'a header that is not Bearer is invalid', header: 'Basic abc', accountKey: FAKE_ACCOUNT_KEY, expected: { status: 'invalid' } },
  { name: 'a token in the wrong format is invalid', header: 'Bearer lbt_x', accountKey: FAKE_ACCOUNT_KEY, expected: { status: 'invalid' } },
  { name: 'an unknown token is invalid', header: `Bearer ${FAKE_UNKNOWN_TOKEN}`, accountKey: FAKE_ACCOUNT_KEY, expected: { status: 'invalid' } },
  { name: 'a token of this account is registered', header: `Bearer ${FAKE_TOKEN_A1}`, accountKey: FAKE_ACCOUNT_KEY,
    expected: { status: 'registered', agentId: 'agent-a1', name: 'Fake A1 agent' } },
  { name: 'a token of another account is refused', header: `Bearer ${FAKE_TOKEN_A2}`, accountKey: FAKE_ACCOUNT_KEY,
    expected: { status: 'other_account' } },
  { name: 'no token works before the account is confirmed', header: `Bearer ${FAKE_TOKEN_A1}`, accountKey: null,
    expected: { status: 'other_account' } },
  { name: 'the launched agent token is registered', header: `Bearer ${FAKE_LAUNCHED_TOKEN}`, accountKey: FAKE_ACCOUNT_KEY,
    expected: { status: 'registered', agentId: 'launched', name: 'Fake launched agent' } },
];

/** token hash → 登記（identifyAgent 的 findByHash 用 token 原文對照，測試裡先算好 hash）。 */
export const FAKE_REGISTERED = [
  { token: FAKE_TOKEN_A1, id: 'agent-a1', name: 'Fake A1 agent', accountKey: FAKE_ACCOUNT_KEY },
  { token: FAKE_TOKEN_A2, id: 'agent-a2', name: 'Fake A2 agent', accountKey: FAKE_OTHER_ACCOUNT_KEY },
];

export const FAKE_REGISTRATION = { id: '00000000-0000-4000-8000-000000000001', name: 'Fake agent', tokenHash: 'f'.repeat(64),
  accountKey: FAKE_ACCOUNT_KEY, accountFolder: 'a1' };

export const EXPECTED_REGISTRATION_ROWS = {
  afterAdd: [{ id: FAKE_REGISTRATION.id, name: 'Fake agent', accountKey: FAKE_ACCOUNT_KEY, accountFolder: 'a1', lastUsedAt: 1234 }],
  found: { id: FAKE_REGISTRATION.id, accountFolder: 'a1' },
  missing: null,
  removed: true,
  removedAgain: false,
  afterRemove: [],
};

export const IPC_REGISTER_CASES = [
  { name: 'preview shows the name and the account', verified: true, folder: 'a1', input: { name: '  Fake agent  ' },
    expected: { ok: true, value: { name: 'Fake agent', accountFolder: 'a1' } } },
  { name: 'preview refuses before the account is confirmed', verified: false, folder: 'a1', input: { name: 'Fake agent' },
    expected: { ok: false, code: 'dashboard_account_unverified', cause: null } },
  { name: 'preview refuses an empty name', verified: true, folder: 'a1', input: { name: '   ' },
    expected: { ok: false, code: 'dashboard_invalid_input', cause: null } },
] as const;

export const IPC_APPLY_REGISTER_CASES = [
  { name: 'apply registers for the previewed account', folder: 'a1', input: { name: 'Fake agent', accountFolder: 'a1' },
    expected: { ok: true, value: { id: 'fake-id', name: 'Fake agent', accountFolder: 'a1', token: 'fake-token-a1' } },
    expectedRegistered: [{ name: 'Fake agent', accountFolder: 'a1' }] },
  { name: 'apply refuses after the LINE account changed', folder: 'a2', input: { name: 'Fake agent', accountFolder: 'a1' },
    expected: { ok: false, code: 'dashboard_config_changed', cause: null }, expectedRegistered: [] },
] as const;
