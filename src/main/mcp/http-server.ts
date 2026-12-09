// 照搬自 D:\LINEJS\apps\desktop\src\main\services\mcp-http-server.ts（F4〈Transport〉）。
// 刪除的部分（內部 li_job_ token 路徑）：
// - `INTERNAL_MCP_TOKEN_PREFIX` 的 import、Authorization Bearer 的解析、`internalToken` 分支與 `mcpService.handleInternalJsonRpc`。
// - 只給內部 capability 綁定用的 `instanceId`／`endpointInstance`（與 `randomUUID` import）。
// - 只有內部 token 才會走到的延長 timeout：權限詢問（`isPermissionPromptCall`、`MCP_APPROVAL_REQUEST_TIMEOUT_MS`、
//   `approvalRequestTimeoutMs` option）與 codex_assist（`isCodexAssistCall`、`MCP_CODEX_ASSIST_REQUEST_TIMEOUT_MS`）。
// 〔補強〕（F9 agent 登記）：Authorization 標頭原樣交給 dispatcher（McpRequestInfo）；沒有帶也照常處理（讀取、送出不需要登記）。
// 接線處的調整（LINEJS 邏輯不變）：
// - `McpService` 改成本檔的 `McpJsonRpcHandler` 介面（由 dispatcher 實作），傳輸不依賴 dispatcher 的實作。
// - 送出類工具的名稱原本 import 自 `@line-agent/contracts`（send_to_target、wait_for_admin_reply）；
//   F4 規定傳輸不知道有哪些工具，改由 `sendToolNames` option 從 src/main/index.ts 傳入。
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { McpRequestInfo } from './contracts.js';

export const MCP_HTTP_HOST = '127.0.0.1' as const;
// 〔補強〕（0.1.14）：LINEJS 也用 38471，同一台電腦會撞 port；LineBridge 改用 38571（app-settings.ts DEFAULT_MCP_PORT）。
export const DEFAULT_MCP_HTTP_PORT = 38571;
export const MAX_MCP_BODY_BYTES = 64 * 1024;
export const MAX_MCP_OPEN_SOCKETS = 32;
export const MCP_REQUEST_TIMEOUT_MS = 5_000;
export const MCP_SHUTDOWN_TIMEOUT_MS = 2_000;
/**
 * 〔補強〕（0.1.17 資安測試）：連線後這段時間內沒有開始送 request 就關掉。Node 的 headersTimeout 不管一個位元組都沒送的連線，
 * 本機任何程式開 32 條空連線就能讓 MCP 一直拒絕正常呼叫（實測 90 秒沒恢復）。收到 request 後取消，送出工具的長等待不受影響。
 */
export const MCP_IDLE_SOCKET_TIMEOUT_MS = 3_000;

/** 傳輸把解析後的 JSON-RPC body 交給這個介面（LINEJS `McpService.handleExternalJsonRpc` 的形狀）。body 為 null 時只回 HTTP 狀態。 */
export interface McpJsonRpcResponse {
  httpStatus: number;
  body: Record<string, unknown> | null;
}
export interface McpJsonRpcHandler {
  handleExternalJsonRpc(rawPayload: unknown, parentSignal?: AbortSignal, request?: McpRequestInfo): Promise<McpJsonRpcResponse>;
}

export interface McpHttpServerOptions {
  onDiagnostic?: () => void;
  port?: number;
  maxBodyBytes?: number;
  requestTimeoutMs?: number;
  sendRequestTimeoutMs?: number;
  /** 使用送出 timeout 的工具名稱（LINEJS 為 SEND_TO_TARGET_TOOL_NAME、WAIT_FOR_ADMIN_REPLY_TOOL_NAME）。 */
  sendToolNames?: readonly string[];
  idleSocketTimeoutMs?: number;
  unref?: boolean;
}

/** Backstop for a send_to_target call, which waits for the shared paced queue (budget 600 s) plus margin. */
export const MCP_SEND_REQUEST_TIMEOUT_MS = 605_000;

function isInternalToolCall(body: unknown, toolName: string): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const rpc = body as { method?: unknown; params?: unknown };
  return rpc.method === 'tools/call' && !!rpc.params && typeof rpc.params === 'object'
    && (rpc.params as { name?: unknown }).name === toolName;
}
/**
 * send_to_target waits for the paced queue; wait_for_admin_reply waits up to 600 s for a reply. Both get the long backstop
 * (605 s, above the 600 s limit of both calls).
 */
const isSendToTargetCall = (body: unknown, sendToolNames: readonly string[]): boolean =>
  sendToolNames.some((toolName) => isInternalToolCall(body, toolName));

