// MetaRepository：給定 meta 內容與綁定輸入，斷言選定的來源（資料輸入輸出測試，只用假資料）。
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { MetaRepository } from '../../src/main/db/repositories/meta.ts';

const MID_A = 'u' + '0'.repeat(32);
const MID_B = 'u' + '1'.repeat(32);
const DIGEST_1 = '1'.repeat(64);
const DIGEST_2 = '2'.repeat(64);

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  return new MetaRepository(db);
}

describe('MetaRepository.bindVerifiedExternalSource', () => {
  it('creates generation 1 when nothing is selected, and stores the selection', () => {
    const meta = setup();
    expect(meta.getSelectedExternalSource()).toBeNull();
    const bound = meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_1 });
    expect(bound.generation).toBe(1);
    expect(meta.getSelectedExternalSource()).toEqual({ ownMid: MID_A, sourceId: bound.sourceId, generation: 1, sourceIdentityDigest: DIGEST_1 });
  });

  it('keeps the same source when the identity digest and account are unchanged', () => {
    const meta = setup();
    const first = meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_1 });
    expect(meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_1 })).toEqual(first);
  });

  it('creates a new source with the next generation when the identity digest or the account changes', () => {
    const meta = setup();
    const first = meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_1 });
    const second = meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_2 });
    expect(second.generation).toBe(2);
    expect(second.sourceId).not.toBe(first.sourceId);
    const third = meta.bindVerifiedExternalSource({ ownMid: MID_B, sourceIdentityDigest: DIGEST_2 });
    expect(third.generation).toBe(3);
    // 換回舊的 digest 也不重用已用過的 generation。
    expect(meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: DIGEST_1 }).generation).toBe(4);
  });

  it('rejects an invalid digest or an empty MID', () => {
    const meta = setup();
    expect(() => meta.bindVerifiedExternalSource({ ownMid: MID_A, sourceIdentityDigest: 'x' })).toThrow('Invalid external source identity digest');
    expect(() => meta.bindVerifiedExternalSource({ ownMid: '', sourceIdentityDigest: DIGEST_1 })).toThrow('Invalid verified LINE MID');
    expect(meta.getSelectedExternalSource()).toBeNull();
  });

  it('returns null for a malformed stored selection', () => {
    const meta = setup();
    meta.setJson('external_source', { ownMid: MID_A, sourceId: 's', generation: 0, sourceIdentityDigest: DIGEST_1 });
    expect(meta.getSelectedExternalSource()).toBeNull();
  });
});

describe('MetaRepository official build trust', () => {
  it('round-trips the stored trust document', () => {
    const meta = setup();
    expect(meta.getOfficialBuildTrust()).toBeNull();
    meta.setOfficialBuildTrust({ schemaVersion: 1, accepted: [] });
    expect(meta.getOfficialBuildTrust()).toEqual({ schemaVersion: 1, accepted: [] });
  });
});
