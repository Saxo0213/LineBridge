// M12 送出防護：同步狀態 → 能不能送出、要不要重讀帳號。
import { describe, expect, it } from 'vitest';
import { nextSendGuard } from '../../src/main/accounts/index.ts';
import { SEND_GUARD_CASES } from '../fixtures/send-guard-data.ts';

describe('nextSendGuard', () => {
  it.each(SEND_GUARD_CASES)('$name', ({ prev, status, expected }) => {
    expect(nextSendGuard(prev, status)).toEqual(expected);
  });
});
