// T3.1 HTTP 傳輸：在 127.0.0.1 的隨機 port 開一個真的 server，送出假 request，只斷言回應的狀態碼與 JSON body。
import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createToolRegistry, McpDispatcher, McpHttpServer } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_ECHO_TOOL, FAKE_MCP_CONFIG, RPC_INITIALIZE, RPC_INITIALIZED, RPC_PING, RPC_TOOLS_LIST, oversizedBody } from '../fixtures/mcp.ts';

interface HttpReply { status: number; body: unknown }

let server: McpHttpServer | null = null;

afterEach(async () => {
  await server?.shutdown();
  server = null;
});

async function startServer(): Promise<number> {
  const dispatcher = new McpDispatcher({ config: FAKE_MCP_CONFIG, tools: createToolRegistry([FAKE_ECHO_TOOL]),
    rateLimiter: new SlidingWindowRateLimiter({ limit: 60, windowMs: 60_000 }) });
  server = new McpHttpServer(dispatcher, { port: 0 });
  await server.start();
  const port = server.status().port;
  if (port === null) throw new Error('server not running');
  return port;
}

/** 送出一個 POST /mcp；headers 可覆寫 Host、加上 Origin。 */
function post(port: number, body: string, headers: Record<string, string> = {}, path = '/mcp'): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'content-type': 'application/json', host: `127.0.0.1:${port}`, ...headers } }, (res) => {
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
    expect(server?.status()).toMatchObject({ running: true, host: '127.0.0.1' });
    expect(server?.status().endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  });

  it('answers 403 to any request with an Origin header', async () => {
    const port = await startServer();
    for (const origin of ['http://127.0.0.1', 'https://example.test', 'null']) {
      expect(await post(port, JSON.stringify(RPC_PING), { origin })).toEqual({ status: 403,
        body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Cross-origin requests are not allowed.' } } });
    }
  });

  it('answers 403 when Host does not name this listener', async () => {
    const port = await startServer();
    for (const host of [`evil.test:${port}`, `127.0.0.1:${port + 1}`, '127.0.0.1', `0.0.0.0:${port}`]) {
      expect(await post(port, JSON.stringify(RPC_PING), { host })).toEqual({ status: 403,
        body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Host header is not allowed.' } } });
    }
  });

  it('accepts localhost:<port> and 127.0.0.1:<port> as Host', async () => {
    const port = await startServer();
    expect((await post(port, JSON.stringify(RPC_PING), { host: `localhost:${port}` })).status).toBe(200);
    expect((await post(port, JSON.stringify(RPC_PING), { host: `LOCALHOST:${port}` })).status).toBe(200);
    expect((await post(port, JSON.stringify(RPC_PING))).status).toBe(200);
  });

  it('rejects a body over 64 KiB with 413, with or without a Content-Length header', async () => {
    const port = await startServer();
    const body = oversizedBody();
    expect(Buffer.byteLength(body)).toBeGreaterThan(64 * 1024);
    const expected = { status: 413, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request payload exceeds 64 KiB limit.' } } };
    expect(await post(port, body, { 'content-length': String(Buffer.byteLength(body)) })).toEqual(expected);
    expect(await post(port, body, { 'transfer-encoding': 'chunked' })).toEqual(expected);
  });

  it('answers 404 for another path and 400 for invalid JSON', async () => {
    const port = await startServer();
    expect(await post(port, JSON.stringify(RPC_PING), {}, '/other')).toEqual({ status: 404,
      body: { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'Not Found. Use POST /mcp.' } } });
    expect(await post(port, '{not json')).toEqual({ status: 400,
      body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } } });
  });
});

describe('McpHttpServer with the dispatcher', () => {
  it('answers initialize, notifications/initialized, ping, and tools/list over POST /mcp', async () => {
    const port = await startServer();
    expect(await post(port, JSON.stringify(RPC_INITIALIZE))).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 1, result: {
      protocolVersion: '2024-11-05', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'linebridge-test', version: '0.0.0-test' } } } });
    expect(await post(port, JSON.stringify(RPC_INITIALIZED))).toEqual({ status: 202, body: null });
    expect(await post(port, JSON.stringify(RPC_PING))).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 'ping-1', result: {} } });
    expect(await post(port, JSON.stringify(RPC_TOOLS_LIST))).toEqual({ status: 200,
      body: { jsonrpc: '2.0', id: 2, result: { tools: [FAKE_ECHO_TOOL.definition] } } });
  });
});
