// T7.3 檢視器附件與搜尋跳轉：給定附件的種類與狀態、位元組數、重新取得的結果、搜尋結果的時間，
// 斷言顯示用的輸出、跳轉方向、跳轉頁面併入時間軸的結果與 viewer:retryAttachment 的 IPC 結果。
import { describe, expect, it } from 'vitest';
import { createViewerIpcHandlers, type ViewerAttachmentActions } from '../../src/main/ipc/index.ts';
import { attachmentActions, attachmentSizeLabel, formatAttachmentSize, retryResultTextKey } from '../../src/renderer/components/viewer/attachment-view.ts';
import type { ViewerRetryResult } from '../../src/shared/ipc-contract.ts';
import { fakeCodedError } from '../fixtures/errors.ts';
import { byCursorOrder, isNewerThanLoaded, mergeJumpPages } from '../../src/renderer/components/viewer/search-jump.ts';
import { FAKE_ATTACHMENT_ACTION_CASES, FAKE_CURSOR_ORDER_EXPECTED, FAKE_CURSOR_ORDER_INPUT,FAKE_JUMP_DIRECTION_CASES, FAKE_JUMP_MERGE_CASES, FAKE_RETRY_FAILED_RESULT, FAKE_RETRY_INVALID_INPUTS, FAKE_RETRY_INVALID_RESULT, FAKE_RETRY_IPC_CASES,
  FAKE_RETRY_IPC_INPUT, FAKE_RETRY_TEXT_CASES, FAKE_RETRY_THROWN_CODE, FAKE_RETRY_UNAVAILABLE_RESULT, FAKE_SIZE_CASES,
  FAKE_SIZE_LABEL_CASES, FAKE_SIZE_LOCALE, FAKE_NO_RESOLVED_PATH, FAKE_NO_RETRY_RESULT, FAKE_NO_STORE, FAKE_OPEN_SUCCESS } from '../fixtures/viewer-attachment-view.ts';

/** retry 回傳固定結果的替身；其他動作不在這裡測。 */
function actionsReturning(result: () => Promise<ViewerRetryResult>): ViewerAttachmentActions {
  return { resolvePath: () => Promise.resolve(FAKE_NO_RESOLVED_PATH), open: () => Promise.resolve(FAKE_OPEN_SUCCESS), reveal: () => undefined, retry: result };
}

describe('attachmentActions', () => {
  it.each(FAKE_ATTACHMENT_ACTION_CASES)('$kind $status', ({ kind, status, expected }) => {
    expect(attachmentActions({ kind, status })).toEqual(expected);
  });
});

describe('formatAttachmentSize', () => {
  it.each(FAKE_SIZE_CASES)('$bytes bytes', ({ bytes, expected }) => {
    expect(formatAttachmentSize(bytes, FAKE_SIZE_LOCALE)).toBe(expected);
  });
});

describe('attachmentSizeLabel', () => {
  it.each(FAKE_SIZE_LABEL_CASES)('$status $sizeBytes bytes', ({ status, sizeBytes, expected }) => {
    expect(attachmentSizeLabel({ status, sizeBytes }, FAKE_SIZE_LOCALE)).toBe(expected);
  });
});

describe('retryResultTextKey', () => {
  it.each(FAKE_RETRY_TEXT_CASES)('$result', ({ result, expected }) => {
    expect(retryResultTextKey(result)).toBe(expected);
  });
});

describe('isNewerThanLoaded', () => {
  it.each(FAKE_JUMP_DIRECTION_CASES)('$name', ({ result, newest, expected }) => {
    expect(isNewerThanLoaded(result, newest)).toBe(expected);
  });
});

describe('mergeJumpPages', () => {
  it.each(FAKE_JUMP_MERGE_CASES)('$name', ({ current, pages, newer, expected }) => {
    expect(mergeJumpPages(current, pages, newer).map((item) => item.messageId)).toEqual(expected);
  });
});

describe('byCursorOrder', () => {
  it('orders messages with the same time by message id', () => {
    expect(byCursorOrder(FAKE_CURSOR_ORDER_INPUT).map((item) => item.messageId)).toEqual(FAKE_CURSOR_ORDER_EXPECTED);
  });
});

describe('viewer retryAttachment', () => {
  it.each(FAKE_RETRY_IPC_CASES)('returns the collector result $collected', async ({ collected, expected }) => {
    const handlers = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: actionsReturning(() => Promise.resolve(collected)) });
    expect(await handlers.retryAttachment(FAKE_RETRY_IPC_INPUT)).toEqual(expected);
  });

  it('rejects invalid input, returns unavailable without the actions, and keeps the cause of an exception', async () => {
    const handlers = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: actionsReturning(() => Promise.resolve(FAKE_NO_RETRY_RESULT)) });
    for (const input of FAKE_RETRY_INVALID_INPUTS) expect(await handlers.retryAttachment(input)).toEqual(FAKE_RETRY_INVALID_RESULT);
    expect(await createViewerIpcHandlers(FAKE_NO_STORE).retryAttachment(FAKE_RETRY_IPC_INPUT)).toEqual(FAKE_RETRY_UNAVAILABLE_RESULT);
    const throwing = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: actionsReturning(() =>
      Promise.reject(fakeCodedError(FAKE_RETRY_THROWN_CODE))) });
    expect(await throwing.retryAttachment(FAKE_RETRY_IPC_INPUT)).toEqual(FAKE_RETRY_FAILED_RESULT);
  });
});
