// 來源：D:\LINEJS\apps\desktop\src\renderer\pages\Conversations.tsx（Conversations 元件，第 287–1401 行）
//   與 D:\LINEJS\apps\desktop\src\renderer\useTimelineStickToBottom.ts（pinPaneToBottom、useTimelineStickToBottom）。
// 2026-12-08 使用者決定：UI 先做，照 LINEJS 左右訊息顯示整個移植。F8 只讀，所以照搬「顯示」的部分，刪除：
// - 送出相關：composer、回覆、提及、收回、reaction 選擇、送出回饋、附件上傳與下載。
// - Agent、好友清單、排序選單、個人資料、記事本／相簿／儲存檔案、已讀名單（LineBridge 沒有這些功能或資料）。
// - 頭像與 sticon、貼圖的圖片（lb-attachment:// 只提供圖片附件，F8〈安全〉；先顯示預留框與文字）。
// T7.3 加入（F8〈訊息呈現〉〈附件狀態〉）：
// - 圖片附件的縮圖（LineMediaImage，照搬 LINEJS）；點擊放大（ImageLightbox，LineBridge 新增）。
// - message-actions 的「開啟」（照搬 LINEJS），加上「在資料夾中顯示」；失敗時的提示照搬 LINEJS notify 的文字，改成時間軸上方的狀態列。
// - 檔案卡片的「下載」：從官方 LINE 本機快取重新取得（F1〈附件〉複製時機 3），結果代碼轉成說明。
// - 上方的聊天室內搜尋（ChatSearch）；點結果時往前載入，直到找到那則訊息，捲動過去並短暫標示。
// - 300 則的顯示視窗與附件狀態輪詢。LINEJS 由 main 推送 refreshRevision 觸發重讀；LineBridge 還沒有事件推送（T6），
//   改成選中的聊天室定期分頁重讀全部已載入的訊息，收回、編輯、reaction、附件狀態的變更都會反映。
//   新訊息多到接不上已載入的範圍時，改用讀到的最新一段取代時間軸（不留缺口）。
// 版面、class 名稱、泡泡分組（run）、日期分隔、收回／刪除／編輯標示、系統事件與內容卡片的判斷照搬。
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VIEWER_PAGE_LIMIT_MAX, type ViewerConversation, type ViewerMessage, type ViewerSearchResult } from '../../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../../shared/i18n/useText.js';
import { viewerClient } from '../../api.js';
import { AvatarPlaceholder, AvatarWithTypeBadge } from './Avatar.js';
import { attachmentActions, retryResultTextKey, type RetryTextKey } from './attachment-view.js';
import { ChatSearch } from './ChatSearch.js';
import { FileAttachmentCard } from './FileAttachmentCard.js';
import { ImageLightbox } from './ImageLightbox.js';
import { LineMediaImage } from './LineMediaImage.js';
import { byCursorOrder, isNewerThanLoaded, mergeJumpPages } from './search-jump.js';
import { MessageReactions } from './MessageReactions.js';
import { renderMessageText } from './MessageText.js';
import {
  chatTypeLabel, chronological, conversationFallbackTitle, conversationKey, formatCallLabel, formatLatestMessageTime, formatMessageTime,
  formatVisibleMessageDate, messageLayout, recalledMarkerLabel, stickerLabel, systemEventLabel, unreadBadgeText, withoutPrivateUse,
} from './message-format.js';

/** 一次載入幾則（LINEJS fetchPage 的 75）。 */
const PAGE_SIZE = 75;
const AUTO_LOAD_EDGE_PX = 200;
const LATEST_BUTTON_DISTANCE_PX = 300;
const NEAR_BOTTOM_PX = 40;
/** 聊天室列表與選中聊天室時間軸重新整理的間隔。 */
const CONVERSATION_REFRESH_MS = 5_000;
/** 搜尋結果跳轉時最多往前載入幾頁（PAGE_SIZE × 40 = 3000 則）。 */
const JUMP_MAX_PAGES = 40;
/** 跳到的訊息標示多久。 */
const JUMP_HIGHLIGHT_MS = 2_000;

/**
 * 用重讀到的訊息更新已載入的訊息；內容沒變的保留原物件，什麼都沒變時回傳原陣列（不重畫）。
 * 新的訊息只併入不比已載入最舊那一則更舊的：更舊的歷史只由「載入較舊」加入，cursor 才會和畫面範圍一致。
 */