export class McpHttpServer {
  private server: Server | null = null;
  private boundPort: number | null = null;
  private closing = false;
  private shutdownPromise: Promise<void> | null = null;
  private readonly sockets = new Set<Socket>();
  private readonly idleTimers = new Map<Socket, ReturnType<typeof setTimeout>>();
  private readonly inFlightResponses = new Set<ServerResponse>();
  private readonly inFlightControllers = new Set<AbortController>();
  private readonly maxBodyBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly sendRequestTimeoutMs: number;
  private readonly sendToolNames: readonly string[];

  constructor(
    private readonly mcpService: McpJsonRpcHandler,
    private readonly options: McpHttpServerOptions = {},
  ) {
    this.maxBodyBytes = options.maxBodyBytes ?? MAX_MCP_BODY_BYTES;
    this.requestTimeoutMs = options.requestTimeoutMs ?? MCP_REQUEST_TIMEOUT_MS;
    this.sendRequestTimeoutMs = options.sendRequestTimeoutMs ?? MCP_SEND_REQUEST_TIMEOUT_MS;
    this.sendToolNames = options.sendToolNames ?? [];
  }

  status(): {
    running: boolean;
    endpoint: string | null;
    host: '127.0.0.1';
    port: number | null;
  } {
    const running = this.server !== null && !this.closing && this.boundPort !== null;
    return {
      running,
      endpoint: running ? `http://${MCP_HTTP_HOST}:${this.boundPort}/mcp` : null,
      host: MCP_HTTP_HOST,
      port: running ? this.boundPort : null,
    };
  }

  async start(): Promise<void> {
    if (this.server || this.closing) return;
    const preferredPort = this.options.port ?? DEFAULT_MCP_HTTP_PORT;
    try {
      await this.listenOnPort(preferredPort);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (this.options.port === undefined && code === 'EADDRINUSE') {
        await this.listenOnPort(0);
        return;
      }
      throw error;
    }
  }

