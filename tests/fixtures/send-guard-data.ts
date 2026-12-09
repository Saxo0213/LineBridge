// M12 送出防護的假資料：前一個狀態 + 同步狀態 → 下一個狀態。
import type { SendGuard } from '../../src/main/accounts/index.ts';

const OFF: SendGuard = { verified: false, recheckUsed: false };
const ON: SendGuard = { verified: true, recheckUsed: false };
const USED: SendGuard = { verified: false, recheckUsed: true };

export const SEND_GUARD_CASES: { name: string; prev: SendGuard; status: { state: string; code: string | null };
  expected: SendGuard & { recheck: boolean } }[] = [
  { name: 'monitoring allows sending and resets the recheck', prev: USED, status: { state: 'monitoring', code: null },
    expected: { verified: true, recheckUsed: false, recheck: false } },
  { name: 'importing keeps the value after the account check', prev: ON, status: { state: 'importing', code: null },
    expected: { verified: true, recheckUsed: false, recheck: false } },
  { name: 'importing keeps the blocked value', prev: OFF, status: { state: 'importing', code: null },
    expected: { verified: false, recheckUsed: false, recheck: false } },
  { name: 'waiting for LINE blocks sending without a recheck', prev: ON, status: { state: 'waiting_for_line', code: 'monitor_failed:process_missing' },
    expected: { verified: false, recheckUsed: false, recheck: false } },
  { name: 'retrying blocks sending', prev: ON, status: { state: 'retrying', code: 'monitor_failed:source_io_error' },
    expected: { verified: false, recheckUsed: false, recheck: false } },
  { name: 'mid mismatch blocks sending and asks for one recheck', prev: ON, status: { state: 'schema_changed', code: 'monitor_failed:mid_or_schema_mismatch' },
    expected: { verified: false, recheckUsed: true, recheck: true } },
  { name: 'a second mid mismatch does not recheck again', prev: USED, status: { state: 'schema_changed', code: 'mid_or_schema_mismatch' },
    expected: { verified: false, recheckUsed: true, recheck: false } },
  { name: 'a code that only contains the text is not a mismatch', prev: ON, status: { state: 'stopped', code: 'x_mid_or_schema_mismatch_y' },
    expected: { verified: false, recheckUsed: false, recheck: false } },
];
