// F9 來電偵測：定時讀 LINE 的通話狀態，給每一通電話一個 callId，狀態改變時通知（LineBridge 新寫）。
// 讀取本身（UIA）由注入的 port 提供；聊天室由注入的 resolveChat 用名稱對到 DB（同名或找不到時是 null）。
import { randomUUID } from 'node:crypto';
import type { ChatType } from '../../shared/contracts/account.js';
import { NO_CALL, type CallState } from './call-types.js';

/** UIA 讀到的樣子（還沒有 callId，也還沒對到聊天室）。 */
export type ObservedCall =
  | { phase: 'none' }
  | { phase: 'ringing' | 'active'; title: string; media: 'voice' | 'video'; camera: boolean };

export interface CallStatePort {
  read(signal: AbortSignal): Promise<{ ok: true; call: ObservedCall } | { ok: false; code: string }>;
}

export type ResolvedChat = { chatType: ChatType; chatId: string } | null;

/**
 * 純函式：前一個狀態 + 這次讀到的 → 新的狀態。
 * - none → ringing／active：新的一通，用 newId。
 * - 通話中（ringing ↔ active）名稱不變：同一通，保留 callId。名稱變了視為另一通。
 * - → none：結束。
 */
export function nextCallState(prev: CallState, observed: ObservedCall, chat: ResolvedChat, newId: string): CallState {
  if (observed.phase === 'none') return NO_CALL;
  const same = prev.phase !== 'none' && prev.callId !== null && prev.title === observed.title;
  return {
    phase: observed.phase,
    callId: same ? prev.callId : newId,
    chatId: chat?.chatId ?? null,
    title: observed.title,
    chatType: chat?.chatType ?? null,
    media: observed.media,
    camera: observed.camera,
  };
}

export interface CallWatcherDeps {
  port: CallStatePort;
  resolveChat(title: string): ResolvedChat;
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
  private running = false;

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

  /** 讀一次（也給測試和工具呼叫後立刻更新用）。 */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.deps.port.read(this.abort.signal);
      if (!result.ok) {
        if (this.lastError !== result.code) this.deps.onError?.(result.code);
        this.lastError = result.code;
        return;
      }
      this.lastError = null;
      const chat = result.call.phase === 'none' ? null : this.deps.resolveChat(result.call.title);
      const next = nextCallState(this.state, result.call, chat, randomUUID());
      const prev = this.state;
      this.state = next;
      if (prev.callId !== next.callId || prev.phase !== next.phase || prev.camera !== next.camera) this.deps.onChange(next, prev);
    } finally {
      this.running = false;
    }
  }
}
