// 改寫 D:\LINEJS\apps\desktop\src\main\services\acp-bot\acp-bot-runner.ts（M11，F9〈agent 觸發器〉）。
// 留下：第一個事件時啟動程序、一次跑一輪、閒置 idleMinutes 後結束程序、一輪一個期限、設定改變時換程序、
//       一輪沒完成就結束程序（下一輪重開）、工具詢問的 permissionAllow 自動允許。
// 切除：PostgreSQL（佇列在記憶體，event-queue.ts）、LINE 管理者路由與回覆、per-bot token、附件圖片、audit、session 續接。
// 〔補強〕工具詢問不在 permissionAllow 內時交給儀表板確認／取消（deps.askUser），不送到 LINE。
import { AcpClient, AcpError, type AcpHttpMcpServer, type AcpPermissionOption, type AcpPermissionRequest } from './acp/index.js';
import { AGENT_TOOL_KINDS, type AgentConfig, type AgentToolKind } from './agent-config.js';
import type { AcpBotPathProblem } from './agent-paths.js';
import { eventPrompt } from './event-prompt.js';
import { dequeueEvent, enqueueEvent } from './event-queue.js';
import type { AgentEvent } from './index.js';

/** 啟動、initialize、開 session 合計的期限（LINEJS START_TIMEOUT_MS）。 */
const START_TIMEOUT_MS = 60_000;
/** halt 等迴圈結束的上限（LINEJS HALT_WAIT_MS）。 */
const HALT_WAIT_MS = 8_000;
const OPTIONS_MAX = 16;
/** session/new 帶的 MCP server 名稱。 */
const MCP_SERVER_NAME = 'linebridge';

export type AgentClient = Pick<AcpClient, 'start' | 'initialize' | 'openSession' | 'prompt' | 'cancel' | 'close' | 'hasExited'>;

/** 交給儀表板的工具詢問（不含 agent 的原始參數）。 */
export interface AgentPermissionQuestion {
  title: string;
  kind: AgentToolKind;
}

export type AgentTurnStatus = 'completed' | 'failed' | 'cancelled';

/** 一輪的結果（寫 log 用；不含 agent 回覆的文字）。 */
export interface AgentTurnResult {
  event: AgentEvent['event'];
  status: AgentTurnStatus;
  stopReason: string | null;
  code: string | null;
}

export interface AgentRunnerDeps {
  getConfig(): AgentConfig | null;
  /** LineBridge MCP 的網址；MCP 沒有執行時回 null。 */
  mcpEndpoint(): string | null;
  /** 〔補強〕F9 agent 登記：連 LineBridge MCP 時帶的標頭（Authorization: Bearer 執行期 token）。 */
  mcpHeaders?(): Array<{ name: string; value: string }>;
  checkPaths(config: AgentConfig): Promise<AcpBotPathProblem | null>;
  /** 工具詢問交給使用者；signal 在這一輪結束時中止。回 'cancelled' 代表沒有回答（60 秒到期或取消）。 */
  askUser(question: AgentPermissionQuestion, signal: AbortSignal): Promise<'allow' | 'reject' | 'cancelled'>;
  onTurn?(result: AgentTurnResult): void;
  /** 程序結束後通知（給 log；只在真的有程序時）。 */
  onStopped?(reason: AgentStopReason): void;
  onError?(error: unknown): void;
  createClient?(): AgentClient;
}

/** 程序結束的原因：閒置、設定改變、停用、LineBridge 結束、一輪沒完成、程序自己結束。 */
export type AgentStopReason = 'idle' | 'config_changed' | 'disabled' | 'halt' | 'turn_failed' | 'exited';

export type AgentRunnerState = 'stopped' | 'idle' | 'running' | 'error';

interface CurrentTurn {
  stop: boolean;
  promptActive: boolean;
  abort: AbortController;
}

function toolKind(kind: string): AgentToolKind {
  return (AGENT_TOOL_KINDS as readonly string[]).includes(kind) ? kind as AgentToolKind : 'other';
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new AcpError('ACP_TURN_TIMEOUT', 'The agent did not start in time')), ms);
  });
  try { return await Promise.race([work, deadline]); } finally { if (timer) clearTimeout(timer); }
}

