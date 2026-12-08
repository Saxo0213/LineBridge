// 「紀錄」頁（F6〈形式〉，2026-12-09 從儀表板移出）：最近 50 筆送出紀錄（send_log）。
// 上方固定篩選欄（2026-12-09 使用者要求）：日期範圍、內容、聊天室；有條件時顯示符合的最近 200 筆。篩選只改變顯示，不改資料，所以沒有確認步驟。
// 收到 sendLogAppended 或條件改變時重新讀取（文字條件停止輸入 300 毫秒後才查）。
import { useEffect, useMemo, useState } from 'react';
import type { DashboardSendLogEntry, DashboardSendLogFilter } from '../../shared/ipc-contract.js';
import { useText } from '../../shared/i18n/useText.js';
import { dashboardClient } from '../api.js';
import { useDashboardEvents } from '../hooks/useDashboardEvents.js';
import { SendLog } from './SendLog.js';

interface FilterForm {
  fromDate: string;
  toDate: string;
  text: string;
  chat: string;
}

const EMPTY_FORM: FilterForm = { fromDate: '', toDate: '', text: '', chat: '' };
const TEXT_DEBOUNCE_MS = 300;

/** 純函式：<input type="date"> 的值（本地日期 YYYY-MM-DD）→ 那一天 0 點的 ISO；dayOffset=1 表示隔天 0 點（結束日期含當天）。 */
export function localDayStart(value: string, dayOffset = 0): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + dayOffset).toISOString();
}

/** 純函式：篩選欄 → IPC 的篩選條件（空的欄位不帶）。 */
export function sendLogFilterOf(form: FilterForm): DashboardSendLogFilter {
  const filter: DashboardSendLogFilter = {};
  const from = localDayStart(form.fromDate);
  const to = localDayStart(form.toDate, 1);
  if (from) filter.from = from;
  if (to) filter.to = to;
  if (form.text.trim()) filter.text = form.text.trim();
  if (form.chat.trim()) filter.chat = form.chat.trim();
  return filter;
}

/** 純函式：聊天室欄的選項：非空白的名稱，去掉重複，依名稱排序。 */
export function chatNameOptions(titles: readonly string[]): string[] {
  return [...new Set(titles.map((title) => title.trim()).filter((title) => title.length > 0))].sort((a, b) => a.localeCompare(b));
}

export function Records() {
  const text = useText();
  const client = useMemo(dashboardClient, []);
  const events = useDashboardEvents();
  const [sendLog, setSendLog] = useState<DashboardSendLogEntry[]>([]);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<FilterForm>(EMPTY_FORM);
  const [filter, setFilter] = useState<DashboardSendLogFilter>({});
  // 聊天室欄可以輸入，也可以從清單選（2026-12-09 使用者要求）：清單是有名稱的聊天室，依名稱排序、不重複。
  const [chatNames, setChatNames] = useState<string[]>([]);

  useEffect(() => {
    client.listChats().then((chats) => setChatNames(chatNameOptions(chats.map((chat) => chat.title))), () => setChatNames([]));
  }, [client]);

  useEffect(() => {
    const timer = setTimeout(() => setFilter(sendLogFilterOf(form)), TEXT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [form]);

  useEffect(() => {
    let active = true;
    client.listSendLog(filter).then((value) => { if (active) { setFailed(false); setSendLog(value); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [client, events.sendLogVersion, filter]);

  const filtered = Object.keys(filter).length > 0;
  const update = (key: keyof FilterForm) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));

  return <section className="dashboard-page records-page" aria-label={text('nav.records')}>
    <div className="permissions-sticky">
      {failed && <div className="error-banner" role="alert">
        {text('dashboard.loadFailed')}
        <button type="button" onClick={() => setFailed(false)}>{text('dashboard.close')}</button>
      </div>}
      <section className="panel records-filter" aria-label={text('records.filter')}>
        <label>{text('records.filterFrom')}<input type="date" value={form.fromDate} onChange={update('fromDate')} /></label>
        <label>{text('records.filterTo')}<input type="date" value={form.toDate} onChange={update('toDate')} /></label>
        <label>{text('records.filterChat')}<input type="search" list="records-chat-options" value={form.chat} maxLength={200}
          onChange={update('chat')} /></label>
        <datalist id="records-chat-options">{chatNames.map((name) => <option key={name} value={name} />)}</datalist>
        <label className="records-filter-text">{text('records.filterContent')}<input type="search" value={form.text} maxLength={200}
          onChange={update('text')} /></label>
        <button type="button" disabled={form === EMPTY_FORM} onClick={() => setForm(EMPTY_FORM)}>{text('records.filterClear')}</button>
        {filtered && <p className="records-filter-note">{text('records.filterNote')}</p>}
      </section>
    </div>
    <SendLog entries={sendLog} />
  </section>;
}
