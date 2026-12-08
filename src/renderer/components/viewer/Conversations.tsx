// 來源：D:\LINEJS\apps\desktop\src\renderer\pages\Conversations.tsx（Conversations 元件，第 287–1401 行）
//   與 D:\LINEJS\apps\desktop\src\renderer\useTimelineStickToBottom.ts（pinPaneToBottom、useTimelineStickToBottom）。
// 2026-12-08 使用者決定：UI 先做，照 LINEJS 左右訊息顯示整個移植。F8 只讀，所以照搬「顯示」的部分，刪除：
// - 送出相關：composer、回覆、提及、收回、reaction 選擇、送出回饋、附件上傳與下載。
// - Agent、好友清單、排序選單、個人資料、記事本／相簿／儲存檔案、已讀名單（LineBridge 沒有這些功能或資料）。
// - 頭像與 sticon、貼圖、圖片附件的圖片（要等 T7.2 的 lb-attachment protocol；先顯示預留框與文字）。
// - 300 則的顯示視窗與附件狀態輪詢。LINEJS 由 main 推送 refreshRevision 觸發重讀；LineBridge 還沒有事件推送（T6），
//   改成選中的聊天室定期分頁重讀全部已載入的訊息，收回、編輯、reaction、附件狀態的變更都會反映。
// 版面、class 名稱、泡泡分組（run）、日期分隔、收回／刪除／編輯標示、系統事件與內容卡片的判斷照搬。
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VIEWER_PAGE_LIMIT_MAX, type ViewerConversation, type ViewerMessage } from '../../../shared/ipc-contract.js';
import { rendererLocale, useText } from '../../../shared/i18n/useText.js';
import { viewerClient } from '../../api.js';
import { AvatarPlaceholder, AvatarWithTypeBadge } from './Avatar.js';
import { FileAttachmentCard } from './FileAttachmentCard.js';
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
  return chronological([...kept, ...byId.values()]);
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
  const timeline = useRef<HTMLDivElement>(null);
  const timelineContent = useRef<HTMLDivElement>(null);
  const requestGeneration = useRef(0);
  const olderRequest = useRef<number | null>(null);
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
      if (!target || running) return;
      const generation = requestGeneration.current;
      if (!initialLoaded.current) { if (!initialPending.current) loadInitial(target, generation); return; }
      running = true;
      try {
        const loaded = messagesRef.current;
        const oldestId = loaded[0]?.messageId ?? null;
        const fresh: ViewerMessage[] = [];
        let pageCursor: string | null = null;
        let olderCursorWhenEmpty: string | null = null;
        // 已載入的訊息最多分幾頁讀回（加 1 頁容納這段期間的新訊息）。
        const maxPages = Math.ceil(Math.max(loaded.length, 1) / VIEWER_PAGE_LIMIT_MAX) + 1;
        for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
          const limit = oldestId ? VIEWER_PAGE_LIMIT_MAX : PAGE_SIZE;
          const page = await api.listMessages({ chatType: target.chatType, chatId: target.chatId, cursor: pageCursor, limit });
          if (!alive || generation !== requestGeneration.current) return;
          if (pageIndex === 0) olderCursorWhenEmpty = page.olderCursor;
          // 頁內由舊到新：讀到已載入最舊的那一則時，只取它之後的部分，不把更舊的歷史帶進來。
          const boundary = oldestId ? page.messages.findIndex((item) => item.messageId === oldestId) : -1;
          fresh.push(...(boundary >= 0 ? page.messages.slice(boundary) : page.messages));
          if (!oldestId || !page.olderCursor || boundary >= 0) break;
          pageCursor = page.olderCursor;
        }
        const node = timeline.current;
        const atBottom = nearBottom.current || (node ? node.scrollHeight - node.scrollTop - node.clientHeight <= NEAR_BOTTOM_PX : false);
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
    api.listMessages({ chatType: target.chatType, chatId: target.chatId, cursor: null, limit: PAGE_SIZE }).then((page) => {
      if (generation !== requestGeneration.current) return;
      const initial = chronological(page.messages);
      jumpToBottom.current = initial.length > 0;
      initialLoaded.current = true;
      setLoadFailed(false); setMessages(initial); setCursor(page.olderCursor);
    }).catch(() => { if (generation === requestGeneration.current) setLoadFailed(true); })
      .finally(() => { if (generation === requestGeneration.current) initialPending.current = false; });
  }

  useLayoutEffect(() => {
    const pane = timeline.current;
    if (!pane) return;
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

  async function older(): Promise<void> {
    const generation = requestGeneration.current;
    if (!conversation || !cursor || !timeline.current || olderRequest.current === generation) return;
    olderRequest.current = generation;
    setLoadingOlder(true);
    try {
      const page = await api.listMessages({ chatType: conversation.chatType, chatId: conversation.chatId, cursor, limit: PAGE_SIZE });
      if (generation !== requestGeneration.current) return;
      captureAnchor();
      setMessages((current) => chronological([...page.messages.filter((item) => !current.some((existing) => existing.messageId === item.messageId)), ...current]));
      setCursor(page.olderCursor);
    } catch { if (generation === requestGeneration.current) { anchor.current = null; setLoadFailed(true); } }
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
            const editVersions = message.edited?.versions ?? [];
            const editKey = message.messageId;
            const editHistoryShown = editVersions.length > 0 && editHistoryOpen[editKey] === true;
            const editedMarker = message.edited && !message.deleted
              ? editVersions.length > 0
                ? <button type="button" className="message-edited-label message-edited-button" aria-expanded={editHistoryShown}
                  onClick={() => setEditHistoryOpen((open) => ({ ...open, [editKey]: !open[editKey] }))}>{text('viewer.messageEdited')}</button>
                : <span className="message-edited-label">{text('viewer.messageEdited')}</span>
              : null;
            return <React.Fragment key={message.messageId}>
            {layout.dateChanged && <div className="date-separator">{new Date(message.occurredAt).toLocaleDateString(locale)}</div>}
            <div className={`message-row ${message.direction} ${conversation.chatType}${showIdentity ? ' has-inbound-identity' : ''}${showSenderName ? ' has-sender-name' : ''}${runStart ? ' run-start' : ' run-cont'}${message.reactions?.length ? ' has-reactions' : ''}`} data-message-date={message.occurredAt}>
              {message.direction === 'inbound' && !isEvent && (showIdentity
                ? <div className="message-identity">{senderAvatar}{conversation.chatType !== 'direct' && <span className="message-sender-name">{senderLabel}</span>}</div>
                : <div className="inbound-avatar-spacer" aria-hidden="true" />)}
              <article className={`message ${message.direction}${message.kind === 'sticker' ? ' sticker-message' : ''}${systemLike ? ' system-event-message' : ''}${bare ? ' bubble-bare' : ''}${bubbleTail ? ' bubble-tail' : ''}`} tabIndex={0} id={`message-${message.messageId}`}>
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
                  <FileAttachmentCard attachment={attachment} durationMs={message.content?.type === 'media' ? message.content.durationMs : null} />
                </div>)}
              </article>
              <div className="message-trailing-meta">
                <div className="message-meta-line">
                {(recalledMarker || editedMarker) && <div className="message-meta-status">{recalledMarker}{editedMarker}</div>}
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
  </div>;
}
