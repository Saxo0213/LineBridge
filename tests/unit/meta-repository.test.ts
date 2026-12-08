// MetaRepository：給定 meta 內容與綁定輸入，斷言選定的來源（資料輸入輸出測試，假資料在 tests/fixtures/meta-repository-data.ts）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { MetaRepository } from '../../src/main/db/repositories/meta.ts';
import {
  EXPECTED_BAD_DIGEST_ERROR, EXPECTED_EMPTY_MID_ERROR, EXPECTED_GENERATIONS, FAKE_BIND_A1, FAKE_BIND_A2, FAKE_BIND_B2, FAKE_BIND_BAD_DIGEST,
  FAKE_BIND_EMPTY_MID, FAKE_MALFORMED_SELECTION, FAKE_OFFICIAL_BUILD_TRUST, FAKE_SELECTION_KEY,
} from '../fixtures/meta-repository-data.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return new MetaRepository(db);
}

describe('MetaRepository.bindVerifiedExternalSource', () => {
  it('creates generation 1 when nothing is selected, and stores the selection', () => {
    const meta = setup();
    expect(meta.getSelectedExternalSource()).toBeNull();
    const bound = meta.bindVerifiedExternalSource(FAKE_BIND_A1);
    expect(bound.generation).toBe(EXPECTED_GENERATIONS[0]);
    expect(meta.getSelectedExternalSource()).toEqual({ ...FAKE_BIND_A1, sourceId: bound.sourceId, generation: EXPECTED_GENERATIONS[0] });
  });

  it('keeps the same source when the identity digest and account are unchanged', () => {
    const meta = setup();
    const first = meta.bindVerifiedExternalSource(FAKE_BIND_A1);
    expect(meta.bindVerifiedExternalSource(FAKE_BIND_A1)).toEqual(first);
  });

  it('creates a new source with the next generation when the identity digest or the account changes', () => {
    const meta = setup();
    const first = meta.bindVerifiedExternalSource(FAKE_BIND_A1);
    const second = meta.bindVerifiedExternalSource(FAKE_BIND_A2);
    expect(second.generation).toBe(EXPECTED_GENERATIONS[1]);
    expect(second.sourceId).not.toBe(first.sourceId);
    const third = meta.bindVerifiedExternalSource(FAKE_BIND_B2);
    expect(third.generation).toBe(EXPECTED_GENERATIONS[2]);
    // 換回舊的 digest 也不重用已用過的 generation。
    expect(meta.bindVerifiedExternalSource(FAKE_BIND_A1).generation).toBe(EXPECTED_GENERATIONS[3]);
  });

  it('rejects an invalid digest or an empty MID', () => {
    const meta = setup();
    expect(() => meta.bindVerifiedExternalSource(FAKE_BIND_BAD_DIGEST)).toThrow(EXPECTED_BAD_DIGEST_ERROR);
    expect(() => meta.bindVerifiedExternalSource(FAKE_BIND_EMPTY_MID)).toThrow(EXPECTED_EMPTY_MID_ERROR);
    expect(meta.getSelectedExternalSource()).toBeNull();
  });

  it('returns null for a malformed stored selection', () => {
    const meta = setup();
    meta.setJson(FAKE_SELECTION_KEY, FAKE_MALFORMED_SELECTION);
    expect(meta.getSelectedExternalSource()).toBeNull();
  });
});

describe('MetaRepository official build trust', () => {
  it('round-trips the stored trust document', () => {
    const meta = setup();
    expect(meta.getOfficialBuildTrust()).toBeNull();
    meta.setOfficialBuildTrust(FAKE_OFFICIAL_BUILD_TRUST);
    expect(meta.getOfficialBuildTrust()).toEqual(FAKE_OFFICIAL_BUILD_TRUST);
  });
});
