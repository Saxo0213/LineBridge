// 改寫自 D:\LINEJS\apps\desktop\src\main\services\js-external-reader\controller.test.ts 與 controller-build-trust.test.ts：
// - LINEJS 用真的 ExternalReaderBridge.exe／打包後的 controller.mjs；這裡改成程序內的假 bridge（EventEmitter + PassThrough），
//   resources.ts 的檔案完整性檢查以 vi.mock 取代，不執行任何 exe，也不碰 LINE 資料。
// - 所有 frame 內容都是假資料。
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { JsExternalReaderController } from '../../src/main/bridge/controller.ts';
import { ExternalSourceProbeAdmissionGate } from '../../src/main/bridge/external-source-probe-admission.ts';
import { OFFICIAL_BUILD_SEED_BUILD } from '../../src/main/bridge/official-build-trust.ts';
import { FileOwnerReadyMarkerStore, type OwnerProcessIdentity } from '../../src/main/bridge/owner-ready-session.ts';
import { encodeFrame, FrameDecoder, FRAME_LIMITS, type DirectMonitorPage, type ImportRow } from '../../src/main/bridge/protocol.ts';
import { FAKE_BASE_TIME, FAKE_GROUP_CHAT, FAKE_SENDER, plainEnvelope } from '../fixtures/external-monitor.ts';

// The resource tree check pins the real native files; the fake bridge has none.
vi.mock('../../src/main/bridge/resources.ts', async () => {
  const fs = await import('node:fs/promises');
  const nodePath = await import('node:path');
  return {
    verifyJsExternalReaderResources: async (resourceRoot: string) => {
      const root = await fs.realpath(resourceRoot);
      return {
        bridgePath: nodePath.join(root, 'ExternalReaderBridge.exe'),
        bridgeSha256: 'e'.repeat(64),
        controllerPath: nodePath.join(root, 'controller.mjs'),
        sqlitePath: nodePath.join(root, 'sqlite3mc_x64.dll'),
      };
    },
  };
});

const FAKE_BRIDGE_SHA256 = 'e'.repeat(64);
const SOURCE_IDENTITY_DIGEST = 'b'.repeat(64);
const ACCEPTED_INVENTORY = { buildCode: 'accepted', buildVersion: OFFICIAL_BUILD_SEED_BUILD.version,
  buildBytes: OFFICIAL_BUILD_SEED_BUILD.bytes, buildSha256: OFFICIAL_BUILD_SEED_BUILD.sha256 };

type Request = Record<string, unknown> & { type: string };
type EmitOptions = { sequence?: number };
type FakeBridge = {
  requests: Request[];
  emit(type: string, fields?: Record<string, unknown>, options?: EmitOptions): void;
};
type Responder = (request: Request, bridge: FakeBridge) => void;

function fakeChild(requestId: string, childPid: number, respond: Responder, hello?: (bridge: FakeBridge) => void) {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough; stdout: PassThrough; stderr: null; pid: number; exitCode: number | null;
    signalCode: NodeJS.Signals | null; kill: () => boolean;
  };
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = null;
  child.pid = childPid; child.exitCode = null; child.signalCode = null;
  const decoder = new FrameDecoder(FRAME_LIMITS.initBytes);
  let out = 0;
  const bridge: FakeBridge = {
    requests: [],
    emit(type, fields = {}, options = {}) {
      const sequence = options.sequence ?? out + 1;
      out = sequence;
      child.stdout.write(encodeFrame({ version: 1, requestId, sequence, type, ...fields }, FRAME_LIMITS.initialImportPageBytes));
    },
  };
  const finish = (code: number) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.exitCode = code; child.stdout.end(); child.emit('close', code, null);
  };
  child.kill = () => { finish(1); return true; };
  child.stdin.on('finish', () => finish(0));
  child.stdin.on('data', (chunk: Buffer) => {
    for (const request of decoder.push(chunk)) {
      bridge.requests.push(request as Request);
      respond(request as Request, bridge);
    }
  });
  queueMicrotask(() => {
    if (hello) hello(bridge);
    else bridge.emit('hello', { bridgeVersion: 'candidate-reader-0.2.0', capability: 'fixed_readonly_verify' });
  });
  return child;
}

type Harness = {
  controller: JsExternalReaderController;
  admission: ExternalSourceProbeAdmissionGate;
  bridgePath: string;
  requestRoot: string;
  requestId: string;
  mainIdentity: OwnerProcessIdentity;
  markerStore: FileOwnerReadyMarkerStore;
  inspectProcess(pid: number): Promise<OwnerProcessIdentity | null>;
  bridge(): FakeBridge;
};