function mergeRefreshed(current: ViewerMessage[], fresh: ViewerMessage[]): ViewerMessage[] {
  const oldest = current[0];
  const known = new Set(current.map((item) => item.messageId));
  // 範圍判斷和 DB 分頁的 cursor 一樣用 (occurredAt, messageId) 排序：同時間、ID 較大的也在已載入範圍內。
  const newerThanOldest = (item: ViewerMessage): boolean => !!oldest && (item.occurredAt > oldest.occurredAt
    || (item.occurredAt === oldest.occurredAt && item.messageId > oldest.messageId));
  const inRange = oldest ? fresh.filter((item) => known.has(item.messageId) || newerThanOldest(item)) : fresh;
  const byId = new Map(inRange.map((item) => [item.messageId, item]));
  let changed = false;
  const kept = current.map((item) => {
    const next = byId.get(item.messageId);
    if (!next) return item;
    byId.delete(item.messageId);
    if (JSON.stringify(next) === JSON.stringify(item)) return item;
    changed = true;
    return next;
  });
  if (byId.size === 0) return changed ? kept : current;
  // 依 (occurredAt, messageId) 排，同時間跨頁的訊息才和 cursor 順序一致（審查 T7.3 第 4 輪 P2）。
  return byCursorOrder([...kept, ...byId.values()]);
}

/** Scrolls to the bottom and records the resulting offset so the scroll handler can tell our own pin from a reader's scroll. */
function pinPaneToBottom(pane: HTMLElement, pinTop?: React.MutableRefObject<number | null>): void {
  pane.scrollTop = pane.scrollHeight;
  if (pinTop) pinTop.current = pane.scrollTop;
}

function ConversationTime({ timestamp }: { timestamp: string | null }) {
  const text = useText();
  const formatted = formatLatestMessageTime(timestamp, new Date(), rendererLocale(), text);
  return formatted ? <time className="conversation-time" dateTime={timestamp ?? undefined}>{formatted}</time> : null;
}

/** Chat-list preview; never shows private-use code points. */
function ListPreview({ preview }: { preview: string }) {
  const text = useText();
  const clean = withoutPrivateUse(preview);
  return <span className="list-preview" data-preview={clean} aria-label={text('viewer.latestMessageArg0', { arg0: clean })} />;
}

function PinIcon() {
  return <svg className="location-pin-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" /></svg>;
}

