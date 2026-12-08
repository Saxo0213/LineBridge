// T7.2 安全測試：lb-attachment:// 只回存放目錄內、ready、通過完整性檢查的圖片；開啟與顯示只接受 attachment_id。
// 給定假資料 DB 與存放目錄，斷言回應（狀態、標頭、內容）、解析出的路徑與 IPC 結果。protocol 測試用真正的 Request（URL 先正規化）。
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AttachmentRepository, migrate, openDatabase, type DatabaseSync } from '../../src/main/db/index.ts';
import { createAttachmentProtocolHandler, createViewerIpcHandlers, resolveAttachmentPath, type AttachmentFileDeps,
  type ViewerAttachmentActions } from '../../src/main/ipc/index.ts';
import { attachmentUrl } from '../../src/shared/ipc-contract.ts';
import { fakeCodedError } from '../fixtures/errors.ts';
import { seedReadFixture } from '../fixtures/mcp-read.ts';
import { ATT_QUEUED, ATT_READY, ATT_READY_RELATIVE, FAKE_ATTACHMENT_INPUT, FAKE_BUILT_URL, FAKE_QUEUED_URL, FAKE_READY_URL, FAKE_INVALID_ATTACHMENT_INPUTS, FAKE_INVALID_INPUT,
  FAKE_JUNCTION, FAKE_MIME_CASES, FAKE_NOT_FOUND_RESPONSE, FAKE_OK_NULL, FAKE_OPEN_ERROR_MESSAGE, FAKE_OPEN_FAILED,
  FAKE_NORMALIZED_TO_READY_URLS, FAKE_READY_STATUS, FAKE_REJECTED_REQUESTS, FAKE_RESOLVE_FAILED, FAKE_SERVED_RESPONSE, FAKE_SERVED_URLS,
  FAKE_NO_STORE, FAKE_OPEN_SUCCESS, FAKE_RETRY_RESULT, FAKE_SHELL_CALLED_CODE, FAKE_SHELL_CALLED_RESULT, FAKE_SQLITE_ERROR_CODE,
  FAKE_TAMPERED_FILE_BYTES, FAKE_UNAVAILABLE, FAKE_UNAVAILABLE_ATTACHMENT_INPUTS, FAKE_UNSAFE_RELATIVE_PATHS, get,
  type FakeProtocolRequest } from '../fixtures/attachment-protocol.ts';

