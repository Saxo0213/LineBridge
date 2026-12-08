import { describe, expect, it } from 'vitest';
import { nativeReadCount } from '../../src/main/db/repositories/native-read-count.js';
import { editVersions } from '../../src/main/db/repositories/viewer.js';
import { revisionComparableRaw } from '../../src/main/db/repositories/external-monitor.js';
import { COMPARABLE_DIFFERENT, COMPARABLE_SAME, EDIT_VERSION_CASES, READ_COUNT_CASES } from '../fixtures/read-count-data.js';

describe('nativeReadCount', () => {
  it.each(READ_COUNT_CASES)('$name', ({ raw, expected }) => {
    expect(nativeReadCount(raw)).toEqual(expected);
  });
});

describe('editVersions', () => {
  it.each(EDIT_VERSION_CASES)('$name', ({ versions, current, expected }) => {
    expect(editVersions(versions, current)).toEqual(expected);
  });
});

describe('revisionComparableRaw', () => {
  it('ignores read count, reactions and digest', () => {
    expect(revisionComparableRaw(COMPARABLE_SAME.after)).toEqual(revisionComparableRaw(COMPARABLE_SAME.before));
  });
  it('keeps content columns', () => {
    expect(revisionComparableRaw(COMPARABLE_DIFFERENT.after)).not.toEqual(revisionComparableRaw(COMPARABLE_DIFFERENT.before));
  });
});