  private listenOnPort(port: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const srv = createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      srv.maxConnections = MAX_MCP_OPEN_SOCKETS;
      srv.keepAliveTimeout = 1_000;
      srv.headersTimeout = Math.min(this.requestTimeoutMs, 5_000);
      srv.requestTimeout = this.requestTimeoutMs;

      const onConnection = (socket: Socket) => {
        if (this.closing || this.sockets.size >= MAX_MCP_OPEN_SOCKETS) {
          socket.destroy();
          return;
        }
        this.sockets.add(socket);
        // 〔補強〕空連線逾時（MCP_IDLE_SOCKET_TIMEOUT_MS）；handleRequest 收到 request 時取消。
        // 只送一部分 header 的連線也會在逾時後關掉，因為只有完整的 request 才會取消計時。
        const idleTimer = setTimeout(() => socket.destroy(), this.options.idleSocketTimeoutMs ?? MCP_IDLE_SOCKET_TIMEOUT_MS);
        idleTimer.unref();
        this.idleTimers.set(socket, idleTimer);
        socket.once('close', () => {
          clearTimeout(idleTimer);
          this.idleTimers.delete(socket);
          this.sockets.delete(socket);
        });
      };
      srv.on('connection', onConnection);

      const onError = (error: Error) => {
        srv.removeListener('listening', onListening);
        srv.removeListener('connection', onConnection);
        // Failed bind attempts still own a Server object; explicitly close it
        // so startup rollback does not leave a pending handle behind.
        try { srv.close(() => reject(error)); }
        catch { reject(error); /* server never reached listening */ }
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        const addr = srv.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
        this.server = srv;
        if (this.options.unref) {
          srv.unref();
        }
        resolve();
      };

      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(port, MCP_HTTP_HOST);
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const idleTimer = this.idleTimers.get(req.socket);
    if (idleTimer) {
      clearTimeout(idleTimer);
      this.idleTimers.delete(req.socket);
    }
    if (this.closing) {
      this.sendJson(res, 503, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: 'MCP server is shutting down.' },
      });
      return;
    }

    // A browser adds Origin to a cross-site request. A local MCP client does not send it.
    if (req.headers.origin !== undefined) {
      this.rejectForbidden(req, res, 'Cross-origin requests are not allowed.');
      return;
    }
    // The Host header must name this listener. This stops DNS rebinding.
    const port = this.boundPort;
    const host = req.headers.host?.toLowerCase();
    if (port === null || (host !== `${MCP_HTTP_HOST}:${port}` && host !== `localhost:${port}`)) {
      this.rejectForbidden(req, res, 'Host header is not allowed.');
      return;
    }

    const url = new URL(req.url ?? '/', `http://${MCP_HTTP_HOST}`);
    if (url.pathname !== '/mcp') {
      this.sendJson(res, 404, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32601, message: 'Not Found. Use POST /mcp.' },
      });
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      this.sendJson(res, 405, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Method Not Allowed. Use POST /mcp.' },
      });
      return;
    }

    this.inFlightResponses.add(res);
    const controller = new AbortController();
    this.inFlightControllers.add(controller);
    res.once('close', () => {
      this.inFlightResponses.delete(res);
      if (!res.writableEnded) controller.abort(new Error('MCP client disconnected'));
      this.inFlightControllers.delete(controller);
    });
    req.once('aborted', () => controller.abort(new Error('MCP client disconnected')));

    const onTimeout = () => {
      timer = undefined;
      if (!res.writableEnded) {
        controller.abort(new Error('MCP request timed out'));
        this.sendJson(res, 504, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: 'MCP request timed out.' },
        });
      }
      req.destroy();
    };
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(onTimeout, this.requestTimeoutMs);

    try {
      const contentLengthHeader = req.headers['content-length'];
      if (contentLengthHeader) {
        const declaredLength = Number(contentLengthHeader);
        if (Number.isFinite(declaredLength) && declaredLength > this.maxBodyBytes) {
          this.sendJson(res, 413, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32600, message: 'Request payload exceeds 64 KiB limit.' },
          });
          req.resume();
          return;
        }
      }

      const rawBody = await this.readBoundedBody(req);
      if (rawBody === null) {
        this.sendJson(res, 413, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Request payload exceeds 64 KiB limit.' },
        });
        return;
      }

      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        this.sendJson(res, 400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON.' },
        });
        return;
      }

      // Any send_to_target call can wait for the shared FIFO queue, so both local transports get the send backstop.
      if (isSendToTargetCall(parsedBody, this.sendToolNames) && timer) {
        clearTimeout(timer);
        timer = setTimeout(onTimeout, this.sendRequestTimeoutMs);
      }

      const authorization = req.headers.authorization;
      const response = await this.mcpService.handleExternalJsonRpc(parsedBody, controller.signal,
        authorization === undefined ? {} : { authorization });
      if (res.writableEnded) return;
      if (response.body === null) {
        res.statusCode = response.httpStatus;
        res.end();
        return;
      }
      this.sendJson(res, response.httpStatus, response.body);
    } catch {
      if (!res.writableEnded) {
        try { this.options.onDiagnostic?.(); } catch { /* Transport results cannot depend on observation. */ }
        this.sendJson(res, 500, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: 'Internal MCP transport error.' },
        });
      }
    } finally {
      if (timer) clearTimeout(timer);
      this.inFlightResponses.delete(res);
      this.inFlightControllers.delete(controller);
    }
  }

  private rejectForbidden(req: IncomingMessage, res: ServerResponse, message: string): void {
    this.sendJson(res, 403, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message },
    });
    req.resume();
  }

  private readBoundedBody(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let overflowed = false;

      const onData = (chunk: Buffer | string) => {
        if (overflowed) return;
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > this.maxBodyBytes) {
          overflowed = true;
          chunks.length = 0;
          resolve(null);
          return;
        }
        chunks.push(buf);
      };

      const onEnd = () => {
        if (overflowed) return;
        resolve(Buffer.concat(chunks).toString('utf8'));
      };

      const onError = (error: Error) => {
        if (overflowed) return;
        reject(error);
      };

      req.on('data', onData);
      req.once('end', onEnd);
      req.once('error', onError);
    });
  }

  private sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', Buffer.byteLength(body, 'utf8'));
    res.end(body);
  }

  shutdown(): Promise<void> {
    this.closing = true;
    return (this.shutdownPromise ??= (async () => {
      const srv = this.server;
      this.server = null;
      this.boundPort = null;
      for (const controller of this.inFlightControllers) controller.abort(new Error('MCP HTTP server shutting down'));
      if (!srv) return;

      for (const res of this.inFlightResponses) {
        if (!res.writableEnded) {
          res.destroy();
        }
      }
      this.inFlightResponses.clear();

      let forceDestroyTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
          for (const socket of this.sockets) {
            socket.destroy();
          }
        }),
        new Promise<void>((resolve) => {
          forceDestroyTimer = setTimeout(() => {
            for (const socket of this.sockets) {
              socket.destroy();
            }
            resolve();
          }, MCP_SHUTDOWN_TIMEOUT_MS);
        }),
      ]);
      if (forceDestroyTimer) clearTimeout(forceDestroyTimer);
      this.sockets.clear();
    })());
  }
}
