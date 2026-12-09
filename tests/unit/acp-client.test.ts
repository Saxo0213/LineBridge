// M11 照搬的 ACP client：JsonRpcConnection、redact、child environment 斷言輸入輸出；
// AcpClient 用 node 執行假的 ACP agent（tests/fixtures/fake-acp-agent.mjs），斷言每一步的結果。
import { afterEach, describe, expect, it } from 'vitest';
import { AcpClient, AcpError } from '../../src/main/agent/acp/index.ts';
import { JsonRpcConnection, JsonRpcHandlerError, JSONRPC_METHOD_NOT_FOUND } from '../../src/main/agent/acp/jsonrpc.ts';
import { buildChildEnvironment } from '../../src/main/agent/acp/child-environment.ts';
import { redactSensitive } from '../../src/main/agent/acp/redact.ts';
import {
  EXPECTED_AGENT_INFO,
  EXPECTED_ALLOWED_RESULT,
  EXPECTED_CANCELLED_RESULT,
  EXPECTED_CHILD_ENV,
  EXPECTED_INCOMING_RESPONSE,
  EXPECTED_NOTIFICATIONS,
  EXPECTED_PERMISSION_REQUEST,
  EXPECTED_PROMPT_RESULT,
  EXPECTED_REQUEST_LINE,
  EXPECTED_RESPONSE_RESULT,
  EXPECTED_SESSION,
  EXPECTED_SPAWN_FAILED_CODE,
  EXPECTED_TIMEOUT_CODE,
  EXPECTED_UNKNOWN_RESPONSE,
  FAKE_AGENT_SCRIPT,
  FAKE_INCOMING_REQUEST,
  FAKE_PARENT_ENV,
  FAKE_PROMPT_TEXT,
  FAKE_RESPONSE_CHUNKS,
  FAKE_TIMEOUT_MS,
  FAKE_UNKNOWN_OPTION,
  FAKE_UNKNOWN_REQUEST,
  REDACT_CASES,
} from '../fixtures/acp-client-data.ts';

function connection(): { conn: JsonRpcConnection; lines: unknown[]; notifications: unknown[] } {
  const lines: unknown[] = [];
  const notifications: unknown[] = [];
  const conn = new JsonRpcConnection((line) => lines.push(JSON.parse(line)), {
    onRequest: (method) => method === 'ping' ? Promise.resolve({ pong: true })
      : Promise.reject(new JsonRpcHandlerError(JSONRPC_METHOD_NOT_FOUND, `Method not found: ${method}`)),
    onNotification: (method, params) => notifications.push({ method, params }),
    mapError: (_method, error) => new Error(error.message),
  });
  return { conn, lines, notifications };
}

describe('JsonRpcConnection', () => {
  it('writes a request line and resolves it from a response split across chunks', async () => {
    const { conn, lines, notifications } = connection();
    const result = conn.request('initialize', { protocolVersion: 1 });
    for (const chunk of FAKE_RESPONSE_CHUNKS) conn.feed(chunk);
    expect(lines).toEqual([EXPECTED_REQUEST_LINE]);
    expect(await result).toEqual(EXPECTED_RESPONSE_RESULT);
    expect(notifications).toEqual(EXPECTED_NOTIFICATIONS);
  });

  it('answers incoming requests with the handler result or a JSON-RPC error', async () => {
    const { conn, lines } = connection();
    conn.feed(FAKE_INCOMING_REQUEST);
    conn.feed(FAKE_UNKNOWN_REQUEST);
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines).toEqual([EXPECTED_INCOMING_RESPONSE, EXPECTED_UNKNOWN_RESPONSE]);
  });
});

describe('redactSensitive', () => {
  it.each(REDACT_CASES)('$name', ({ input, expected }) => {
    expect(redactSensitive(input)).toEqual(expected);
  });
});

describe('buildChildEnvironment', () => {
  it('keeps only the allowed variables', () => {
    expect(buildChildEnvironment(FAKE_PARENT_ENV)).toEqual(EXPECTED_CHILD_ENV);
  });
});

describe('AcpClient with a fake agent', () => {
  let client: AcpClient | null = null;
  afterEach(async () => {
    await client?.close();
    client = null;
  });
  const startClient = async (): Promise<AcpClient> => {
    client = new AcpClient();
    await client.start({ command: process.execPath, args: [FAKE_AGENT_SCRIPT], cwd: process.cwd() });
    return client;
  };

  it('initializes, opens a session and returns the joined reply text', async () => {
    const acp = await startClient();
    expect(await acp.initialize()).toEqual(EXPECTED_AGENT_INFO);
    expect(await acp.openSession({ cwd: process.cwd(), mcpServers: [] })).toEqual(EXPECTED_SESSION);
    expect(await acp.prompt({ text: FAKE_PROMPT_TEXT })).toEqual(EXPECTED_PROMPT_RESULT);
  });

  it('passes a permission request to the handler and returns the chosen option', async () => {
    const acp = await startClient();
    await acp.initialize();
    await acp.openSession({ cwd: process.cwd(), mcpServers: [] });
    const requests: unknown[] = [];
    const result = await acp.prompt({ text: 'ask', onPermission: (request) => {
      requests.push(request);
      return Promise.resolve('allow');
    } });
    expect(requests).toEqual([EXPECTED_PERMISSION_REQUEST]);
    expect(result).toEqual(EXPECTED_ALLOWED_RESULT);
  });

  it('answers cancelled when the handler picks an option the agent did not offer', async () => {
    const acp = await startClient();
    await acp.initialize();
    await acp.openSession({ cwd: process.cwd(), mcpServers: [] });
    expect(await acp.prompt({ text: 'ask', onPermission: () => Promise.resolve(FAKE_UNKNOWN_OPTION) })).toEqual(EXPECTED_CANCELLED_RESULT);
  });

  it('fails with ACP_TURN_TIMEOUT when the agent does not answer in time', async () => {
    const acp = await startClient();
    await acp.initialize();
    await acp.openSession({ cwd: process.cwd(), mcpServers: [] });
    const code = await acp.prompt({ text: 'hang', timeoutMs: FAKE_TIMEOUT_MS }).then(() => null, (error: unknown) => (error as AcpError).code);
    expect(code).toEqual(EXPECTED_TIMEOUT_CODE);
  }, 15_000);

  it('fails with ACP_SPAWN_FAILED when the command does not exist', async () => {
    client = new AcpClient();
    const code = await client.start({ command: 'C:\\fake\\missing-agent.exe', args: [], cwd: process.cwd() })
      .then(() => null, (error: unknown) => (error as AcpError).code);
    expect(code).toEqual(EXPECTED_SPAWN_FAILED_CODE);
  });
});