/** 一個 agent 一個 runner。佇列只在記憶體，重新啟動 LineBridge 就清空。 */
export class AgentRunner {
  private client: AgentClient | undefined;
  private starting: AgentClient | undefined;
  private queue: AgentEvent[] = [];
  private idleTimer: NodeJS.Timeout | undefined;
  private idleMs = 30 * 60_000;
  private draining = false;
  private drainPromise: Promise<void> = Promise.resolve();
  private current: CurrentTurn | undefined;
  private stale = false;
  private closing = false;
  /** 最近一次失敗的代碼；程序啟動成功時清除。 */
  lastErrorCode: string | null = null;

  constructor(private readonly deps: AgentRunnerDeps) {}

  get state(): AgentRunnerState {
    if (this.current) return 'running';
    if (this.client) return 'idle';
    return this.lastErrorCode ? 'error' : 'stopped';
  }

  /** 還在排隊的事件數。 */
  get queued(): number {
    return this.queue.length;
  }

  /** 事件排進佇列並開始處理（F9〈佇列〉）。 */
  enqueue(event: AgentEvent): void {
    if (this.closing) return;
    this.queue = enqueueEvent(this.queue, event);
    if (!this.draining) this.drainPromise = this.drain();
  }

  /** 設定改變：閒置中的程序立刻結束；正在跑的一輪跑完再結束。 */
  async invalidate(): Promise<void> {
    if (this.current || this.draining) { this.stale = true; return; }
    this.stale = false;
    if (this.client) await this.closeProcess('config_changed');
  }

