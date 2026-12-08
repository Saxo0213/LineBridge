// T4.2 聊天室列表（F6〈畫面區塊〉）：依未讀數排序（main 排好），每列顯示標題、未讀數、最後一則訊息時間與權限下拉選單。
import type { DashboardChat, DashboardPermissionLevel } from '../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../shared/i18n/useText.js';
import type { DashboardClient } from '../api.js';
import { chatKey } from './dashboard-model.js';
import { PermissionSelect } from './PermissionSelect.js';
import { conversationFallbackTitle, formatLatestMessageTime } from './viewer/message-format.js';

export interface ChatListProps {
  chats: readonly DashboardChat[];
  /** 目前的預設權限等級。 */
  defaultLevel: DashboardPermissionLevel;
  client: DashboardClient;
  onChanged(updated: DashboardChat): void;
  onFailed(code: string): void;
}

export function ChatList({ chats, defaultLevel, client, onChanged, onFailed }: ChatListProps) {
  const text = useText();
  const now = new Date();
  const locale = rendererLocale();
  return <section className="panel dashboard-chats" aria-label={text('dashboard.chats')}>
    <h2>{text('dashboard.chats')}</h2>
    {chats.length === 0 ? <p className="dashboard-empty">{text('dashboard.noChats')}</p> : <table className="dashboard-table">
      <thead><tr>
        <th scope="col">{text('dashboard.colChat')}</th>
        <th scope="col" className="dashboard-number">{text('dashboard.colUnread')}</th>
        <th scope="col">{text('dashboard.colLatest')}</th>
        <th scope="col">{text('dashboard.colPermission')}</th>
      </tr></thead>
      <tbody>{chats.map((chat) => {
        const title = chat.title || conversationFallbackTitle(text, chat.chatType);
        const latest = formatLatestMessageTime(chat.latestMessageAt, now, locale, text);
        return <tr key={chatKey(chat)}>
          <td className="dashboard-chat-title">{title}</td>
          <td className="dashboard-number">{chat.unreadCount > 0 ? <span className="dashboard-unread">{chat.unreadCount}</span> : 0}</td>
          <td>{latest ? <time dateTime={chat.latestMessageAt ?? undefined}>{latest}</time> : '—'}</td>
          <td><PermissionSelect chat={chat} title={title} defaultLevel={defaultLevel} client={client} onChanged={onChanged}
            onFailed={onFailed} /></td>
        </tr>;
      })}</tbody>
    </table>}
  </section>;
}