async function withHarness<T>(respond: Responder, run: (harness: Harness) => Promise<T>,
  hello?: (bridge: FakeBridge) => void): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linebridge-bridge-controller-'));
  try {
    const resourceRoot = path.join(root, 'bin');
    const requestRoot = path.join(root, 'requests');
    await mkdir(resourceRoot);
    await mkdir(requestRoot);
    const bridgePath = path.join(resourceRoot, 'ExternalReaderBridge.exe');
    await writeFile(bridgePath, 'fake bridge placeholder');
    const realBridgePath = await realpath(bridgePath);
    const requestId = randomUUID().replaceAll('-', '');
    const childPid = 56_000 + Math.floor(Math.random() * 1000);
    const identity: OwnerProcessIdentity = { pid: childPid, startedAt: '134000000000000077', imagePath: realBridgePath,
      imageSha256: FAKE_BRIDGE_SHA256 };
    const mainIdentity: OwnerProcessIdentity = { pid: 44_444, startedAt: '134000000000000044',
      imagePath: path.join(root, 'main.exe'), imageSha256: 'a'.repeat(64) };
    let spawned: FakeBridge | undefined;
    const launch = (() => {
      const child = fakeChild(requestId, childPid, (request, bridge) => { spawned = bridge; respond(request, bridge); },
        (bridge) => { spawned = bridge; if (hello) hello(bridge); else bridge.emit('hello', { bridgeVersion: 'candidate-reader-0.2.0', capability: 'fixed_readonly_verify' }); });
      return child as never;
    }) as unknown as typeof spawn;
    const admission = new ExternalSourceProbeAdmissionGate();
    const controller = new JsExternalReaderController(admission, launch);
    const markerStore = new FileOwnerReadyMarkerStore(requestRoot, requestId, async () => undefined);
    return await run({
      controller, admission, bridgePath, requestRoot, requestId, mainIdentity, markerStore,
      inspectProcess: async (pid: number) => pid === childPid ? identity : null,
      bridge: () => { if (!spawned) throw new Error('bridge not spawned'); return spawned; },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function fakeRow(n: number): ImportRow {
  const id = `fake-message-${n}`;
  return {
    observationId: `official-line-db:${id}`, canonicalMessageId: null, nativeConversationKind: 'chat',
    nativeConversationId: FAKE_GROUP_CHAT, nativeMessageId: id, chatType: 'group', chatId: FAKE_GROUP_CHAT,
    nativePayload: { ...plainEnvelope({ _id: id, _chatId: FAKE_GROUP_CHAT, _from: FAKE_SENDER, _text: `假訊息 ${n}`,
      _contentType: 0, _createdTime: FAKE_BASE_TIME + n }), table: '_message' },
    senderId: FAKE_SENDER, kind: 'text', createdTime: String(FAKE_BASE_TIME + n), text: `假訊息 ${n}`, readonlyForSending: false,
  };
}

// ---- direct monitor ----

type MonitorScript = {
  ownerReady?: Responder;
  poll?: Responder;
  pageExtra?: Record<string, unknown>;
  waitChange?: string[];
};

function monitorResponder(script: MonitorScript = {}): Responder {
  let waits = 0;
  return (request, bridge) => {
    if (request.type === 'owner_ready') {
      if (script.ownerReady) return script.ownerReady(request, bridge);
      bridge.emit('inventory', { ...ACCEPTED_INVENTORY, candidateCount: 1, processCount: 1, edbMiB: [1], walMiB: [0],
        sourceIdentityDigest: SOURCE_IDENTITY_DIGEST });
    } else if (request.type === 'verify') {
      bridge.emit('ready', { sourceArchiveFormat: 1, sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, schemaVersion: 'line-profile-mid-v1' });
    } else if (request.type === 'directory_next') {
      bridge.emit('directory_page', { pageNumber: request.pageNumber, batchDigest: 'd'.repeat(64), rows: [], hasMore: false });
    } else if (request.type === 'poll') {
      if (script.poll) return script.poll(request, bridge);
      bridge.emit('page', { pageNumber: request.pageNumber, batchDigest: 'c'.repeat(64), rows: [], tailRows: [],
        lastCursor: request.cursor, hasMore: false, ...script.pageExtra });
    } else if (request.type === 'wait_change') {
      const mode = script.waitChange?.[waits++] ?? 'hang';
      if (mode === 'true') bridge.emit('change', { changed: true });
      else if (mode === 'false') bridge.emit('change', { changed: false });
    }
  };
}

async function runMonitor(script: MonitorScript, options: {
  onPage?(page: DirectMonitorPage, abort: AbortController, bridge: FakeBridge): void;
  abortWhen?(bridge: FakeBridge): boolean;
} = {}) {
  return withHarness(monitorResponder(script), async (harness) => {
    const abort = new AbortController();
    const pages: DirectMonitorPage[] = [];
    let timer: NodeJS.Timeout | undefined;
    const abortWhen = options.abortWhen;
    if (abortWhen) {
      timer = setInterval(() => {
        try { if (abortWhen(harness.bridge())) abort.abort(); } catch { /* not spawned yet */ }
      }, 5);
    }
    const outcome = await harness.controller.readOfficialMonitor({
      bridgePath: harness.bridgePath, requestRoot: harness.requestRoot, requestId: harness.requestId,
      expectedMid: 'ufake-own-mid', sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, cursor: null,
      deadlineUnixMs: Date.now() + 30_000, mainIdentity: harness.mainIdentity, markerStore: harness.markerStore,
      inspectProcess: harness.inspectProcess,
      onProgress() {},
      async onPage(page) { pages.push(page); options.onPage?.(page, abort, harness.bridge()); return null; },
      signal: abort.signal,
    }).then(() => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error: error as Error }));
    if (timer) clearInterval(timer);
    // Cleanup settles asynchronously after the public failure.
    for (let index = 0; index < 100 && harness.admission.isBusy(); index++) await new Promise((resolve) => setTimeout(resolve, 10));
    return { outcome, pages, requests: harness.bridge().requests, admissionBusy: harness.admission.isBusy() };
  });
}

describe('bridge controller: direct monitor state machine (fake bridge)', () => {
  it('runs hello → init → owner_ready → inventory → verify → ready → directory → poll/page/ack → wait_change in order', async () => {
    const result = await runMonitor({ waitChange: ['true', 'false', 'hang'] }, {
      abortWhen: (bridge) => bridge.requests.filter((request) => request.type === 'wait_change').length >= 3,
    });
    expect(result.outcome.ok).toBe(false);
    expect(result.requests.map((request) => request.type)).toEqual([
      'init', 'owner_ready', 'verify', 'directory_next', 'directory_ack',
      'poll', 'ack', 'wait_change', 'poll', 'ack', 'wait_change', 'poll', 'ack', 'wait_change',
    ]);
    expect(result.requests[0]).toMatchObject({ operation: 'direct_monitor', expectedMid: 'ufake-own-mid', sequence: 1 });
    // Input frames carry strictly consecutive sequence numbers.
    expect(result.requests.map((request) => request.sequence)).toEqual(result.requests.map((_, index) => index + 1));
    for (const wait of result.requests.filter((request) => request.type === 'wait_change')) expect(wait.timeoutMs).toBe(30_000);
    expect(result.pages).toHaveLength(3);
    expect(result.admissionBusy).toBe(false);
  });

  it('rejects an inventory frame whose sequence skips a number', async () => {
    const result = await runMonitor({
      ownerReady: (_request, bridge) => bridge.emit('inventory', { ...ACCEPTED_INVENTORY, candidateCount: 1, processCount: 1,
        edbMiB: [1], walMiB: [0], sourceIdentityDigest: SOURCE_IDENTITY_DIGEST }, { sequence: 3 }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_inventory_shape_invalid');
    expect(result.requests.map((request) => request.type)).toEqual(['init', 'owner_ready']);
    expect(result.admissionBusy).toBe(false);
  });

  it('rejects a page frame whose sequence repeats the previous one and never ACKs it', async () => {
    const result = await runMonitor({
      // hello=1, inventory=2, ready=3, directory_page=4: a page with sequence 4 is not the next one.
      poll: (request, bridge) => bridge.emit('page', { pageNumber: request.pageNumber, batchDigest: 'c'.repeat(64), rows: [],
        tailRows: [], lastCursor: null, hasMore: false }, { sequence: 4 }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_page_invalid');
    expect(result.requests.map((request) => request.type)).not.toContain('ack');
    expect(result.pages).toHaveLength(0);
  });

  it('aborts when the bridge answers owner_ready with ready instead of inventory', async () => {
    const result = await runMonitor({
      ownerReady: (_request, bridge) => bridge.emit('ready', { sourceArchiveFormat: 1, sourceIdentityDigest: SOURCE_IDENTITY_DIGEST,
        schemaVersion: 'line-profile-mid-v1' }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_inventory_shape_invalid');
    expect(result.requests.map((request) => request.type)).not.toContain('verify');
    expect(result.admissionBusy).toBe(false);
  });

  it('aborts when the bridge answers a poll with a directory page', async () => {
    const result = await runMonitor({
      poll: (request, bridge) => bridge.emit('directory_page', { pageNumber: request.pageNumber, batchDigest: 'd'.repeat(64),
        rows: [], hasMore: false }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_page_invalid');
    expect(result.requests.map((request) => request.type)).not.toContain('ack');
  });

  it('aborts on a progress frame after the poll phase has started', async () => {
    const result = await runMonitor({
      poll: (_request, bridge) => bridge.emit('progress', { phase: 'key_scan', bytesCopied: '1', totalBytes: null,
        rowsScanned: null, eligibleCount: null, scanSteps: null }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_progress_invalid');
  });

  it('aborts when the first frame is not the expected hello', async () => {
    const outcome = await withHarness(monitorResponder(), (harness) => harness.controller.readOfficialMonitor({
      bridgePath: harness.bridgePath, requestRoot: harness.requestRoot, requestId: harness.requestId,
      expectedMid: 'ufake-own-mid', sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, cursor: null,
      deadlineUnixMs: Date.now() + 30_000, mainIdentity: harness.mainIdentity, markerStore: harness.markerStore,
      inspectProcess: harness.inspectProcess, onProgress() {}, async onPage() { return null; },
    }).then(() => 'resolved', (error: unknown) => (error as Error).message),
    (bridge) => bridge.emit('hello', { bridgeVersion: 'some-other-version', capability: 'fixed_readonly_verify' }));
    expect(outcome).toBe('reader_handshake_invalid');
  });

  it('passes valid unread counts and a valid tail window to the page consumer', async () => {
    const unreadCounts = { entries: [['chat-a', 3], ['chat-b', 1_000_000]] };
    const tailWindow = { upper: { createdTime: '1000', id: 'b' }, lower: null, complete: true, ids: ['a', 'b'] };
    const result = await runMonitor({ pageExtra: { unreadCounts, tailWindow } }, {
      onPage: (_page, abort) => abort.abort(),
    });
    expect(result.pages[0]).toMatchObject({ unreadCounts, tailWindow });
  });

  it.each([
    ['duplicate unread chat', { unreadCounts: { entries: [['a', 1], ['a', 2]] } }],
    ['zero unread count', { unreadCounts: { entries: [['a', 0]] } }],
    ['unread on a page with more', { unreadCounts: { entries: [['a', 1]] }, hasMore: true }],
    ['incomplete tail window', { tailWindow: { upper: { createdTime: '1000', id: 'b' }, lower: null, complete: false, ids: ['a'] } }],
    ['duplicate tail ids', { tailWindow: { upper: { createdTime: '1000', id: 'b' }, lower: null, complete: true, ids: ['a', 'a'] } }],
    ['too many page rows', { rows: Array.from({ length: 101 }, (_, index) => fakeRow(index)), lastCursor: { createdTime: '1', id: 'x' } }],
  ])('rejects a malformed page (%s) without ACK', async (_name, extra) => {
    const result = await runMonitor({ pageExtra: extra });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_page_invalid');
    expect(result.pages).toHaveLength(0);
    expect(result.requests.map((request) => request.type)).not.toContain('ack');
  });
});

// ---- first import snapshot ----

type SnapshotScript = {
  directoryNext?: Responder;
  rows?: ImportRow[];
};

function snapshotResponder(script: SnapshotScript = {}): Responder {
  const rows = script.rows ?? [fakeRow(1), fakeRow(2)];
  const last = rows.at(-1);
  const lastCursor = last ? { createdTime: last.createdTime, id: last.nativeMessageId } : null;
  return (request, bridge) => {
    if (request.type === 'owner_ready') {
      bridge.emit('inventory', { ...ACCEPTED_INVENTORY, candidateCount: 1, processCount: 1, edbMiB: [1], walMiB: [0] });
    } else if (request.type === 'verify') {
      bridge.emit('progress', { phase: 'count', bytesCopied: null, totalBytes: null, rowsScanned: null, eligibleCount: null, scanSteps: '1' });
      bridge.emit('ready', { sourceArchiveFormat: 1, sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, snapshotDigest: 'f'.repeat(64),
        schemaVersion: 'fake-schema', eligibleCount: String(rows.length), highWatermark: lastCursor });
    } else if (request.type === 'directory_next') {
      if (script.directoryNext) return script.directoryNext(request, bridge);
      bridge.emit('directory_page', { pageNumber: request.pageNumber, batchDigest: 'd'.repeat(64), rows: [], hasMore: false });
    } else if (request.type === 'catalog_next') {
      bridge.emit('catalog_page', { pageNumber: request.pageNumber, batchDigest: '1'.repeat(64), rows: [], hasMore: false });
    } else if (request.type === 'next') {
      bridge.emit('page', { pageNumber: request.pageNumber, batchDigest: '2'.repeat(64), rows, lastCursor, hasMore: false });
    } else if (request.type === 'done') {
      bridge.emit('complete', { sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, snapshotDigest: 'f'.repeat(64),
        pageCount: request.pageCount, rowCount: request.rowCount, highWatermark: lastCursor });
      bridge.emit('closed', { sourceAccessed: true });
    }
  };
}

async function runSnapshot(script: SnapshotScript = {}) {
  return withHarness(snapshotResponder(script), async (harness) => {
    const pages: number[] = [];
    const progress: string[] = [];
    const outcome = await harness.controller.readOfficialSnapshot({
      bridgePath: harness.bridgePath, requestRoot: harness.requestRoot, requestId: harness.requestId,
      expectedMid: 'ufake-own-mid', deadlineUnixMs: Date.now() + 30_000, mainIdentity: harness.mainIdentity,
      markerStore: harness.markerStore, inspectProcess: harness.inspectProcess,
      onReady: () => null,
      onProgress(item) { progress.push(item.phase); },
      onPage(page) { pages.push(page.rows.length); },
    }).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error: error as Error }));
    for (let index = 0; index < 100 && harness.admission.isBusy(); index++) await new Promise((resolve) => setTimeout(resolve, 10));
    return { outcome, pages, progress, requests: harness.bridge().requests, admissionBusy: harness.admission.isBusy() };
  });
}

describe('bridge controller: first import snapshot state machine (fake bridge)', () => {
  it('runs init → … → directory → catalog → next/page/ack → done → complete → closed and checks the counts', async () => {
    const result = await runSnapshot();
    expect(result.outcome).toEqual({ ok: true, value: {
      sourceIdentityDigest: SOURCE_IDENTITY_DIGEST, snapshotDigest: 'f'.repeat(64), pageCount: 1, rowCount: 2,
      highWatermark: { createdTime: String(FAKE_BASE_TIME + 2), id: 'fake-message-2' },
    } });
    expect(result.requests.map((request) => request.type)).toEqual([
      'init', 'owner_ready', 'verify', 'directory_next', 'directory_ack', 'catalog_next', 'catalog_ack', 'next', 'ack', 'done',
    ]);
    expect(result.requests[0]).toMatchObject({ operation: 'first_import_snapshot', expectedMid: 'ufake-own-mid' });
    expect(result.requests.at(-1)).toMatchObject({ pageCount: 1, rowCount: 2 });
    expect(result.pages).toEqual([2]);
    expect(result.progress).toEqual(['count']);
    expect(result.admissionBusy).toBe(false);
  });

  it('aborts when the bridge answers directory_next with a catalog page', async () => {
    const result = await runSnapshot({
      directoryNext: (request, bridge) => bridge.emit('catalog_page', { pageNumber: request.pageNumber, batchDigest: '1'.repeat(64),
        rows: [], hasMore: false }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_directory_page_invalid');
    expect(result.requests.map((request) => request.type)).not.toContain('directory_ack');
    expect(result.requests.map((request) => request.type)).not.toContain('catalog_next');
    expect(result.admissionBusy).toBe(false);
  });

  it('aborts when a directory page skips a sequence number', async () => {
    const result = await runSnapshot({
      // hello=1, inventory=2, progress=3, ready=4: the directory page must be 5.
      directoryNext: (request, bridge) => bridge.emit('directory_page', { pageNumber: request.pageNumber, batchDigest: 'd'.repeat(64),
        rows: [], hasMore: false }, { sequence: 6 }),
    });
    expect(result.outcome.ok).toBe(false);
    if (!result.outcome.ok) expect(result.outcome.error.message).toBe('reader_directory_page_invalid');
  });
});
