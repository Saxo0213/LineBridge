// T2.2 controller 的 frame 解析：給定 frame 資料，斷言解析結果或拒絕（ASTRA_REVIEW §2.5：只做資料輸入輸出測試）。
import { describe, expect, it } from 'vitest';
import { parseDirectoryPage, parseTailWindow, parseUnreadCounts } from '../../src/main/bridge/controller.ts';
import type { ProtocolFrame } from '../../src/main/bridge/protocol.ts';

const requestId = 'a'.repeat(32);
const digest = 'b'.repeat(64);

function frame(type: string, extra: Record<string, unknown>): ProtocolFrame {
  return { version: 1, requestId, sequence: 5, type, ...extra } as ProtocolFrame;
}

describe('parseDirectoryPage', () => {
  it('returns an empty final directory page', () => {
    expect(parseDirectoryPage(frame('directory_page', { pageNumber: 1, batchDigest: digest, rows: [], hasMore: false }), requestId, 1))
      .toEqual({ requestId, pageNumber: 1, batchDigest: digest, hasMore: false, rows: [] });
  });

  it('rejects a frame of another type where a directory page is expected (illegal frame order)', () => {
    expect(() => parseDirectoryPage(frame('catalog_page', { pageNumber: 1, batchDigest: digest, rows: [], hasMore: false }), requestId, 1))
      .toThrow('reader_directory_page_invalid');
    expect(() => parseDirectoryPage(frame('page', { pageNumber: 1, batchDigest: digest, rows: [], hasMore: false }), requestId, 1))
      .toThrow('reader_directory_page_invalid');
  });

  it('rejects a page number other than the expected one', () => {
    expect(() => parseDirectoryPage(frame('directory_page', { pageNumber: 3, batchDigest: digest, rows: [], hasMore: false }), requestId, 2))
      .toThrow('reader_directory_page_invalid');
  });

  it('rejects an empty page that claims more pages, a bad digest, and more than 2000 rows', () => {
    expect(() => parseDirectoryPage(frame('directory_page', { pageNumber: 1, batchDigest: digest, rows: [], hasMore: true }), requestId, 1))
      .toThrow('reader_directory_page_invalid');
    expect(() => parseDirectoryPage(frame('directory_page', { pageNumber: 1, batchDigest: 'x', rows: [], hasMore: false }), requestId, 1))
      .toThrow('reader_directory_page_invalid');
    expect(() => parseDirectoryPage(frame('directory_page', { pageNumber: 1, batchDigest: digest, rows: new Array(2001).fill({}), hasMore: false }), requestId, 1))
      .toThrow('reader_directory_page_invalid');
  });
});

describe('parseTailWindow', () => {
  const upper = { createdTime: '1700000000000', id: 'm2' };
  const lower = { createdTime: '1690000000000', id: 'm1' };

  it('returns a complete tail window', () => {
    expect(parseTailWindow({ upper, lower, complete: true, ids: ['m1', 'm2'] }))
      .toEqual({ upper, lower, complete: true, ids: ['m1', 'm2'] });
    expect(parseTailWindow({ upper, lower: null, complete: true, ids: [] }).lower).toBeNull();
  });

  it('rejects incomplete windows, duplicate ids, extra keys and more than 50 ids', () => {
    expect(() => parseTailWindow({ upper, lower, complete: false, ids: [] })).toThrow('reader_page_invalid');
    expect(() => parseTailWindow({ upper, lower, complete: true, ids: ['m1', 'm1'] })).toThrow('reader_page_invalid');
    expect(() => parseTailWindow({ upper, lower, complete: true, ids: [], extra: 1 })).toThrow('reader_page_invalid');
    expect(() => parseTailWindow({ upper, lower, complete: true, ids: Array.from({ length: 51 }, (_, i) => `m${i}`) }))
      .toThrow('reader_page_invalid');
    expect(() => parseTailWindow({ upper: { createdTime: 'x', id: 'm2' }, lower, complete: true, ids: [] })).toThrow('reader_page_invalid');
  });
});

describe('parseUnreadCounts', () => {
  it('returns the unread entries', () => {
    expect(parseUnreadCounts({ entries: [['c1', 3], ['c2', 1]] })).toEqual({ entries: [['c1', 3], ['c2', 1]] });
  });

  it('rejects duplicate chats, zero or negative counts, and extra keys', () => {
    expect(() => parseUnreadCounts({ entries: [['c1', 3], ['c1', 1]] })).toThrow('reader_page_invalid');
    expect(() => parseUnreadCounts({ entries: [['c1', 0]] })).toThrow('reader_page_invalid');
    expect(() => parseUnreadCounts({ entries: [['c1', -1]] })).toThrow('reader_page_invalid');
    expect(() => parseUnreadCounts({ entries: [], other: 1 })).toThrow('reader_page_invalid');
  });
});