let db: DatabaseSync | null = null;
const tempDirs: string[] = [];
afterEach(() => {
  db?.close();
  db = null;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(): { deps: AttachmentFileDeps; db: DatabaseSync } {
  const opened = openDatabase(':memory:');
  db = opened;
  migrate(opened);
  const { attachmentsRoot } = seedReadFixture(opened);
  tempDirs.push(attachmentsRoot);
  return { deps: { attachments: new AttachmentRepository(opened), attachmentsRoot }, db: opened };
}

function setRelativePath(opened: DatabaseSync, attachmentId: string, relativePath: string): void {
  opened.prepare('UPDATE attachments SET relative_path = ? WHERE attachment_id = ?').run(relativePath, attachmentId);
}

/** 用真正的 Request 呼叫 handler（URL 先正規化），回傳狀態、標頭、內容。 */
async function respond(deps: AttachmentFileDeps, request: FakeProtocolRequest): Promise<{ status: number; headers: Record<string, string>; body: Buffer | null }> {
  const response = await createAttachmentProtocolHandler(deps)(new Request(request.url, { method: request.method }));
  const bytes = response.body ? Buffer.from(await response.arrayBuffer()) : null;
  return { status: response.status, headers: Object.fromEntries(response.headers.entries()), body: bytes };
}

/** shell 動作的替身：open 回 openResult（空字串是成功）。retry 不在 T7.2 的範圍，回 null。 */
function fakeActions(deps: AttachmentFileDeps, openResult = FAKE_OPEN_SUCCESS): ViewerAttachmentActions {
  return {
    resolvePath: (id) => resolveAttachmentPath(deps, id),
    open: () => Promise.resolve(openResult),
    reveal: () => undefined,
    retry: () => Promise.resolve(FAKE_RETRY_RESULT),
  };
}

/** 被呼叫就丟出 FAKE_SHELL_CALLED_CODE 的 shell 替身：拒絕的輸入若走到 shell，結果會變成 viewer_open_failed。 */
function throwingActions(deps: AttachmentFileDeps): ViewerAttachmentActions {
  const called = (): never => { throw fakeCodedError(FAKE_SHELL_CALLED_CODE); };
  return { resolvePath: (id) => resolveAttachmentPath(deps, id), open: called, reveal: called, retry: called };
}

describe('lb-attachment:// protocol', () => {
  it('builds the URL from the attachment id', () => {
    expect(attachmentUrl(ATT_READY)).toBe(FAKE_BUILT_URL);
  });

  it.each(FAKE_SERVED_URLS)('serves the stored image for %s', async (url) => {
    const { deps } = setup();
    expect(await respond(deps, get(url))).toEqual(FAKE_SERVED_RESPONSE);
  });

  it.each(FAKE_NORMALIZED_TO_READY_URLS)('%s normalizes to the bare id and serves the same image', async (url) => {
    const { deps } = setup();
    expect(await respond(deps, get(url))).toEqual(FAKE_SERVED_RESPONSE);
  });

  it.each(FAKE_REJECTED_REQUESTS)('returns 404 for $method $url', async (request) => {
    const { deps } = setup();
    expect(await respond(deps, request)).toEqual(FAKE_NOT_FOUND_RESPONSE);
  });

  it.each(FAKE_UNSAFE_RELATIVE_PATHS)('returns 404 when relative_path is %s', async (relativePath) => {
    const { deps, db: opened } = setup();
    setRelativePath(opened, ATT_READY, relativePath);
    expect(await respond(deps, get(FAKE_READY_URL))).toEqual(FAKE_NOT_FOUND_RESPONSE);
  });

  it('returns 404 when a junction inside the store points outside it', async () => {
    const { deps, db: opened } = setup();
    const outside = mkdtempSync(join(tmpdir(), 'linebridge-t72-outside-'));
    tempDirs.push(outside);
    writeFileSync(join(outside, FAKE_JUNCTION.file), FAKE_JUNCTION.bytes);
    symlinkSync(outside, join(deps.attachmentsRoot, FAKE_JUNCTION.link), 'junction');
    setRelativePath(opened, ATT_READY, FAKE_JUNCTION.relativePath);
    expect(await respond(deps, get(FAKE_READY_URL))).toEqual(FAKE_NOT_FOUND_RESPONSE);
    expect(await resolveAttachmentPath(deps, ATT_READY)).toBeNull();
  });

  it('returns 404 when the stored file no longer matches its size and SHA-256', async () => {
    const { deps } = setup();
    writeFileSync(join(deps.attachmentsRoot, ...ATT_READY_RELATIVE.split('/')), FAKE_TAMPERED_FILE_BYTES);
    expect(await respond(deps, get(FAKE_READY_URL))).toEqual(FAKE_NOT_FOUND_RESPONSE);
  });

  it('returns 404 for a ready attachment that is not an image', async () => {
    const { deps, db: opened } = setup();
    opened.prepare(`UPDATE attachments SET status = ?, relative_path = ?, size_bytes = ?, sha256 =
      (SELECT sha256 FROM attachments WHERE attachment_id = ?) WHERE attachment_id = ?`)
      .run(FAKE_READY_STATUS, ATT_READY_RELATIVE, FAKE_SERVED_RESPONSE.body.length, ATT_READY, ATT_QUEUED);
    expect(await respond(deps, get(FAKE_QUEUED_URL))).toEqual(FAKE_NOT_FOUND_RESPONSE);
    expect(await resolveAttachmentPath(deps, ATT_QUEUED)).toBe(realpathSync.native(join(deps.attachmentsRoot, ...ATT_READY_RELATIVE.split('/'))));
  });

  it.each(FAKE_MIME_CASES)('serves stored type $stored as $served', async ({ stored, served }) => {
    const { deps, db: opened } = setup();
    opened.prepare('UPDATE attachments SET mime_type = ? WHERE attachment_id = ?').run(stored, ATT_READY);
    expect((await respond(deps, get(FAKE_READY_URL))).headers['content-type']).toBe(served);
  });
});

describe('viewer openAttachment / revealAttachment', () => {
  it('resolves an attachment id to the stored file and returns ok for open and reveal', async () => {
    const { deps } = setup();
    const handlers = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: fakeActions(deps) });
    // fs.promises.realpath 與 realpathSync.native 一樣會展開 8.3 短檔名。
    expect(await resolveAttachmentPath(deps, ATT_READY)).toBe(realpathSync.native(join(deps.attachmentsRoot, ...ATT_READY_RELATIVE.split('/'))));
    expect(await handlers.openAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_OK_NULL);
    expect(await handlers.revealAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_OK_NULL);
  });

  it('returns viewer_open_failed with the cause when the shell action fails', async () => {
    const { deps } = setup();
    const handlers = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: throwingActions(deps) });
    expect(await handlers.openAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_SHELL_CALLED_RESULT);
    expect(await handlers.revealAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_SHELL_CALLED_RESULT);
  });

  it('rejects invalid input and unavailable attachments before the shell (results are not viewer_open_failed)', async () => {
    const { deps, db: opened } = setup();
    const handlers = createViewerIpcHandlers(FAKE_NO_STORE, { attachments: throwingActions(deps) });
    for (const input of FAKE_INVALID_ATTACHMENT_INPUTS) {
      expect(await handlers.openAttachment(input)).toEqual(FAKE_INVALID_INPUT);
      expect(await handlers.revealAttachment(input)).toEqual(FAKE_INVALID_INPUT);
    }
    for (const input of FAKE_UNAVAILABLE_ATTACHMENT_INPUTS) {
      expect(await handlers.openAttachment(input)).toEqual(FAKE_UNAVAILABLE);
      expect(await handlers.revealAttachment(input)).toEqual(FAKE_UNAVAILABLE);
    }
    for (const relativePath of FAKE_UNSAFE_RELATIVE_PATHS) {
      setRelativePath(opened, ATT_READY, relativePath);
      expect(await handlers.openAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_UNAVAILABLE);
      expect(await handlers.revealAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_UNAVAILABLE);
    }
    expect(await createViewerIpcHandlers(FAKE_NO_STORE).openAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_UNAVAILABLE);
  });

  it('maps an open failure and a lookup failure to error codes', async () => {
    const { deps } = setup();
    expect(await createViewerIpcHandlers(FAKE_NO_STORE, { attachments: fakeActions(deps, FAKE_OPEN_ERROR_MESSAGE) })
      .openAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_OPEN_FAILED);
    const failing: ViewerAttachmentActions = { ...fakeActions(deps),
      resolvePath: () => Promise.reject(fakeCodedError(FAKE_SQLITE_ERROR_CODE)) };
    expect(await createViewerIpcHandlers(FAKE_NO_STORE, { attachments: failing }).revealAttachment(FAKE_ATTACHMENT_INPUT)).toEqual(FAKE_RESOLVE_FAILED);
  });
});
