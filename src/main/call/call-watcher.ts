// F9 來電偵測：定時讀 LINE 的通話狀態，給每一通電話一個 callId，狀態改變時通知（LineBridge 新寫）。
// 讀取本身（UIA）由注入的 port 提供；聊天室由注入的 resolveChat 用名稱對到 DB（同名或找不到時是 null）。
import { randomUUID } from 'node:crypto';
import type { ChatType } from '../../shared/contracts/account.js';
import { NO_CALL, type CallState } from './call-types.js';

/** UIA 讀到的樣子（還沒有 callId，也還沒對到聊天室）。 */
export type ObservedCall =
  | { phase: 'none' }
  /** title：讀不到時是 null（1 對 1 語音通話視窗沒有名稱、OCR 失敗、鎖定中）；camera：讀不到時是 null（視訊視窗）。 */
  | { phase: 'ringing' | 'active'; title: string | null; media: 'voice' | 'video'; camera: boolean | null; kind?: 'direct' | 'group' | null };

export interface CallStatePort {
  read(signal: AbortSignal): Promise<{ ok: true; call: ObservedCall } | { ok: false; code: string }>;
}

export type ResolvedChat = { chatType: ChatType; chatId: string } | null;

/**
 * 純函式：前一個狀態 + 這次讀到的 → 新的狀態。
 * - none → ringing／active：新的一通，用 newId。
 * - 通話中（ringing ↔ active）名稱不變：同一通，保留 callId。名稱變了視為另一通。
 * - 這次或上次讀不到名稱（null）：當成同一通，沿用讀得到的那個名稱與聊天室（1 對 1 接通後的語音視窗沒有名稱）。
 * - 同一通已經對到聊天室：沿用，不再用名稱重找（視訊通話視窗分不出 1 對 1 或群組，同名時會對不到）。
 * - → none：結束。
 */
export function nextCallState(prev: CallState, observed: ObservedCall, chat: ResolvedChat, newId: string): CallState {
  if (observed.phase === 'none') return NO_CALL;
  const same = prev.phase !== 'none' && prev.callId !== null && (observed.title === null || prev.title === null || prev.title === observed.title);
  const keep = same && (observed.title === null || prev.chatId !== null);
  return {
    phase: observed.phase,
    callId: same ? prev.callId : newId,
    chatId: keep ? prev.chatId : chat?.chatId ?? null,
    title: keep ? prev.title ?? observed.title : observed.title,
    chatType: keep ? prev.chatType : chat?.chatType ?? null,
    media: observed.media,
    camera: observed.camera,
  };
}

export interface CallWatcherDeps {
  port: CallStatePort;
  /** 名稱 → 聊天室（kind 是 direct／group 時只找那一種）。 */
  resolveChat(title: string, kind: 'direct' | 'group' | null): ResolvedChat;
  intervalMs: number;
  /** 狀態改變時（callId、phase 或鏡頭）。 */
  onChange(next: CallState, prev: CallState): void;
  onError?(code: string): void;
}

export class CallWatcher {
  private state: CallState = NO_CALL;
  private timer: NodeJS.Timeout | null = null;
  private abort = new AbortController();
  private lastError: string | null = null;
  private inflight: Promise<void> | null = null;

  constructor(private readonly deps: CallWatcherDeps) {}

  get current(): CallState {
    return this.state;
  }

  /** 最近一次讀取失敗的代碼；讀取成功時清除。 */
  get error(): string | null {
    return this.lastError;
  }

  start(): void {
    if (this.timer) return;
    this.abort = new AbortController();
    this.timer = setInterval(() => { void this.tick(); }, this.deps.intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.abort.abort();
  }

  /** 操作之後用：等正在進行的讀取結束，再讀一次，讀完才回（狀態反映操作的結果）。 */
  async refresh(): Promise<void> {
    while (this.inflight) await this.inflight;
    await this.tick();
  }

  /** 讀一次；已經在讀時回傳那一次。 */
  tick(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = this.readOnce().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  private async readOnce(): Promise<void> {
    const result = await this.deps.port.read(this.abort.signal);
    if (!result.ok) {
      if (this.lastError !== result.code) this.deps.onError?.(result.code);
      this.lastError = result.code;
      return;
    }
    this.lastError = null;
    const chat = result.call.phase === 'none' || result.call.title === null ? null : this.deps.resolveChat(result.call.title, result.call.kind ?? null);
    const next = nextCallState(this.state, result.call, chat, randomUUID());
    const prev = this.state;
    this.state = next;
    if (prev.callId !== next.callId || prev.phase !== next.phase || prev.camera !== next.camera) this.deps.onChange(next, prev);
  }
}
