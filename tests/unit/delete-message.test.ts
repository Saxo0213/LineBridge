// F3〈刪除訊息〉：delete_message 的純函式（參數、紀錄文字、代碼對應、權限、核准卡片項目）。只用假資料，只比對輸入→輸出。
import { describe, expect, it } from 'vitest';
import { deleteLogText, isChatTabInactive, parseDeleteMessageArgs } from '../../src/main/mcp/index.ts';
import { decidePermission } from '../../src/main/permissions/index.ts';
import { deleteActionCode, deleteNeighborNames, deleteSearchQuery, listedMessageNames } from '../../src/main/uia/index.ts';
import { pendingItemsView } from '../../src/renderer/components/dashboard-model.ts';
import {
  CHAT_TAB_INACTIVE_CASES,
  DELETE_ACTION_CODE_CASES,
  DELETE_LOG_TEXT_CASE,
  DELETE_NAME_FORMAT,
  DELETE_NO_CONFIG_CASE,
  LISTED_NAME_CASES,
  NEIGHBOR_CASES,
  DELETE_PERMISSION_CASES,
  DELETE_POLICY,
  DELETE_SEARCH_QUERY_CASES,
  PARSE_DELETE_CASES,
  PENDING_DELETE_ITEMS_CASE,
} from '../fixtures/delete-message-data.ts';

describe('delete_message', () => {
  it.each(PARSE_DELETE_CASES)('parses %j', (args, expected) => {
    expect(parseDeleteMessageArgs(args)).toEqual(expected);
  });

  it('logs only the message id', () => {
    expect(deleteLogText(DELETE_LOG_TEXT_CASE.messageId)).toEqual(DELETE_LOG_TEXT_CASE.expected);
  });

  it.each(DELETE_ACTION_CODE_CASES)('maps %s', (cause, expected) => {
    expect(deleteActionCode(cause)).toEqual(expected);
  });

  it.each(CHAT_TAB_INACTIVE_CASES)('chat tab inactive %j', (failure, expected) => {
    expect(isChatTabInactive(failure)).toEqual(expected);
  });

  it.each(DELETE_SEARCH_QUERY_CASES)('search query for %j (max %d)', (text, maxChars, expected) => {
    expect(deleteSearchQuery(text, maxChars)).toEqual(expected);
  });

  it.each(LISTED_NAME_CASES)('expected names for %j', (message, expected) => {
    expect(listedMessageNames(message, DELETE_NAME_FORMAT)).toEqual(expected);
  });

  it.each(NEIGHBOR_CASES)('neighbor names %#', (messages, index, expected) => {
    expect(deleteNeighborNames(messages, index, DELETE_NAME_FORMAT)).toEqual(expected);
  });

  it.each(DELETE_PERMISSION_CASES)('decides %s %s stopped=%s', (level, chatType, sendStopped, expected) => {
    expect(decidePermission({ level, action: 'delete', chatType, sendStopped }, DELETE_POLICY)).toEqual(expected);
  });

  it('denies delete without deletable chat types', () => {
    expect(decidePermission(DELETE_NO_CONFIG_CASE.input, DELETE_NO_CONFIG_CASE.policy)).toEqual(DELETE_NO_CONFIG_CASE.expected);
  });

  it('shows delete items on the approval card', () => {
    expect(pendingItemsView(PENDING_DELETE_ITEMS_CASE.items)).toEqual(PENDING_DELETE_ITEMS_CASE.expected);
  });
});
