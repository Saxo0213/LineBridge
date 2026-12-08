// 來源：D:\LINEJS\apps\desktop\src\renderer\pages\Conversations.tsx renderMessageText（第 157–188 行）。
// 照搬連結與提及的切分；LineBridge 的檢視器只讀，沒有開啟外部網址的 API，點連結不做任何事（也不讓視窗導向）。
import React from 'react';
import { isHttpUrl, LINE_PROFILE_URL, normalizeMentionRanges, trimUrlPunctuation, type MessageMentionRange } from './message-format.js';

export function renderMessageText(text: string, mentionRanges?: readonly MessageMentionRange[]): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const appendLinkifiedText = (segment: string, offset: number): void => {
    // Only this exact LINE form is a link besides HTTP and HTTPS: line://nv/profilePopup/mid=<u + 32 lowercase hex>.
    const urlPattern = /https?:\/\/[^\s<>]+|line:\/\/nv\/profilePopup\/mid=u[0-9a-f]{32}(?![0-9A-Za-z])/giu;
    let cursor = 0;
    for (const match of segment.matchAll(urlPattern)) {
      const start = match.index;
      const raw = match[0];
      const isLineProfile = LINE_PROFILE_URL.test(raw);
      if (!isLineProfile && /^line:/i.test(raw)) continue;
      const { url, suffix } = isLineProfile ? { url: raw, suffix: '' } : trimUrlPunctuation(raw);
      if (!url || (!isLineProfile && !isHttpUrl(url))) continue;
      if (start > cursor) parts.push(segment.slice(cursor, start));
      let parsedUrl: string;
      if (isLineProfile) parsedUrl = raw;
      else try { parsedUrl = new URL(url).href; } catch { continue; }
      parts.push(<React.Fragment key={`link-${offset + start}`}><a href={parsedUrl} title={parsedUrl} onClick={(event) => { event.preventDefault(); }} onAuxClick={(event) => { event.preventDefault(); }}>{url}</a>{suffix}</React.Fragment>);
      cursor = start + raw.length;
    }
    if (cursor < segment.length) parts.push(segment.slice(cursor));
  };
  let cursor = 0;
  for (const [index, range] of normalizeMentionRanges(text, mentionRanges).entries()) {
    appendLinkifiedText(text.slice(cursor, range.start), cursor);
    parts.push(<span className="message-mention" key={`mention-${range.start}-${range.end}-${index}`}>{text.slice(range.start, range.end)}</span>);
    cursor = range.end;
  }
  appendLinkifiedText(text.slice(cursor), cursor);
  return parts.length ? parts : text;
}