  /** LineBridge 結束：中止這一輪、清空佇列、結束程序。 */
  async halt(): Promise<void> {
    this.closing = true;
    this.queue = [];
    const turn = this.current;
    if (turn) { turn.stop = true; this.interrupt(turn); }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.drainPromise, new Promise<void>((resolve) => { timer = setTimeout(resolve, HALT_WAIT_MS); })]);
    if (timer) clearTimeout(timer);
    await this.closeProcess('halt');
  }

  private interrupt(turn: CurrentTurn): void {
    turn.abort.abort();
    if (turn.promptActive) this.client?.cancel();
    else if (this.starting) void this.starting.close();
  }

  // ---- 迴圈 ----

  private async drain(): Promise<void> {
    this.draining = true;
    this.clearIdle();
    try {
      for (;;) {
        if (this.closing) break;
        const config = this.deps.getConfig();
        if (!config || !config.enabled) {
          this.queue = [];
          await this.closeProcess('disabled');
          break;
        }
        this.idleMs = config.idleMinutes * 60_000;
        const { next, rest } = dequeueEvent(this.queue);
        this.queue = rest;
        if (!next) break;
        // 設定在兩輪之間改變：換程序。
        if (this.stale && this.client) { this.stale = false; await this.closeProcess('config_changed'); }
        await this.runTurn(config, next);
      }
    } catch (error) {
      this.deps.onError?.(error);
    } finally {
      this.draining = false;
      if (this.stale && this.client) { this.stale = false; await this.closeProcess('config_changed').catch((error: unknown) => this.deps.onError?.(error)); }
      // 處理最後一輪期間又排進來的事件。
      if (!this.closing && this.queue.length > 0) this.drainPromise = this.drain();
      else this.armIdle();
    }
  }

  private clearIdle(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = undefined; }
  }

  private armIdle(): void {
    this.clearIdle();
    if (!this.client || this.closing) return;
    this.idleTimer = setTimeout(() => { this.idleTimer = undefined; if (!this.draining) void this.closeProcess('idle'); }, this.idleMs);
    this.idleTimer.unref();
  }

  // ---- 一輪 ----

  private async runTurn(config: AgentConfig, event: AgentEvent): Promise<void> {
    // 〔補強〕一輪不設期限（LINEJS 有 turnTimeoutMinutes）：處理來電時，一輪可能和通話一樣長。
    // 啟動程序仍有 START_TIMEOUT_MS；中止靠 halt()（LineBridge 結束）。
    const control: CurrentTurn = { stop: false, promptActive: false, abort: new AbortController() };
    this.current = control;
    let result: AgentTurnResult;
    try {
      const client = await this.ensureProcess(config);
      if (control.stop) throw new AcpError('ACP_CANCELLED', 'The turn was cancelled');
      control.promptActive = true;
      const answer = await client.prompt({
        text: eventPrompt(event),
        onPermission: (request) => this.askPermission(config, control, request),
      });
      result = { event: event.event, status: 'completed', stopReason: answer.stopReason, code: null };
    } catch (error) {
      const failure = error instanceof AcpError ? error
        : new AcpError('ACP_PROTOCOL_ERROR', error instanceof Error ? error.message : 'Unknown error');
      const cancelled = failure.baseCode === 'ACP_CANCELLED' || (control.stop && failure.baseCode === 'ACP_PROCESS_EXITED');
      result = { event: event.event, status: cancelled ? 'cancelled' : 'failed', stopReason: null, code: cancelled ? 'ACP_CANCELLED' : failure.code };
      if (!cancelled) this.lastErrorCode = failure.code;
    } finally {
      control.promptActive = false;
      control.abort.abort();
      this.current = undefined;
    }
    // 沒完成的一輪讓程序狀態不明：結束它，下一輪重開。
    if (result.status !== 'completed') await this.closeProcess('turn_failed');
    try { this.deps.onTurn?.(result); } catch (error) { this.deps.onError?.(error); }
  }

  // ---- 工具詢問 ----

  private async askPermission(config: AgentConfig, control: CurrentTurn, request: AcpPermissionRequest): Promise<string> {
    const kind = toolKind(request.kind);
    const options: AcpPermissionOption[] = request.options
      .filter((option) => typeof option.optionId === 'string' && option.optionId !== '' && option.optionId.length <= 256)
      .slice(0, OPTIONS_MAX);
    const allowOnce = options.find((option) => option.kind === 'allow_once');
    const rejectOnce = options.find((option) => option.kind === 'reject_once');
    // permissionAllow 內的類別：選 allow_once；agent 沒提供 allow_once 時回 cancelled（LINEJS 相同）。
    if (config.permissionAllow.includes(kind)) return allowOnce ? allowOnce.optionId : 'cancelled';
    if (control.abort.signal.aborted || !allowOnce) return 'cancelled';
    const title = (request.title === '' ? kind : request.title).slice(0, 500);
    const decision = await this.deps.askUser({ title, kind }, control.abort.signal).catch(() => 'cancelled' as const);
    if (decision === 'allow') return allowOnce.optionId;
    if (decision === 'reject' && rejectOnce) return rejectOnce.optionId;
    return 'cancelled';
  }

  // ---- 程序 ----

  private async ensureProcess(config: AgentConfig): Promise<AgentClient> {
    if (this.client?.hasExited) await this.closeProcess('exited');
    if (this.client) return this.client;
    const problem = await this.deps.checkPaths(config);
    if (problem === 'COMMAND_NOT_FOUND') throw new AcpError('ACP_SPAWN_FAILED', 'agent_command_not_found');
    if (problem === 'CWD_NOT_FOUND') throw new AcpError('ACP_SPAWN_FAILED', 'agent_cwd_not_found');
    const endpoint = this.deps.mcpEndpoint();
    if (!endpoint) throw new AcpError('ACP_SPAWN_FAILED', 'mcp_not_running');
    const client = this.deps.createClient?.() ?? new AcpClient();
    this.starting = client;
    try {
      // 讀取、送出不需要 token（F4）；通話工具要登記的 token（F9），由 mcpHeaders 提供。
      const mcpServers: AcpHttpMcpServer[] = [{ type: 'http', name: MCP_SERVER_NAME, url: endpoint, headers: this.deps.mcpHeaders?.() ?? [] }];
      await withTimeout((async () => {
        await client.start({ command: config.command, args: config.args, cwd: config.cwd, onExit: () => this.handleClientExit(client) });
        await client.initialize();
        await client.openSession({ cwd: config.cwd, mcpServers });
      })(), START_TIMEOUT_MS);
      this.client = client;
      this.lastErrorCode = null;
      return client;
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    } finally {
      this.starting = undefined;
    }
  }

  private handleClientExit(client: AgentClient): void {
    if (this.client !== client) return;
    if (!this.current) void this.closeProcess('exited').catch((error: unknown) => this.deps.onError?.(error));
  }

  private async closeProcess(reason: AgentStopReason): Promise<void> {
    this.clearIdle();
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    await client.close().catch(() => undefined);
    try { this.deps.onStopped?.(reason); } catch (error) { this.deps.onError?.(error); }
  }
}
