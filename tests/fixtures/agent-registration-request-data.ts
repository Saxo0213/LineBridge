// F9 agent 登記要求（MCP request_agent_registration）的假資料。
import type { RegistrationAnswer } from '../../src/main/mcp/index.ts';

export const FAKE_REQUEST = { name: 'Fake bot', accountFolder: 'a2' };
export const FAKE_NOW = 1_000_000;
export const FAKE_TIMEOUT_MS = 60_000;

/** RegistrationRequests：一筆要求在各種結束方式下的結果。 */
export const EXPECTED_QUEUE = {
  pending: [{ name: 'Fake bot', accountFolder: 'a2', expiresAt: FAKE_NOW + FAKE_TIMEOUT_MS }],
  secondAsk: 'busy',
  decideUnknown: false,
  decideKnown: true,
  answer: 'approved',
  afterAnswer: [],
};
export const EXPECTED_REJECTED = 'rejected';
export const EXPECTED_ABORTED = { beforeAsk: 'cancelled', duringAsk: 'cancelled', afterAbort: [] };
export const EXPECTED_EXPIRED = { answer: 'expired', afterExpire: [] };

interface ToolCase {
  name: string;
  args: Record<string, unknown>;
  /** 詢問前、確認後的帳號。 */
  accounts: [{ folder: string; verified: boolean }, { folder: string; verified: boolean }];
  answer: RegistrationAnswer;
  expected: { result: unknown; asked: { name: string; accountFolder: string }[]; registered: { name: string; accountFolder: string }[] };
}

const a2 = { folder: 'a2', verified: true };
const asked = [{ name: 'Fake bot', accountFolder: 'a2' }];
export const REGISTRATION_TOOL_CASES: ToolCase[] = [
  { name: 'confirmed: returns the token of the current account', args: { name: '  Fake bot  ' }, accounts: [a2, a2], answer: 'approved',
    expected: { result: { token: 'fake-token-a2', accountFolder: 'a2' }, asked, registered: asked } },
  { name: 'rejected', args: { name: 'Fake bot' }, accounts: [a2, a2], answer: 'rejected',
    expected: { result: { error: { code: 'agent_registration_rejected' } }, asked, registered: [] } },
  { name: 'no answer in time', args: { name: 'Fake bot' }, accounts: [a2, a2], answer: 'expired',
    expected: { result: { error: { code: 'agent_registration_expired' } }, asked, registered: [] } },
  { name: 'another request is waiting', args: { name: 'Fake bot' }, accounts: [a2, a2], answer: 'busy',
    expected: { result: { error: { code: 'agent_registration_busy' } }, asked, registered: [] } },
  { name: 'the request ended', args: { name: 'Fake bot' }, accounts: [a2, a2], answer: 'cancelled',
    expected: { result: { error: { code: 'agent_registration_cancelled' } }, asked, registered: [] } },
  { name: 'account not verified: no card', args: { name: 'Fake bot' }, accounts: [{ folder: 'a2', verified: false }, a2], answer: 'approved',
    expected: { result: { error: { code: 'agent_account_unverified' } }, asked: [], registered: [] } },
  { name: 'LINE account changed while waiting', args: { name: 'Fake bot' }, accounts: [a2, { folder: 'a3', verified: true }], answer: 'approved',
    expected: { result: { error: { code: 'agent_account_changed' } }, asked, registered: [] } },
];

export const INVALID_TOOL_ARGS: { name: string; args: Record<string, unknown> }[] = [
  { name: 'empty name', args: { name: '   ' } },
  { name: 'control character', args: { name: 'bot\u0007' } },
  { name: 'name too long', args: { name: 'x'.repeat(101) } },
  { name: 'extra field', args: { name: 'bot', token: 'x' } },
  { name: 'no name', args: {} },
];
