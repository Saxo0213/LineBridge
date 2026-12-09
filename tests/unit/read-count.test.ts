import { describe, expect, it } from 'vitest';
import { nativeReadCount, withNativeReadCount } from '../../src/main/db/repositories/native-read-count.js';
import { editVersions } from '../../src/main/db/repositories/viewer.js';
import { revisionComparableRaw } from '../../src/main/db/repositories/external-monitor.js';
import { parseReadCounts } from '../../src/main/bridge/controller.js';
import { COMPARABLE_DIFFERENT, COMPARABLE_SAME, EDIT_VERSION_CASES, PARSE_READ_COUNTS_CASES, READ_COUNT_CASES,
  WITH_READ_COUNT_CASES } from '../fixtures/read-count-data.js';

describe('withNativeReadCount', () => {
  it.each(WITH_READ_COUNT_CASES)('$name', ({ raw, count, expected }) => {
    expect(withNativeReadCount(raw, count)).toEqual(expected);
  });
});

describe('parseReadCounts', () => {
  it.each(PARSE_READ_COUNTS_CASES)('$name', ({ value, expected }) => {
    let result: unknown;
    try { result = parseReadCounts(value); } catch (error) { result = (error as Error).message === 'reader_page_invalid' ? 'invalid' : error; }
    expect(result).toEqual(expected);
  });
});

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
