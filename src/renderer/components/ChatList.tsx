// T4.2 聊天室列表（F6〈畫面區塊〉）：依未讀數排序（main 排好），每列顯示標題、未讀數、最後一則訊息時間與權限下拉選單。
// 標題列右邊有種類篩選（全部／個人／群組）；「全部」時第一欄是種類。
import { useState } from 'react';
import type { DashboardChat } from '../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import type { AgentClient, DashboardClient } from '../api.js';
import { CallAnswerSwitch } from './CallAnswerSwitch.js';
import { CHAT_KIND_FILTERS, chatKey, filterChatsByKind, type ChatKindFilter } from './dashboard-model.js';
import { PermissionSelect } from './PermissionSelect.js';
import { chatTypeLabel, conversationFallbackTitle, formatLatestMessageTime } from './viewer/message-format.js';

export interface ChatListProps {
  chats: readonly DashboardChat[];
  /** 有名稱篩選條件時為 true：列表空的時候顯示「沒有名稱符合」。 */
  filtered?: boolean;
  client: DashboardClient;
  onChanged(updated: DashboardChat): void;
  onFailed(code: string): void;
  /** F9「可接聽」欄：個別設定（chatKey → 可不可接聽）與預設值。沒有傳時不顯示這一欄。 */
  callAnswer?: { settings: ReadonlyMap<string, boolean>; defaultOn: boolean; client: AgentClient; onChanged(): void; onFailed(code: string): void } | undefined;
}

const KIND_TEXT = { all: 'dashboard.kindAll', direct: 'viewer.direct', group: 'viewer.group' } as const;

export function ChatList({ chats, filtered = false, client, onChanged, onFailed, callAnswer }: ChatListProps) {
  const text = useText();
  const now = new Date();
  const locale = rendererLocale();
  const [kind, setKind] = useState<ChatKindFilter>('all');
  const shown = filterChatsByKind(chats, kind);
  return <section className="panel dashboard-chats" aria-label={text('dashboard.chats')}>
    <div className="dashboard-chats-heading">
      <h2>{text('dashboard.chats')}</h2>
      <div className="segmented chat-kind-filter" role="group" aria-label={text('dashboard.kindFilter')}>
        {CHAT_KIND_FILTERS.map((k) => <button key={k} type="button" className={k === kind ? 'active' : undefined} aria-pressed={k === kind}
          onClick={() => setKind(k)}>{text(KIND_TEXT[k])}</button>)}
      </div>
    </div>
    {shown.length === 0 ? <p className="dashboard-empty">{text(filtered || kind !== 'all' ? 'dashboard.chatFilterEmpty' : 'dashboard.noChats')}</p> : <table className="dashboard-table">
      <thead><tr>
        {kind === 'all' && <th scope="col">{text('dashboard.colType')}</th>}
        <th scope="col">{text('dashboard.colChat')}</th>
        <th scope="col" className="dashboard-number">{text('dashboard.colUnread')}</th>
        <th scope="col">{text('dashboard.colLatest')}</th>
        <th scope="col">{text('dashboard.colPermission')}</th>
        {callAnswer && <th scope="col">{text('call.colAnswer')}</th>}
      </tr></thead>
      <tbody>{shown.map((chat) => {
        const title = chat.title || conversationFallbackTitle(text, chat.chatType);
        const latest = formatLatestMessageTime(chat.latestMessageAt, now, locale, text);
        return <tr key={chatKey(chat)}>
          {kind === 'all' && <td className="dashboard-chat-type">{chatTypeLabel(text, chat.chatType)}</td>}
          <td className="dashboard-chat-title">{title}</td>
          <td className="dashboard-number">{chat.unreadCount > 0 ? <span className="dashboard-unread">{chat.unreadCount}</span> : 0}</td>
          <td className="dashboard-chat-time">{latest ? <time dateTime={chat.latestMessageAt ?? undefined}>{latest}</time> : '—'}</td>
          <td><PermissionSelect chat={chat} title={title} client={client} onChanged={onChanged} onFailed={onFailed} /></td>
          {callAnswer && <td><CallAnswerSwitch chatType={chat.chatType} chatId={chat.chatId} title={title} setting={callAnswer.settings.get(chatKey(chat)) ?? null} defaultOn={callAnswer.defaultOn}
            client={callAnswer.client} onChanged={callAnswer.onChanged} onFailed={callAnswer.onFailed} /></td>}
        </tr>;
      })}</tbody>
    </table>}
  </section>;
}
