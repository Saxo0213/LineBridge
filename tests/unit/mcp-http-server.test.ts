// T3.1 HTTP 傳輸：在 127.0.0.1 的隨機 port 開一個真的 server，送出假 request，只斷言回應的狀態碼與 JSON body。
import { request } from 'node:http';
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createToolRegistry, McpDispatcher, McpHttpServer } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_ECHO_TOOL, FAKE_MCP_CONFIG, RPC_INITIALIZE, RPC_INITIALIZED, RPC_PING, RPC_TOOLS_LIST, oversizedBody } from '../fixtures/mcp.ts';
import {
  EXPECTED_BAD_HOST_REPLY, EXPECTED_CROSS_ORIGIN_REPLY, EXPECTED_INITIALIZE_REPLY, EXPECTED_INITIALIZED_REPLY, EXPECTED_NOT_FOUND_REPLY,
  EXPECTED_OK_STATUS, EXPECTED_PARSE_ERROR_REPLY, EXPECTED_PING_REPLY, EXPECTED_TOO_LARGE_REPLY, EXPECTED_TOOLS_LIST_REPLY,
  FAKE_BODY_LIMIT_BYTES, FAKE_CHUNKED_HEADERS, FAKE_ENDPOINT_PATTERN, FAKE_INVALID_JSON, FAKE_LISTEN_HOST, FAKE_ORIGINS, FAKE_OTHER_PATH,
  FAKE_RATE_LIMIT, FAKE_SERVER_STATUS, fakeAcceptedHosts, fakeRejectedHosts, FAKE_JSON_HEADERS, FAKE_MCP_PATH, FAKE_NO_EXTRA_HEADERS, FAKE_POST_METHOD,
  FAKE_RANDOM_PORT_OPTIONS, fakeContentLengthHeaders,
  EXPECTED_IDLE_SOCKETS_CLOSED, FAKE_IDLE_SOCKET_COUNT, FAKE_IDLE_SOCKET_OPTIONS, FAKE_IDLE_WAIT_MS,
} from '../fixtures/mcp-http-server-data.ts';

interface HttpReply { status: number; body: unknown }

let server: McpHttpServer | null = null;

afterEach(async () => {
  await server?.shutdown();
  server = null;
});

async function startServer(options: { port: number; idleSocketTimeoutMs?: number } = FAKE_RANDOM_PORT_OPTIONS): Promise<number> {
  const dispatcher = new McpDispatcher({ config: FAKE_MCP_CONFIG, tools: createToolRegistry([FAKE_ECHO_TOOL]),
    rateLimiter: new SlidingWindowRateLimiter(FAKE_RATE_LIMIT) });
  server = new McpHttpServer(dispatcher, options);
  await server.start();
  const port = server.status().port;
  if (port === null) throw new Error('server not running');
  return port;
}

/** 送出一個 POST /mcp；headers 可覆寫 Host、加上 Origin。 */
function post(port: number, body: string, headers: Record<string, string> = FAKE_NO_EXTRA_HEADERS, path = FAKE_MCP_PATH): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: FAKE_LISTEN_HOST, port, path, method: FAKE_POST_METHOD,
      headers: { ...FAKE_JSON_HEADERS, host: `${FAKE_LISTEN_HOST}:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) as unknown : null });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('McpHttpServer guards', () => {
  it('only listens on 127.0.0.1', async () => {
    await startServer();
    expect(server?.status()).toMatchObject(FAKE_SERVER_STATUS);
    expect(server?.status().endpoint).toMatch(FAKE_ENDPOINT_PATTERN);
  });

  it('answers 403 to any request with an Origin header', async () => {
    const port = await startServer();
    for (const origin of FAKE_ORIGINS) {
      expect(await post(port, JSON.stringify(RPC_PING), { origin })).toEqual(EXPECTED_CROSS_ORIGIN_REPLY);
    }
  });

  it('answers 403 when Host does not name this listener', async () => {
    const port = await startServer();
    for (const host of fakeRejectedHosts(port)) {
      expect(await post(port, JSON.stringify(RPC_PING), { host })).toEqual(EXPECTED_BAD_HOST_REPLY);
    }
  });

  it('accepts localhost:<port> and 127.0.0.1:<port> as Host', async () => {
    const port = await startServer();
    for (const host of fakeAcceptedHosts(port)) {
      expect((await post(port, JSON.stringify(RPC_PING), { host })).status).toBe(EXPECTED_OK_STATUS);
    }
    expect((await post(port, JSON.stringify(RPC_PING))).status).toBe(EXPECTED_OK_STATUS);
  });

  it('rejects a body over 64 KiB with 413, with or without a Content-Length header', async () => {
    const port = await startServer();
    const body = oversizedBody();
    expect(Buffer.byteLength(body)).toBeGreaterThan(FAKE_BODY_LIMIT_BYTES);
    expect(await post(port, body, fakeContentLengthHeaders(body))).toEqual(EXPECTED_TOO_LARGE_REPLY);
    expect(await post(port, body, FAKE_CHUNKED_HEADERS)).toEqual(EXPECTED_TOO_LARGE_REPLY);
  });

  it('closes connections that send no request, so idle sockets cannot lock out callers', async () => {
    const port = await startServer(FAKE_IDLE_SOCKET_OPTIONS);
    const sockets: Socket[] = [];
    const states = await Promise.all(Array.from({ length: FAKE_IDLE_SOCKET_COUNT }, () => new Promise<string>((resolve) => {
      const socket = connect(port, FAKE_LISTEN_HOST);
      sockets.push(socket);
      const timer = setTimeout(() => resolve('open'), FAKE_IDLE_WAIT_MS);
      socket.on('error', () => undefined);
      socket.once('close', () => { clearTimeout(timer); resolve('closed'); });
    })));
    sockets.forEach((socket) => socket.destroy());
    expect(states).toEqual(EXPECTED_IDLE_SOCKETS_CLOSED);
    expect((await post(port, JSON.stringify(RPC_PING))).status).toBe(EXPECTED_OK_STATUS);
  });

  it('answers 404 for another path and 400 for invalid JSON', async () => {
    const port = await startServer();
    expect(await post(port, JSON.stringify(RPC_PING), FAKE_NO_EXTRA_HEADERS, FAKE_OTHER_PATH)).toEqual(EXPECTED_NOT_FOUND_REPLY);
    expect(await post(port, FAKE_INVALID_JSON)).toEqual(EXPECTED_PARSE_ERROR_REPLY);
  });
});

describe('McpHttpServer with the dispatcher', () => {
  it('answers initialize, notifications/initialized, ping, and tools/list over POST /mcp', async () => {
    const port = await startServer();
    expect(await post(port, JSON.stringify(RPC_INITIALIZE))).toEqual(EXPECTED_INITIALIZE_REPLY);
    expect(await post(port, JSON.stringify(RPC_INITIALIZED))).toEqual(EXPECTED_INITIALIZED_REPLY);
    expect(await post(port, JSON.stringify(RPC_PING))).toEqual(EXPECTED_PING_REPLY);
    expect(await post(port, JSON.stringify(RPC_TOOLS_LIST))).toEqual(EXPECTED_TOOLS_LIST_REPLY);
  });
});
