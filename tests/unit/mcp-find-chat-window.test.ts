// T5.2 find_chat_window：工具的輸入檢查與結果形狀，以及權限判斷用的「名稱 → DB 聊天室」查詢（假資料）。
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection.ts';
import { migrate } from '../../src/main/db/migrate.ts';
import { MessageQueryRepository, type DatabaseSync } from '../../src/main/db/index.ts';
import { createFindChatWindowTool, McpDomainError, type FindChatWindowPort } from '../../src/main/mcp/index.ts';
import { at, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_HIDDEN_CHAT, seedReadFixture } from '../fixtures/mcp-read.ts';

const signal = new AbortController().signal;

type FinderResult = Awaited<ReturnType<FindChatWindowPort['find']>>;
/** 固定結果的 finder，或依名稱與預期內容決定結果的資料表。 */
function tableFinder(result: FinderResult | ((title: string, expectation: unknown) => FinderResult)): FindChatWindowPort {
  return { find: (title, _signal, expectation) => Promise.resolve(typeof result === 'function' ? result(title, expectation) : result) };
}

/** 預期內容的假資料：只有 FAKE_GROUP_CHAT 在名稱「Fake Group」底下。 */
const fakeExpectations = (title: string, target: { chatType: string; chatId: string }): string | null =>
  title === 'Fake Group' && target.chatType === 'group' && target.chatId === FAKE_GROUP_CHAT ? 'fake-expectation' : null;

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
    const finder = tableFinder({ ok: true, title: 'x' });
    const tool = createFindChatWindowTool({ finder, expectations: fakeExpectations });
    for (const args of [{}, { title: '' }, { title: '   ' }, { title: 'a'.repeat(1001) }, { title: 'Fake Group', chatId: 'c1' },
      { title: 'Fake Group', chatType: 'group' }, { title: 'Fake Group', chatType: 'bogus', chatId: 'c1' }, { title: 'Fake Group', extra: 1 }, { title: 5 }]) {
      expect(await codeOf(tool.call(args, signal))).toBe('INVALID_INPUT:find_window_invalid_input');
    }
  });

  it('returns the opened window without ok, and failures under error', async () => {
    const result = { title: 'Fake Group', window: 'main', alreadyOpen: false, titleMatch: 'group_suffix', chatKind: 'group', contentVerified: false, lineVersion: '1' };
    // 只給名稱時不帶預期內容（不用內容確認）。
    const opened = tableFinder((title, expectation) => (title === 'Fake Group' && expectation === undefined ? { ok: true, ...result } : { ok: false, code: 'unexpected' }));
    expect(await createFindChatWindowTool({ finder: opened, expectations: fakeExpectations }).call({ title: 'Fake Group' }, signal)).toEqual(result);

    const candidates = [{ index: 0, chatName: 'Fake Group' }, { index: 1, chatName: null }];
    const ambiguous = tableFinder({ ok: false, code: 'chat_window_ambiguous', candidates });
    expect(await createFindChatWindowTool({ finder: ambiguous, expectations: fakeExpectations }).call({ title: 'Fake Group' }, signal))
      .toEqual({ error: { code: 'chat_window_ambiguous', candidates } });
  });

  it('passes the expected content for a given chat, and refuses a chat that does not have the name', async () => {
    const finder = tableFinder((title, expectation) => (expectation === 'fake-expectation' ? { ok: true, title } : { ok: false, code: 'unexpected' }));
    const tool = createFindChatWindowTool({ finder, expectations: fakeExpectations });
    expect(await tool.call({ title: 'Fake Group', chatType: 'group', chatId: FAKE_GROUP_CHAT }, signal)).toEqual({ title: 'Fake Group' });
    expect(await tool.call({ title: 'Fake Group', chatType: 'direct', chatId: FAKE_DIRECT_CHAT }, signal))
      .toEqual({ error: { code: 'find_window_target_mismatch' } });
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
    expect(queries.listTargetsByExactName('Fake Group')).toEqual([{ chatType: 'group', chatId: FAKE_GROUP_CHAT }]);
    expect(queries.listTargetsByExactName('Fake Buddy')).toEqual([{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }]);
    expect(queries.listTargetsByExactName('Fake Friend')).toEqual([{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT }]);
    // 不是部分比對、不分大小寫以外的寫法都不算；沒有 1:1 聊天室的聯絡人不算。
    for (const name of ['fake group', 'Fake', 'Fake Group ', 'Fake Sender']) expect(queries.listTargetsByExactName(name)).toEqual([]);
  });

  it('returns every same-name chat', () => {
    const { queries, db: opened } = setup();
    opened.prepare('UPDATE conversations SET title = ? WHERE chat_id = ?').run('Fake Group', FAKE_HIDDEN_CHAT);
    opened.prepare('INSERT INTO conversations(chat_type, chat_id, title, updated_at) VALUES (?, ?, ?, ?)')
      .run('direct', 'ufake0000000000000000000000000000b', 'Fake Group', at(60));
    expect(queries.listTargetsByExactName('Fake Group')).toEqual([
      { chatType: 'direct', chatId: 'ufake0000000000000000000000000000b' },
      { chatType: 'group', chatId: FAKE_GROUP_CHAT },
      { chatType: 'group', chatId: FAKE_HIDDEN_CHAT },
    ]);
  });
});
