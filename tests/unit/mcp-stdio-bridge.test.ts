// T3.4 stdio bridge：純函式（timeout、id 解析、錯誤行）與 URL 檢查；轉送用 127.0.0.1 隨機 port 上真的 McpHttpServer 與假工具，
// 只斷言輸入的 NDJSON 行轉成的輸出行。輸入與預期結果在 tests/fixtures（mcp.ts、mcp-stdio-bridge-data.ts）。
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { idFromPrefix, requestTimeoutMs, responseError, runBridge, SEND_REQUEST_TIMEOUT_MS } from '../../src/mcp-stdio-bridge/index.ts';
import { createToolRegistry, McpDispatcher, McpHttpServer } from '../../src/main/mcp/index.ts';
import { SlidingWindowRateLimiter } from '../../src/main/system/index.ts';
import { FAKE_ECHO_TOOL, FAKE_MCP_CONFIG, RPC_PING, rpcToolsCall } from '../fixtures/mcp.ts';
import {
  EXPECTED_DEFAULT_TIMEOUT_MS, EXPECTED_ERROR_LINE, EXPECTED_FORWARD_OUTPUT, EXPECTED_HTTP_ERROR_OUTPUT, EXPECTED_OVERSIZE_OUTPUT,
  EXPECTED_SEND_TIMEOUT_MS, EXPECTED_URL_REJECTED_ERROR, EXPECTED_URL_REQUIRED_ERROR, FAKE_BRIDGE_RATE_LIMIT, FAKE_DEFAULT_TIMEOUT_TOOLS, FAKE_LONG_UI_TOOLS,
  FAKE_ENV_WITH_OLD_NAME, FAKE_ERROR_LINE_ID, FAKE_ERROR_LINE_MESSAGE, FAKE_FORWARD_LINES, FAKE_ID_PREFIX_CASES, FAKE_MCP_PATH,
  FAKE_OVERSIZE_LINE, FAKE_PING_NAMED_SEND, FAKE_REJECTED_URLS, FAKE_SEND_TOOL_CALL, FAKE_WRONG_PATH, FAKE_EMPTY_ENV, FAKE_EMPTY_TOOL_ARGS,
  FAKE_RANDOM_PORT_OPTIONS,
} from '../fixtures/mcp-stdio-bridge-data.ts';

let server: McpHttpServer | null = null;
afterEach(async () => {
  await server?.shutdown();
  server = null;
});

async function startServer(): Promise<string> {
  const dispatcher = new McpDispatcher({ config: FAKE_MCP_CONFIG, tools: createToolRegistry([FAKE_ECHO_TOOL]),
    rateLimiter: new SlidingWindowRateLimiter(FAKE_BRIDGE_RATE_LIMIT) });
  server = new McpHttpServer(dispatcher, FAKE_RANDOM_PORT_OPTIONS);
  await server.start();
  return `http://127.0.0.1:${String(server.status().port)}${FAKE_MCP_PATH}`;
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
    expect(requestTimeoutMs(FAKE_SEND_TOOL_CALL)).toBe(SEND_REQUEST_TIMEOUT_MS);
    expect(SEND_REQUEST_TIMEOUT_MS).toBe(EXPECTED_SEND_TIMEOUT_MS);
    for (const name of FAKE_DEFAULT_TIMEOUT_TOOLS) expect(requestTimeoutMs(rpcToolsCall(name, FAKE_EMPTY_TOOL_ARGS))).toBe(EXPECTED_DEFAULT_TIMEOUT_MS);
    expect(requestTimeoutMs(FAKE_PING_NAMED_SEND)).toBe(EXPECTED_DEFAULT_TIMEOUT_MS);
  });

  it('gives request_agent_registration the long timeout (it waits for the user)', () => {
    expect(requestTimeoutMs(rpcToolsCall('request_agent_registration', { name: 'Fake bot' }))).toBe(EXPECTED_SEND_TIMEOUT_MS);
  });

  it('gives delete, find-window and call tools the long timeout (they drive the LINE window)', () => {
    expect(FAKE_LONG_UI_TOOLS.map((name) => requestTimeoutMs(rpcToolsCall(name, FAKE_EMPTY_TOOL_ARGS))))
      .toEqual(FAKE_LONG_UI_TOOLS.map(() => EXPECTED_SEND_TIMEOUT_MS));
  });

  it('reads the id from the start of a broken line', () => {
    for (const [line, expected] of FAKE_ID_PREFIX_CASES) expect(idFromPrefix(line)).toBe(expected);
  });

  it('formats a JSON-RPC error line', () => {
    expect(JSON.parse(responseError(FAKE_ERROR_LINE_ID, FAKE_ERROR_LINE_MESSAGE))).toEqual(EXPECTED_ERROR_LINE);
  });
});

describe('endpoint check', () => {
  it('needs LINEBRIDGE_MCP_URL and accepts only http on 127.0.0.1', async () => {
    await expect(runBridge(FAKE_EMPTY_ENV, new PassThrough(), new PassThrough())).rejects.toThrow(EXPECTED_URL_REQUIRED_ERROR);
    await expect(runBridge(FAKE_ENV_WITH_OLD_NAME, new PassThrough(), new PassThrough())).rejects.toThrow(EXPECTED_URL_REQUIRED_ERROR);
    for (const url of FAKE_REJECTED_URLS) {
      await expect(runBridge({ LINEBRIDGE_MCP_URL: url }, new PassThrough(), new PassThrough())).rejects.toThrow(EXPECTED_URL_REJECTED_ERROR);
    }
  });
});

describe('line translation', () => {
  // 無法解析的 JSON 行不回應（LINEJS 行為）；有 id 但不是 JSON-RPC 2.0 的行回 -32600。
  it('forwards requests in order, drops notification answers and reports bad lines', async () => {
    const url = await startServer();
    const out = await bridge(url, FAKE_FORWARD_LINES);
    expect(out.map((line) => JSON.parse(line) as unknown)).toEqual(EXPECTED_FORWARD_OUTPUT);
  });

  it('answers a line over 64 KiB with an error that keeps the id', async () => {
    const url = await startServer();
    const out = await bridge(url, [FAKE_OVERSIZE_LINE]);
    expect(out.map((line) => JSON.parse(line) as unknown)).toEqual(EXPECTED_OVERSIZE_OUTPUT);
  });

  it('turns an HTTP error status into a JSON-RPC error line', async () => {
    const url = await startServer();
    const out = await bridge(url.replace(FAKE_MCP_PATH, FAKE_WRONG_PATH), [JSON.stringify(RPC_PING)]);
    expect(out.map((line) => JSON.parse(line) as unknown)).toEqual(EXPECTED_HTTP_ERROR_OUTPUT);
  });
});