export function Conversations() {
  const text = useText();
  const locale = rendererLocale();
  const api = useMemo(() => viewerClient(), []);
  const [conversations, setConversations] = useState<ViewerConversation[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [messages, setMessages] = useState<ViewerMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [farFromBottom, setFarFromBottom] = useState(false);
  const [visibleMessageDate, setVisibleMessageDate] = useState<string | null>(null);
  const [editHistoryOpen, setEditHistoryOpen] = useState<Record<string, boolean>>({});
  /** 開啟、下載、搜尋跳轉的提示（LINEJS notify）；換聊天室時清除。 */
  const [notice, setNotice] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const [lightbox, setLightbox] = useState<{ attachmentId: string; alt: string } | null>(null);
  const lightboxReturn = useRef<HTMLElement | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const jumpTarget = useRef<string | null>(null);
  const jumping = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const timelineContent = useRef<HTMLDivElement>(null);
  const requestGeneration = useRef(0);
  const olderRequest = useRef<number | null>(null);
  // 搜尋跳轉改寫時間軸（訊息範圍與 cursor）時加 1；開始前讀到舊版本的定期重讀與「載入較舊」不再寫入（審查 T7.3 第 2 輪 P2）。
  const timelineVersion = useRef(0);
  const anchor = useRef<{ elementId: string; offset: number } | { height: number } | null>(null);
  const jumpToBottom = useRef(false);
  const nearBottom = useRef(true);
  const pinTop = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const messagesRef = useRef<ViewerMessage[]>([]);
  messagesRef.current = messages;
  /** 這個聊天室的第一頁已讀成功；失敗時由定期重讀補讀。 */
  const initialLoaded = useRef(false);
  const initialPending = useRef(false);
  const conversationsRef = useRef<ViewerConversation[]>([]);
  conversationsRef.current = conversations;
  cursorRef.current = cursor;

  const conversation = conversations.find((item) => conversationKey(item) === selected) ?? null;
  const routeKey = selected ?? '';

  // 左欄：聊天室列表，定期重新整理（未讀數、最新訊息）。
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      api.listConversations().then((list) => { if (alive) { setConversations(list); setListLoaded(true); } })
        .catch(() => { if (alive) setListLoaded(true); });
    };
    load();
    const timer = setInterval(load, CONVERSATION_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [api]);

  // 選擇聊天室：讀最新一頁，捲到最下面。
  useEffect(() => {
    const generation = ++requestGeneration.current;
    olderRequest.current = null; setLoadingOlder(false); setLoadFailed(false);
    anchor.current = null; jumpToBottom.current = false; nearBottom.current = true; pinTop.current = null; setFarFromBottom(false);
    setMessages([]); setCursor(null); setVisibleMessageDate(null);
    setNotice(null); setLightbox(null); setHighlighted(null); setRetrying(new Set()); jumpTarget.current = null; jumping.current = false;
    initialLoaded.current = false; initialPending.current = false;
    const target = conversations.find((item) => conversationKey(item) === selected);
    if (!target) return;
    loadInitial(target, generation);
    // conversations 只在選擇時讀一次；之後的更新由下一個 effect 處理。
  }, [api, selected]);

  // 選中的聊天室定期重讀：
  // - 第一頁還沒讀成功（失敗）時，重讀第一頁。
  // - 之後從最新往回分頁，重讀到已載入最舊的那一則為止：新訊息併入，既有訊息的收回、編輯、reaction、附件狀態改變時更新。
  //   沒有訊息的聊天室也照樣讀，第一則訊息出現時會顯示。讀者在最下面且有新訊息時，跟著捲到最下面。
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    let running = false;
    const refresh = async (): Promise<void> => {
      const target = conversationsRef.current.find((item) => conversationKey(item) === selected);
      if (!target || running || jumping.current) return;
      const generation = requestGeneration.current;
      const version = timelineVersion.current;
      if (!initialLoaded.current) { if (!initialPending.current) loadInitial(target, generation); return; }
      running = true;
      try {
        const loaded = messagesRef.current;
        const oldestId = loaded[0]?.messageId ?? null;
        const fresh: ViewerMessage[] = [];
        let pageCursor: string | null = null;
        let olderCursorWhenEmpty: string | null = null;
        // 讀到已載入最舊的那一則（範圍接上）為止（審查 T7.3 第 3 輪 P2：新訊息多於一頁時不能停在中間）。
        // 頁數上限 = 已載入的訊息需要的頁數 + JUMP_MAX_PAGES 頁的新訊息（第 4 輪 P2：沒有新訊息時一定接得上，不會移除正在看的歷史）。
        let connected = !oldestId;
        const maxPages = Math.ceil(loaded.length / VIEWER_PAGE_LIMIT_MAX) + JUMP_MAX_PAGES;
        for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
          const limit = oldestId ? VIEWER_PAGE_LIMIT_MAX : PAGE_SIZE;
          const page = await api.listMessages({ chatType: target.chatType, chatId: target.chatId, cursor: pageCursor, limit });
          if (!alive || generation !== requestGeneration.current || version !== timelineVersion.current || jumping.current) return;
          if (pageIndex === 0) olderCursorWhenEmpty = page.olderCursor;
          // 頁內由舊到新：讀到已載入最舊的那一則時，只取它之後的部分，不把更舊的歷史帶進來。
          const boundary = oldestId ? page.messages.findIndex((item) => item.messageId === oldestId) : -1;
          fresh.push(...(boundary >= 0 ? page.messages.slice(boundary) : page.messages));
          pageCursor = page.olderCursor;
          // 沒有更舊的頁：讀到的已經涵蓋到最早，mergeRefreshed 只取已載入範圍以內與更新的部分，也是連續的。
          if (boundary >= 0 || !page.olderCursor) connected = true;
          if (!oldestId || connected) break;
        }
        const node = timeline.current;
        const atBottom = nearBottom.current || (node ? node.scrollHeight - node.scrollTop - node.clientHeight <= NEAR_BOTTOM_PX : false);
        if (!connected) {
          // 新訊息太多、接不上已載入的範圍：改用讀到的這一段（最新 → 往回）取代時間軸，cursor 接在最後一頁之後，不留缺口。
          timelineVersion.current += 1;
          anchor.current = null;
          if (atBottom) { nearBottom.current = true; jumpToBottom.current = true; }
          setMessages(mergeJumpPages([], fresh, true));
          setCursor(pageCursor);
          return;
        }
        // 原本沒有訊息：這次讀到的就是第一頁，cursor 從這一頁接下去。
        if (!oldestId && fresh.length > 0) setCursor(olderCursorWhenEmpty);
        setMessages((current) => {
          const next = mergeRefreshed(current, fresh);
          if (next.length > current.length && atBottom) { nearBottom.current = true; jumpToBottom.current = true; }
          return next;
        });
      } catch { /* 下一次重讀再試；畫面保留目前內容。 */ } finally { running = false; }
    };
    const timer = setInterval(() => void refresh(), CONVERSATION_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [api, selected]);

  function loadInitial(target: ViewerConversation, generation: number): void {
    initialPending.current = true;
    const version = timelineVersion.current;
    api.listMessages({ chatType: target.chatType, chatId: target.chatId, cursor: null, limit: PAGE_SIZE }).then((page) => {
      if (generation !== requestGeneration.current || version !== timelineVersion.current) return;
      const initial = chronological(page.messages);
      jumpToBottom.current = initial.length > 0;
      initialLoaded.current = true;
      setLoadFailed(false); setMessages(initial); setCursor(page.olderCursor);
    }).catch(() => { if (generation === requestGeneration.current && version === timelineVersion.current) setLoadFailed(true); })
      .finally(() => { if (generation === requestGeneration.current) initialPending.current = false; });
  }

  useLayoutEffect(() => {
    const pane = timeline.current;
    if (!pane) return;
    const target = jumpTarget.current;
    if (target) {
      jumpTarget.current = null; anchor.current = null; jumpToBottom.current = false;
      revealMessage(target);
      return;
    }
    const pending = anchor.current;
    if (pending) {
      if ('elementId' in pending) {
        const target = document.getElementById(pending.elementId);
        if (target && pane.contains(target)) pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - pending.offset;
      } else pane.scrollTop += pane.scrollHeight - pending.height;
      anchor.current = null;
    } else if (jumpToBottom.current) {
      pinPaneToBottom(pane, pinTop); nearBottom.current = true;
      jumpToBottom.current = false;
    }
  }, [messages]);

  // useTimelineStickToBottom：內容變高（例如換行、字型載入）時，停在最下面的讀者保持在最下面。
  useEffect(() => {
    const target = timelineContent.current;
    const pane = timeline.current;
    if (!target || !pane || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (timeline.current && nearBottom.current && !anchor.current) pinPaneToBottom(timeline.current, pinTop);
    });
    observer.observe(target);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [routeKey]);

  useEffect(() => () => { if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current); scrollFrame.current = null; }, [routeKey]);

  function captureAnchor(): void {
    const pane = timeline.current;
    if (!pane) return;
    const paneTop = pane.getBoundingClientRect().top;
    const first = [...pane.querySelectorAll<HTMLElement>('article[id^="message-"]')].find((element) => element.getBoundingClientRect().bottom > paneTop);
    anchor.current = first ? { elementId: first.id, offset: first.getBoundingClientRect().top - paneTop } : { height: pane.scrollHeight };
  }

  /** 捲到那則訊息並短暫標示；讀者離開最下面，定期重讀不會把畫面拉回最新。 */
  function revealMessage(messageId: string): void {
    const element = document.getElementById(`message-${messageId}`);
    if (!element) return;
    nearBottom.current = false; pinTop.current = null;
    element.scrollIntoView({ block: 'center' });
    element.focus({ preventScroll: true });
    setHighlighted(messageId);
  }

  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(null), JUMP_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlighted]);

  /**
   * 搜尋結果：已載入就直接捲過去。否則依結果的時間決定方向（審查 T7.3 第 1 輪 P2）：
   * - 比已載入最新的一則還新（定期重讀還沒讀到）：從最新一頁往回讀到目標為止，找到時用這段連續範圍取代時間軸，
   *   cursor 接在最後一頁之後（mergeJumpPages；第 2 輪 P2：不和舊的範圍拼接，避免中間留下缺口）。找不到時不改時間軸。
   * - 其他：從 cursor 往前分頁載入，接在已載入的最舊一則之前。
   * 最多 JUMP_MAX_PAGES 頁；每讀完一頁都重新確認目標是不是已經被定期重讀載入。
   * 跳轉期間定期重讀與「載入較舊」不寫入；寫入時 timelineVersion 加 1，開始得比較早的請求結果就不再寫入（第 2 輪 P2）。
   */
  async function jumpToMessage(result: ViewerSearchResult): Promise<void> {
    const target = conversation;
    const messageId = result.messageId;
    if (!target || jumping.current) return;
    setNotice(null);
    const loaded = (): boolean => messagesRef.current.some((item) => item.messageId === messageId);
    if (loaded()) { revealMessage(messageId); return; }
    const generation = requestGeneration.current;
    const newest = messagesRef.current.at(-1);
    const newer = isNewerThanLoaded(result, newest);
    jumping.current = true;
    try {
      let pageCursor = newer ? null : cursorRef.current;
      const collected: ViewerMessage[] = [];
      let found = false;
      let alreadyLoaded = false;
      for (let pageIndex = 0; pageIndex < JUMP_MAX_PAGES && (newer || pageCursor) && !found; pageIndex += 1) {
        const page = await api.listMessages({ chatType: target.chatType, chatId: target.chatId, cursor: pageCursor,
          limit: newer ? VIEWER_PAGE_LIMIT_MAX : PAGE_SIZE });
        if (generation !== requestGeneration.current) return;
        if (loaded()) { alreadyLoaded = true; break; }
        collected.push(...page.messages);
        pageCursor = page.olderCursor;
        found = page.messages.some((item) => item.messageId === messageId);
        if (newer && !pageCursor) break;
      }
      if (alreadyLoaded) { revealMessage(messageId); return; }
      // newer 而沒找到：讀到的範圍和已載入的不一定相連，不寫入。
      if (collected.length > 0 && (found || !newer)) {
        if (found) jumpTarget.current = messageId;
        anchor.current = null; jumpToBottom.current = false;
        timelineVersion.current += 1;
        // 第一頁還在讀（或讀失敗）時跳轉：這次寫入就是初次載入，之後由定期重讀接手。
        initialLoaded.current = true; setLoadFailed(false);
        setMessages((current) => mergeJumpPages(current, collected, newer));
        setCursor(pageCursor);
      }
      if (!found) setNotice(text('viewer.searchMessageNotLoaded'));
    } catch {
      if (generation === requestGeneration.current) setNotice(text('viewer.loadFailed'));
    } finally {
      if (generation === requestGeneration.current) jumping.current = false;
    }
  }

  async function openAttachment(attachmentId: string): Promise<void> {
    const generation = requestGeneration.current;
    try { await api.openAttachment(attachmentId); }
    catch { if (generation === requestGeneration.current) setNotice(text('viewer.unableToOpenAttachmentCheckThatTheFileExists')); }
  }

  async function revealAttachment(attachmentId: string): Promise<void> {
    const generation = requestGeneration.current;
    try { await api.revealAttachment(attachmentId); }
    catch { if (generation === requestGeneration.current) setNotice(text('viewer.unableToOpenAttachmentCheckThatTheFileExists')); }
  }

  /** 「下載」：從官方 LINE 本機快取重新取得；成功時下一次重讀（CONVERSATION_REFRESH_MS）就會顯示為 ready。 */
  async function retryAttachment(attachmentId: string): Promise<void> {
    const generation = requestGeneration.current;
    setRetrying((current) => new Set(current).add(attachmentId));
    let key: RetryTextKey | null;
    try { key = retryResultTextKey(await api.retryAttachment(attachmentId)); }
    catch { key = 'viewer.unableToDownloadAttachmentTryAgainLater'; }
    if (generation !== requestGeneration.current) return;
    setRetrying((current) => { const next = new Set(current); next.delete(attachmentId); return next; });
    setNotice(key ? text(key) : null);
  }

  function openLightbox(attachmentId: string, alt: string): void {
    lightboxReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLightbox({ attachmentId, alt });
  }

  function closeLightbox(): void {
    setLightbox(null);
    const back = lightboxReturn.current;
    lightboxReturn.current = null;
    if (back && document.contains(back)) back.focus();
  }

  async function older(): Promise<void> {
    const generation = requestGeneration.current;
    if (!conversation || !cursor || !timeline.current || olderRequest.current === generation || jumping.current) return;
    olderRequest.current = generation;
    const version = timelineVersion.current;
    setLoadingOlder(true);
    try {
      const page = await api.listMessages({ chatType: conversation.chatType, chatId: conversation.chatId, cursor, limit: PAGE_SIZE });
      if (generation !== requestGeneration.current || version !== timelineVersion.current) return;
      captureAnchor();
      setMessages((current) => chronological([...page.messages.filter((item) => !current.some((existing) => existing.messageId === item.messageId)), ...current]));
      setCursor(page.olderCursor);
    } catch { if (generation === requestGeneration.current && version === timelineVersion.current) { anchor.current = null; setLoadFailed(true); } }
    finally {
      if (olderRequest.current === generation) olderRequest.current = null;
      if (generation === requestGeneration.current) setLoadingOlder(false);
    }
  }

  function updateVisibleDate(pane: HTMLElement): void {
    const paneTop = pane.getBoundingClientRect().top;
    const first = [...pane.querySelectorAll<HTMLElement>('.message-row[data-message-date]')].find((element) => element.getBoundingClientRect().bottom > paneTop);
    setVisibleMessageDate(first?.dataset.messageDate ?? null);
  }

  function handleTimelineScroll(): void {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const pane = timeline.current;
      if (!pane) return;
      if (pane.scrollTop < AUTO_LOAD_EDGE_PX && cursor && !anchor.current) void older();
      setFarFromBottom(pane.scrollHeight - pane.scrollTop - pane.clientHeight > LATEST_BUTTON_DISTANCE_PX);
      updateVisibleDate(pane);
    });
  }

  function jumpToLatest(): void {
    setFarFromBottom(false);
    nearBottom.current = true;
    if (timeline.current) pinPaneToBottom(timeline.current, pinTop);
  }

  const filtered = conversations.filter((item) => (item.title || conversationFallbackTitle(text, item.chatType)).toLowerCase().includes(filter.toLowerCase()));

  return <div className="conversation-layout">
    <section className={`conversation-list ${listOpen ? 'open' : ''}`} id="conversation-list" tabIndex={-1} aria-label={text('viewer.chatList')}>
      <div className="conversation-search-top"><label className="search-field"><span className="sr-only">{text('viewer.searchChats')}</span><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={text('viewer.searchChats')} /></label></div>
      <div className="list-scroll"><div>{filtered.map((item) => {
        const category = chatTypeLabel(text, item.chatType);
        const title = item.title || conversationFallbackTitle(text, item.chatType);
        const key = conversationKey(item);
        return <button key={key} className={key === selected ? 'conversation-row selected' : 'conversation-row'} onClick={() => { setSelected(key); setListOpen(false); }} aria-label={`${title} ${category}`}>
          <AvatarWithTypeBadge chatType={item.chatType}><AvatarPlaceholder kind={item.chatType === 'direct' ? 'person' : 'group'} className="conversation-avatar" /></AvatarWithTypeBadge>
          <span className="conversation-copy">
            <span className="conversation-title-line"><strong>{title}</strong><ConversationTime timestamp={item.latestMessageAt} /></span>
            <span className="list-row-sub"><ListPreview preview={item.latestMessagePreview?.trim() || text('viewer.noMessagesYet')} />{item.unreadCount > 0 && <b className="unread" aria-label={text('viewer.arg0Unread', { arg0: item.unreadCount })}>{unreadBadgeText(item.unreadCount)}</b>}</span>
          </span>
        </button>;
      })}{listLoaded && !filtered.length && <p className="empty">{text('viewer.noMessagesYetAfterLineLoginNewMessagesAre')}</p>}</div></div>
    </section>
    <section className="chat-panel" id="active-chat-panel"><button className="mobile-list-toggle" onClick={() => setListOpen(!listOpen)}>{text('viewer.chatList')}</button>
      {conversation ? <>
        <header className="chat-header line-chat-header"><div className="chat-title-wrap">
          <AvatarWithTypeBadge chatType={conversation.chatType}><AvatarPlaceholder kind={conversation.chatType === 'direct' ? 'person' : 'group'} className="chat-conversation-avatar" /></AvatarWithTypeBadge>
          <h2>{conversation.title || conversationFallbackTitle(text, conversation.chatType)}</h2></div></header>
        <ChatSearch api={api} chatType={conversation.chatType} chatId={conversation.chatId} locale={locale} onPick={(result) => void jumpToMessage(result)} />
        {notice && <p className="viewer-notice" role="status">{notice}<button type="button" className="viewer-notice-close" aria-label={text('viewer.close')} onClick={() => setNotice(null)}>×</button></p>}
        <div className="timeline-frame">
        <div className="timeline" id="timeline" tabIndex={-1} ref={timeline} onScroll={(event) => {
          const own = pinTop.current !== null && Math.abs(event.currentTarget.scrollTop - pinTop.current) < 1;
          if (!own) { pinTop.current = null; nearBottom.current = event.currentTarget.scrollHeight - event.currentTarget.scrollTop - event.currentTarget.clientHeight <= NEAR_BOTTOM_PX; }
          handleTimelineScroll();
        }}>
          <div className="timeline-content" ref={timelineContent}>
          {loadingOlder && <p className="older-loading muted" role="status">{text('viewer.loading251')}</p>}
          {loadFailed && <p className="empty" role="status">{text('viewer.loadFailed')}</p>}
          {!messages.length && !loadFailed && <p className="empty">{text('viewer.noMessagesForThisChatInTheDatabase')}</p>}
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const quoted = message.replyTo;
            const layout = messageLayout(message, previous, conversation.chatType);
            const { recalledOriginal, senderNotification, systemLike, runStart, showIdentity, showSenderName, bare, bubbleTail } = layout;
            const shown = recalledOriginal && message.content?.type === 'unsent'
              ? { ...message, content: message.recalledContent ?? null, kind: message.recalledKind ?? message.kind } : message;
            const quotedSenderName = quoted && quoted.senderName === quoted.senderId
              ? quoted.direction === 'outbound' ? text('viewer.me') : text('viewer.otherPerson') : quoted?.senderName;
            const isEvent = systemLike;
            const senderLabel = message.senderName === message.senderId ? text('viewer.otherPerson') : message.senderName;
            const senderAvatar = <AvatarPlaceholder kind="person" className="sender-avatar" />;
            const recalledMarker = message.deleted
              ? <span className="message-recalled-label">{recalledOriginal ? recalledMarkerLabel(message, text) : text('viewer.arg0NoData', { arg0: recalledMarkerLabel(message, text) })}</span>
              : null;
            // LINEJS：ready 的附件在 message-actions 有「開啟」（收回後只顯示原文時也一樣，附件列的篩選相同）。
            const openable = (!message.deleted || recalledOriginal) ? message.attachments.filter((attachment) => attachmentActions(attachment).canOpen) : [];
            const editVersions = message.edited?.versions ?? [];
            const editKey = message.messageId;
            const editHistoryShown = editVersions.length > 0 && editHistoryOpen[editKey] === true;
            const editedMarker = message.edited && !message.deleted
              ? editVersions.length > 0
                ? <button type="button" className="message-edited-label message-edited-button" aria-expanded={editHistoryShown}
                  onClick={() => setEditHistoryOpen((open) => ({ ...open, [editKey]: !open[editKey] }))}>{text('viewer.messageEdited')}</button>
                : <span className="message-edited-label">{text('viewer.messageEdited')}</span>
              : null;
            // 〔補強〕已讀數（官方 `_message._readCount`）。位置照 LINEJS Conversations.tsx（message-meta-status 裡、收回／編輯標記之前）；
            // 一對一只顯示「已讀」，群組顯示「已讀N」（LINEJS MessageReadReceipt）。已讀名單 LineBridge 沒有資料，不做按鈕。
            const readMarker = message.direction === 'outbound' && !message.deleted && message.readCount
              ? <span className="message-read">{conversation.chatType === 'direct' ? text('viewer.read') : text('viewer.readArg0', { arg0: message.readCount })}</span>
              : null;
            return <React.Fragment key={message.messageId}>
            {layout.dateChanged && <div className="date-separator">{new Date(message.occurredAt).toLocaleDateString(locale)}</div>}
            <div className={`message-row ${message.direction} ${conversation.chatType}${showIdentity ? ' has-inbound-identity' : ''}${showSenderName ? ' has-sender-name' : ''}${runStart ? ' run-start' : ' run-cont'}${message.reactions?.length ? ' has-reactions' : ''}`} data-message-date={message.occurredAt}>
              {message.direction === 'inbound' && !isEvent && (showIdentity
                ? <div className="message-identity">{senderAvatar}{conversation.chatType !== 'direct' && <span className="message-sender-name">{senderLabel}</span>}</div>
                : <div className="inbound-avatar-spacer" aria-hidden="true" />)}
              <article className={`message ${message.direction}${message.kind === 'sticker' ? ' sticker-message' : ''}${systemLike ? ' system-event-message' : ''}${bare ? ' bubble-bare' : ''}${bubbleTail ? ' bubble-tail' : ''}${highlighted === message.messageId ? ' jump-highlight' : ''}`} tabIndex={0} id={`message-${message.messageId}`}>
                {message.replyToMessageId && <button className="reply-reference" title={quoted?.preview || text('viewer.quotedMessage')}
                  aria-label={quoted ? text('viewer.replyToArg0Arg1', { arg0: quotedSenderName ?? '', arg1: quoted.preview }) : text('viewer.quotedMessage')}
                  onClick={() => document.getElementById(`message-${quoted?.messageId ?? message.replyToMessageId ?? ''}`)?.scrollIntoView({ block: 'center' })}>
                  {quoted ? <>
                    {conversation.chatType !== 'direct' && <AvatarPlaceholder kind="person" className="reply-reference-avatar" />}
                    <span className="reply-reference-copy"><strong>{quotedSenderName}</strong>
                      <span className="reply-reference-preview" title={quoted.preview}>{quoted.preview}</span></span>
                  </> : <span className="reply-reference-placeholder">{text('viewer.quotedMessage')}</span>}
                </button>}
                {message.deleted && !recalledOriginal ? null
                  : <>{(!shown.content || recalledOriginal) && message.text !== null && <div className="message-text">{renderMessageText(message.text, message.mentionRanges)}</div>}
                    {shown.content?.type === 'contact' && <div className="message-content-card contact-content-card"><AvatarPlaceholder kind="person" className="content-contact-avatar" /><strong>{shown.content.displayName ?? text('viewer.sharedLineContact')}</strong>{shown.content.displayName !== null && <span>{text('viewer.lineContact')}</span>}</div>}
                    {shown.content?.type === 'location' && <div className="message-content-card location-content-card"><PinIcon /><strong>{shown.content.title || message.text || text('viewer.location')}</strong>{shown.content.address && <span>{shown.content.address}</span>}</div>}
                    {shown.content?.type === 'rich' && <div className="message-content-card rich-content-card">{shown.content.altText || text('viewer.richMessage')}</div>}
                    {shown.content?.type === 'event' && (senderNotification ? <div className="message-text">{systemEventLabel(text, shown.content.nativeContentType, shown.content.text, shown.postNotificationType)}</div> : <div className="message-system-event">{shown.content.nativeContentType === 6 && shown.content.call
                      ? formatCallLabel(text, shown.content.call, message.direction, shown.content.nativeContentType, shown.content.text)
                      : systemEventLabel(text, shown.content.nativeContentType, shown.content.text, shown.postNotificationType)}</div>)}
                    {shown.content?.type === 'unsupported' && <div className="message-content-card unsupported-content-card">{shown.content.fallbackText || text('viewer.unsupportedMessageTypeArg0', { arg0: shown.content.nativeContentType ?? '?' })}</div>}
                    {!shown.content && shown.kind === 'contact' && !message.text?.trim() && <div className="message-text contact-placeholder">{text('viewer.sharedLineContact')}</div>}
                    {shown.kind === 'sticker' && (!message.deleted || recalledOriginal) && <div className="message-sticker">
                      <span className="sticker-fallback" role="img" aria-label={message.sticker?.altText || text('viewer.lineSticker')}>{stickerLabel(text, message.sticker?.altText)}</span>
                    </div>}</>}
                {editHistoryShown && !message.deleted && <div className="message-edit-history" role="region" aria-label={text('viewer.messageEditHistory')}>
                  <strong>{text('viewer.messageEditHistory')}</strong>
                  <ul>{editVersions.map((version, versionIndex) => <li key={`${version.until}/${versionIndex}`}>
                    <time dateTime={version.until}>{new Date(version.until).toLocaleString(locale)}</time><span className="message-edit-history-text">{version.text}</span></li>)}</ul>
                </div>}
                {(!message.deleted || recalledOriginal) && message.attachments.filter((attachment) => !message.deleted || attachment.status === 'ready').map((attachment) => <div className={`attachment-wrap${attachment.status === 'ready' ? ' ready' : ''}`} key={attachment.id}>
                  {attachmentActions(attachment).inlineImage
                    ? <LineMediaImage attachmentId={attachment.id} revision={`${attachment.status}:${attachment.sizeBytes}`} fallback={text('viewer.imagePreviewUnavailable')}
                      className="inline-attachment-image" alt={attachment.name || text('viewer.imageAttachment')}
                      onOpen={() => openLightbox(attachment.id, attachment.name || text('viewer.imageAttachment'))} />
                    : <FileAttachmentCard attachment={attachment} durationMs={message.content?.type === 'media' ? message.content.durationMs : null}
                      locale={locale} retrying={retrying.has(attachment.id)} onRetry={() => void retryAttachment(attachment.id)} />}
                </div>)}
              </article>
              <div className="message-trailing-meta">
                <div className="message-meta-line">
                {openable.length > 0 && <div className="message-actions has-open">
                  {openable.map((attachment, attachmentIndex) => <React.Fragment key={attachment.id}>{attachmentIndex > 0 && <span className="meta-sep" aria-hidden="true">｜</span>}
                    <button className="reply-action" onClick={() => void openAttachment(attachment.id)}>{text('viewer.open')}</button>
                    <span className="meta-sep" aria-hidden="true">｜</span>
                    <button className="reply-action" onClick={() => void revealAttachment(attachment.id)}>{text('viewer.showInFolder')}</button></React.Fragment>)}
                </div>}
                {(readMarker || recalledMarker || editedMarker) && <div className="message-meta-status">{readMarker}{recalledMarker}{editedMarker}</div>}
                </div>
                <div className="message-meta-bottom">
                  <div className="message-meta"><time className="message-time" dateTime={message.occurredAt}>{formatMessageTime(message.occurredAt, locale)}</time></div>
                </div>
              </div>
              {message.reactions && message.reactions.length > 0 && <MessageReactions message={message} />}
            </div>
          </React.Fragment>;
          })}
          </div>
        </div>
        {visibleMessageDate && messages.length > 0 && <div className="visible-message-date" aria-hidden="true">{formatVisibleMessageDate(visibleMessageDate, new Date(), locale)}</div>}
        {farFromBottom && <button className="latest-button" aria-label={text('viewer.jumpToLatestMessage')} onClick={jumpToLatest}><span aria-hidden="true">↓</span> {text('viewer.latestMessage')}</button>}
        </div>
      </> : <div className="empty-screen"><h2>{text('viewer.selectAChat')}</h2></div>}
    </section>
    {lightbox && <ImageLightbox attachmentId={lightbox.attachmentId} alt={lightbox.alt}
      onOpenExternally={() => void openAttachment(lightbox.attachmentId)} onClose={closeLightbox} />}
  </div>;
}
