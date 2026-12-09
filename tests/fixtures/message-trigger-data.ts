// F9 MessageTrigger 與 PermissionQuestions 的假資料。
import type { IncomingMessage } from '../../src/main/agent/index.ts';

export type FakeRow = IncomingMessage & { rowid: number; own: boolean };

/** 假的 messages：rowid 1～2 是啟動前的訊息，3～5 是監控後寫入（4 是自己送的）。 */
export const FAKE_ROWS_BEFORE: FakeRow[] = [
  { rowid: 1, messageId: 'old1', chatType: 'direct', chatId: 'uA', title: 'Fake A', own: false },
  { rowid: 2, messageId: 'old2', chatType: 'direct', chatId: 'uA', title: 'Fake A', own: false },
];
export const FAKE_ROWS_AFTER: FakeRow[] = [
  { rowid: 3, messageId: 'new1', chatType: 'direct', chatId: 'uA', title: 'Fake A', own: false },
  { rowid: 4, messageId: 'mine', chatType: 'direct', chatId: 'uA', title: 'Fake A', own: true },
  { rowid: 5, messageId: 'new2', chatType: 'group', chatId: 'cB', title: 'Fake B', own: false },
];

export const EXPECTED_EVENTS_AFTER_MONITORING = {
  beforeMonitoring: 0,
  enqueued: [
    { event: 'message_received', chatId: 'uA', title: 'Fake A', chatType: 'direct', messageIds: ['new1'] },
    { event: 'message_received', chatId: 'cB', title: 'Fake B', chatType: 'group', messageIds: ['new2'] },
  ],
  watermark: 5,
};

export const EXPECTED_NOT_WANTED = { count: 0, enqueued: [], watermark: 5 };

export const FAKE_QUESTION = { title: 'fake tool', kind: 'execute' } as const;
