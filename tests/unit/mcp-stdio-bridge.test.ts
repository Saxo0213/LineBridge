// T3.4 stdio bridge：純函式（timeout、id 解析、錯誤行）與 URL 檢查；轉送用 127.0.0.1 隨機 port 上真的 McpHttpServer 與假工具，
// 只斷言輸入的 NDJSON 行轉成的輸出行。
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { idFromPrefix, requestTimeoutMs, responseError, runBridge, SEND_REQUEST_TIMEOUT_MS } from '../../src/mcp-stdio-bridge/index.ts';
import { createToolRegistry, McpDispatcher, McpHttpServer } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_ECHO_TOOL, FAKE_MCP_CONFIG, RPC_INITIALIZED, RPC_PING, rpcToolsCall } from '../fixtures/mcp.ts';

let server: McpHttpServer | null = null;
afterEach(async () => {
  await server?.shutdown();
  server = null;
});

async function startServer(): Promise<string> {
  const dispatcher = new McpDispatcher({ config: FAKE_MCP_CONFIG, tools: createToolRegistry([FAKE_ECHO_TOOL]),
    rateLimiter: new SlidingWindowRateLimiter({ limit: 60, windowMs: 60_000 }) });
  server = new McpHttpServer(dispatcher, { port: 0 });
  await server.start();
  return `http://127.0.0.1:${String(server.status().port)}/mcp`;
}

/** 把每一行送進 bridge 的 stdin，結束後回傳 stdout 的每一行。 */
async function bridge(url: string, lines: string[]): Promise<string[]> {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', (chunk: Buffer) => chunks.push(chunk));
  const running = runBridge({ LINEBRIDGE_MCP_URL: url }, input, output);
  input.end(lines.map((line) => `${line}\n`).join(''));
  await running;
  return Buffer.concat(chunks).toString('utf8').split('\n').filter((line) => line.length > 0);
}

describe('pure functions', () => {
  it('gives send_to_target the long timeout and everything else 10 s', () => {
    expect(requestTimeoutMs(rpcToolsCall('send_to_target', {}))).toBe(SEND_REQUEST_TIMEOUT_MS);
    expect(SEND_REQUEST_TIMEOUT_MS).toBe(610_000);
    expect(requestTimeoutMs(rpcToolsCall('list_targets', {}))).toBe(10_000);
    expect(requestTimeoutMs(rpcToolsCall('wait_for_admin_reply', {}))).toBe(10_000);
    expect(requestTimeoutMs(rpcToolsCall('codex_assist', {}))).toBe(10_000);
    expect(requestTimeoutMs({ ...RPC_PING, params: { name: 'send_to_target' } })).toBe(10_000);
  });

  it('reads the id from the start of a broken line', () => {
    expect(idFromPrefix('{"jsonrpc":"2.0","id":42,"method":"ping"')).toBe(42);
    expect(idFromPrefix('{"id" : "a\\"b", "x":')).toBe('a"b');
    expect(idFromPrefix('{"id":null')).toBeNull();
    expect(idFromPrefix('not json')).toBeNull();
  });

  it('formats a JSON-RPC error line', () => {
    expect(JSON.parse(responseError(7, 'HTTP 403'))).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'HTTP 403' } });
  });
});

describe('endpoint check', () => {
  it('needs LINEBRIDGE_MCP_URL and accepts only http on 127.0.0.1', async () => {
    await expect(runBridge({}, new PassThrough(), new PassThrough())).rejects.toThrow('LINEBRIDGE_MCP_URL is required.');
    await expect(runBridge({ LINEJS_MCP_URL: 'http://127.0.0.1:1/mcp' }, new PassThrough(), new PassThrough()))
      .rejects.toThrow('LINEBRIDGE_MCP_URL is required.');
    for (const url of ['http://localhost:1/mcp', 'https://127.0.0.1:1/mcp', 'http://192.0.2.1:1/mcp']) {
      await expect(runBridge({ LINEBRIDGE_MCP_URL: url }, new PassThrough(), new PassThrough()))
        .rejects.toThrow('MCP bridge only accepts an http URL on 127.0.0.1.');
    }
  });
});

describe('line translation', () => {
  // 無法解析的 JSON 行不回應（LINEJS 行為）；有 id 但不是 JSON-RPC 2.0 的行回 -32600。
  it('forwards requests in order, drops notification answers and reports bad lines', async () => {
    const url = await startServer();
    const out = await bridge(url, [
      JSON.stringify(RPC_PING),
      JSON.stringify(RPC_INITIALIZED),
      JSON.stringify(rpcToolsCall('fake_echo', { value: 'fake' }, 9)),
      JSON.stringify({ jsonrpc: '1.0', id: 3, method: 'ping' }),
      '{"jsonrpc":"2.0","id":11,"method":',
    ]);
    expect(out.map((line) => JSON.parse(line) as unknown)).toEqual([
      { jsonrpc: '2.0', id: 'ping-1', result: {} },
      { jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text: JSON.stringify({ echo: { value: 'fake' } }) }],
        isError: false, structuredContent: { echo: { value: 'fake' } } } },
      { jsonrpc: '2.0', id: 3, error: { code: -32600, message: 'Invalid JSON-RPC request.' } },
    ]);
  });

  it('answers a line over 64 KiB with an error that keeps the id', async () => {
    const url = await startServer();
    const out = await bridge(url, [`{"jsonrpc":"2.0","id":5,"method":"ping","params":{"pad":"${'x'.repeat(70 * 1024)}"}}`]);
    expect(out.map((line) => JSON.parse(line) as unknown)).toEqual([
      { jsonrpc: '2.0', id: 5, error: { code: -32000, message: 'Request line exceeds 64 KiB.' } },
    ]);
  });

  it('turns an HTTP error status into a JSON-RPC error line', async () => {
    const url = await startServer();
    const out = await bridge(url.replace('/mcp', '/other'), [JSON.stringify(RPC_PING)]);
    expect(JSON.parse(out[0] ?? '')).toMatchObject({ jsonrpc: '2.0', id: 'ping-1', error: { code: -32000 } });
    expect(out).toHaveLength(1);
  });
});
