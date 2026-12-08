// T5.2 find_chat_window：工具的輸入檢查與結果形狀，以及權限判斷用的「名稱 → DB 聊天室」查詢（假資料）。
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { MessageQueryRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { createFindChatWindowTool, McpDomainError, type FindChatWindowPort } from '../../src/main/mcp/index.ts';
import { at, seedReadFixture } from '../fixtures/mcp-read.ts';
import {
  AMBIGUOUS_FINDER_RESULT,
  AMBIGUOUS_TOOL_EXPECTED,
  ANY_FINDER_RESULT,
  EXACT_NAME_CASES,
  EXPECTED_NO_TARGETS,
  FAKE_EXPECTATION,
  fakeExpectations,
  FIND_TITLE,
  FINDER_OK,
  GROUP_TARGET_ARGS,
  GROUP_TARGET_EXPECTED,
  INVALID_FIND_ARGS,
  INVALID_INPUT_ERROR,
  MISMATCHED_TARGET_ARGS,
  NON_MATCHING_NAMES,
  OPENED_FINDER_RESULT,
  OPENED_WINDOW,
  SAME_NAME_DIRECT_ROW,
  SAME_NAME_EXPECTED,
  SAME_NAME_HIDDEN_CHAT,
  TARGET_MISMATCH_EXPECTED,
  TITLE_ONLY_ARGS,
  UNEXPECTED_FINDER_RESULT,
} from '../fixtures/mcp-find-chat-window-data.ts';

const signal = new AbortController().signal;

type FinderResult = Awaited<ReturnType<FindChatWindowPort['find']>>;
/** 固定結果的 finder，或依名稱與預期內容決定結果的資料表。 */
function tableFinder(result: FinderResult | ((title: string, expectation: unknown) => FinderResult)): FindChatWindowPort {
  return { find: (title, _signal, expectation) => Promise.resolve(typeof result === 'function' ? result(title, expectation) : result) };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof McpDomainError) return `${error.code}:${error.message}`;
    throw error;
  }
  throw new Error('expected an error');
}

describe('find_chat_window tool', () => {
  it('rejects missing, blank, too long, half-given and extra arguments', async () => {
    const tool = createFindChatWindowTool({ finder: tableFinder(ANY_FINDER_RESULT), expectations: fakeExpectations });
    for (const args of INVALID_FIND_ARGS) {
      expect(await codeOf(tool.call(args, signal))).toBe(INVALID_INPUT_ERROR);
    }
  });

  it('returns the opened window without ok, and failures under error', async () => {
    // 只給名稱時不帶預期內容（不用內容確認）。
    const opened = tableFinder((title, expectation) => (title === FIND_TITLE && expectation === undefined ? OPENED_FINDER_RESULT : UNEXPECTED_FINDER_RESULT));
    expect(await createFindChatWindowTool({ finder: opened, expectations: fakeExpectations }).call(TITLE_ONLY_ARGS, signal)).toEqual(OPENED_WINDOW);

    const ambiguous = tableFinder(AMBIGUOUS_FINDER_RESULT);
    expect(await createFindChatWindowTool({ finder: ambiguous, expectations: fakeExpectations }).call(TITLE_ONLY_ARGS, signal))
      .toEqual(AMBIGUOUS_TOOL_EXPECTED);
  });

  it('passes the expected content for a given chat, and refuses a chat that does not have the name', async () => {
    const finder = tableFinder((title, expectation) => (expectation === FAKE_EXPECTATION ? { ...FINDER_OK, title } : UNEXPECTED_FINDER_RESULT));
    const tool = createFindChatWindowTool({ finder, expectations: fakeExpectations });
    expect(await tool.call(GROUP_TARGET_ARGS, signal)).toEqual(GROUP_TARGET_EXPECTED);
    expect(await tool.call(MISMATCHED_TARGET_ARGS, signal)).toEqual(TARGET_MISMATCH_EXPECTED);
  });
});

describe('MessageQueryRepository.listTargetsByExactName', () => {
  let db: DatabaseSync | null = null;
  afterEach(() => {
    db?.close();
    db = null;
  });

  function setup(): { queries: MessageQueryRepository; db: DatabaseSync } {
    const opened = openDatabase(':memory:');
    db = opened;
    migrate(opened);
    seedReadFixture(opened);
    return { queries: new MessageQueryRepository(opened), db: opened };
  }

  it('matches a chat title, or a 1:1 friend nickname or display name, exactly', () => {
    const { queries } = setup();
    for (const { name, expected } of EXACT_NAME_CASES) expect(queries.listTargetsByExactName(name)).toEqual(expected);
    for (const name of NON_MATCHING_NAMES) expect(queries.listTargetsByExactName(name)).toEqual(EXPECTED_NO_TARGETS);
  });

  it('returns every same-name chat', () => {
    const { queries, db: opened } = setup();
    opened.prepare('UPDATE conversations SET title = ? WHERE chat_id = ?').run(FIND_TITLE, SAME_NAME_HIDDEN_CHAT);
    opened.prepare('INSERT INTO conversations(chat_type, chat_id, title, updated_at) VALUES (?, ?, ?, ?)')
      .run(SAME_NAME_DIRECT_ROW.chatType, SAME_NAME_DIRECT_ROW.chatId, SAME_NAME_DIRECT_ROW.title, at(SAME_NAME_DIRECT_ROW.updatedMinutes));
    expect(queries.listTargetsByExactName(FIND_TITLE)).toEqual(SAME_NAME_EXPECTED);
  });
});
