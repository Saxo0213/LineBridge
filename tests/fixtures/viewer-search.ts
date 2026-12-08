// T7.1 檢視器搜尋的輸入與預期結果。資料庫內容來自 mcp-read.ts 的 seedReadFixture／seedUnicodeChat（全部是假資料）。
import type { ViewerSearchInput, ViewerSearchResult } from '../../src/shared/ipc-contract.ts';
import { FAKE_ACCOUNT_MID, FAKE_DIRECT_CHAT, FAKE_GROUP_CHAT, FAKE_OTHER_SENDER, FAKE_SENDER, FAKE_UNICODE_CHAT, isoAt } from './mcp-read.ts';

const group = { chatType: 'group', chatId: FAKE_GROUP_CHAT } as const;
const groupRow = { ...group, conversationTitle: 'Fake Group' } as const;

const G1: ViewerSearchResult = { ...groupRow, messageId: 'm-g1', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound',
  text: 'fake hello group', occurredAt: isoAt(1) };
const G2: ViewerSearchResult = { ...groupRow, messageId: 'm-g2', senderId: FAKE_ACCOUNT_MID, senderName: null, direction: 'outbound',
  text: 'fake own reply', occurredAt: isoAt(2) };
const G3: ViewerSearchResult = { ...groupRow, messageId: 'm-g3', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound',
  text: 'fake recalled original', occurredAt: isoAt(3) };
const G4: ViewerSearchResult = { ...groupRow, messageId: 'm-g4', senderId: FAKE_OTHER_SENDER, senderName: 'Fake Other Member', direction: 'inbound',
  text: null, occurredAt: isoAt(4) };
const G5: ViewerSearchResult = { ...groupRow, messageId: 'm-g5', senderId: FAKE_OTHER_SENDER, senderName: 'Fake Other Member', direction: 'outbound',
  text: 'fake native own', occurredAt: isoAt(4.5) };
/** 聊天事件沒有 text_content，搜尋與結果用 content.text（LINEJS AGENT_TEXT_SQL）。 */
const G6: ViewerSearchResult = { ...groupRow, messageId: 'm-g6', senderId: FAKE_SENDER, senderName: 'Fake Sender', direction: 'inbound',
  text: 'Fake Sender joined', occurredAt: isoAt(4.8) };

export interface FakeSearchCase {
  name: string;
  input: ViewerSearchInput;
  expected: ViewerSearchResult[];
}

/** 每一筆：輸入 → 預期結果（新到舊）。 */
export const FAKE_SEARCH_CASES: FakeSearchCase[] = [
  { name: 'message text, case-insensitive', input: { ...group, text: 'FAKE HELLO', limit: 50 }, expected: [G1] },
  { name: 'event line from content.text', input: { ...group, text: 'joined', limit: 50 }, expected: [G6] },
  { name: 'sender name', input: { ...group, text: 'other member', limit: 50 }, expected: [G5, G4] },
  { name: 'conversation title matches every row; limit keeps the newest', input: { ...group, text: 'fake group', limit: 3 }, expected: [G6, G5, G4] },
  { name: 'empty text lists the newest rows', input: { ...group, text: '', limit: 6 }, expected: [G6, G5, G4, G3, G2, G1] },
  { name: 'only the given chat', input: { ...group, text: 'fake direct', limit: 50 }, expected: [] },
  { name: 'peer contact nickname in a direct chat', input: { chatType: 'direct', chatId: FAKE_DIRECT_CHAT, text: 'buddy', limit: 1 },
    expected: [{ chatType: 'direct', chatId: FAKE_DIRECT_CHAT, conversationTitle: 'Fake Buddy', messageId: 'm-d2', senderId: FAKE_DIRECT_CHAT,
      senderName: 'Fake Buddy', direction: 'inbound', text: 'fake source deleted', occurredAt: isoAt(6) }] },
  { name: 'Unicode case folding', input: { chatType: 'group', chatId: FAKE_UNICODE_CHAT, text: 'meeting at the école', limit: 50 },
    expected: [{ chatType: 'group', chatId: FAKE_UNICODE_CHAT, conversationTitle: 'ÉCOLE Fake Club', messageId: 'm-u1', senderId: FAKE_SENDER,
      senderName: 'Fake Sender', direction: 'inbound', text: 'Fake meeting at the ÉCOLE', occurredAt: isoAt(8) }] },
];

/** IPC 應拒絕的搜尋輸入（viewer_invalid_input）。 */
export const FAKE_INVALID_SEARCH_INPUTS: unknown[] = [
  null,
  { ...group, text: 'x' },
  { ...group, text: 'x', limit: 0 },
  { ...group, text: 'x', limit: 501 },
  { ...group, text: 'x'.repeat(1001), limit: 10 },
  { ...group, text: 'x', limit: 10, cursor: null },
  { chatType: 'nope', chatId: FAKE_GROUP_CHAT, text: 'x', limit: 10 },
];

/** 透過 IPC 的一次成功搜尋與預期結果。 */
export const FAKE_SEARCH_IPC_CASE: FakeSearchCase = { name: 'ipc', input: { ...group, text: 'hello', limit: 10 }, expected: [G1] };
/** viewer:search IPC 對 FAKE_SEARCH_IPC_CASE 的結果。 */
export const FAKE_SEARCH_IPC_RESULT = { ok: true, value: [G1] } as const;
