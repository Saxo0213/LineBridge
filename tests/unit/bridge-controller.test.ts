// T2.2 controller 的 frame 解析：給定 frame 資料，斷言解析結果或拒絕（ASTRA_REVIEW §2.5：只做資料輸入輸出測試）。
import { describe, expect, it } from 'vitest';
import { parseDirectoryPage, parseTailWindow, parseUnreadCounts } from '../../src/main/bridge/controller.ts';
import type { ProtocolFrame } from '../../src/main/bridge/protocol.ts';
import {
  DIRECTORY_PAGE_INVALID, DIRECTORY_PAGE_TYPE, FAKE_COMPLETE_TAIL_WINDOW, FAKE_COMPLETE_TAIL_WINDOW_RESULT, FAKE_CONTROLLER_ENVELOPE,
  FAKE_CONTROLLER_REQUEST_ID, FAKE_EMPTY_FINAL_PAGE, FAKE_EMPTY_FINAL_PAGE_EXPECTED_NUMBER, FAKE_EMPTY_FINAL_PAGE_RESULT,
  FAKE_INVALID_DIRECTORY_PAGES, FAKE_INVALID_TAIL_WINDOWS, FAKE_INVALID_UNREAD_COUNTS, FAKE_TAIL_WINDOW_WITHOUT_LOWER, FAKE_UNREAD_COUNTS,
  FAKE_UNREAD_COUNTS_RESULT, FAKE_WRONG_FRAME_TYPES, FAKE_WRONG_PAGE_NUMBER_CASE, READER_PAGE_INVALID,
} from '../fixtures/bridge-controller-data.ts';

function frame(type: string, extra: Record<string, unknown>): ProtocolFrame {
  return { ...FAKE_CONTROLLER_ENVELOPE, type, ...extra } as ProtocolFrame;
}

describe('parseDirectoryPage', () => {
  it('returns an empty final directory page', () => {
    expect(parseDirectoryPage(frame(DIRECTORY_PAGE_TYPE, FAKE_EMPTY_FINAL_PAGE), FAKE_CONTROLLER_REQUEST_ID, FAKE_EMPTY_FINAL_PAGE_EXPECTED_NUMBER))
      .toEqual(FAKE_EMPTY_FINAL_PAGE_RESULT);
  });

  it('rejects a frame of another type where a directory page is expected (illegal frame order)', () => {
    for (const type of FAKE_WRONG_FRAME_TYPES) {
      expect(() => parseDirectoryPage(frame(type, FAKE_EMPTY_FINAL_PAGE), FAKE_CONTROLLER_REQUEST_ID, FAKE_EMPTY_FINAL_PAGE_EXPECTED_NUMBER))
        .toThrow(DIRECTORY_PAGE_INVALID);
    }
  });

  it('rejects a page number other than the expected one', () => {
    const { page, expectedNumber } = FAKE_WRONG_PAGE_NUMBER_CASE;
    expect(() => parseDirectoryPage(frame(DIRECTORY_PAGE_TYPE, page), FAKE_CONTROLLER_REQUEST_ID, expectedNumber))
      .toThrow(DIRECTORY_PAGE_INVALID);
  });

  it('rejects an empty page that claims more pages, a bad digest, and more than 2000 rows', () => {
    for (const [page, expectedNumber] of FAKE_INVALID_DIRECTORY_PAGES) {
      expect(() => parseDirectoryPage(frame(DIRECTORY_PAGE_TYPE, page), FAKE_CONTROLLER_REQUEST_ID, expectedNumber))
        .toThrow(DIRECTORY_PAGE_INVALID);
    }
  });
});

describe('parseTailWindow', () => {
  it('returns a complete tail window', () => {
    expect(parseTailWindow(FAKE_COMPLETE_TAIL_WINDOW)).toEqual(FAKE_COMPLETE_TAIL_WINDOW_RESULT);
    expect(parseTailWindow(FAKE_TAIL_WINDOW_WITHOUT_LOWER).lower).toBeNull();
  });

  it('rejects incomplete windows, duplicate ids, extra keys and more than 50 ids', () => {
    for (const window of FAKE_INVALID_TAIL_WINDOWS) expect(() => parseTailWindow(window)).toThrow(READER_PAGE_INVALID);
  });
});

describe('parseUnreadCounts', () => {
  it('returns the unread entries', () => {
    expect(parseUnreadCounts(FAKE_UNREAD_COUNTS)).toEqual(FAKE_UNREAD_COUNTS_RESULT);
  });

  it('rejects duplicate chats, zero or negative counts, and extra keys', () => {
    for (const counts of FAKE_INVALID_UNREAD_COUNTS) expect(() => parseUnreadCounts(counts)).toThrow(READER_PAGE_INVALID);
  });
});
