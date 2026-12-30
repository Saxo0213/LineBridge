// 來源：D:\LINEJS\apps\desktop\src\main\services\attachment-service.ts（照搬 official cache 路徑：CacheJob、collectFromOfficialCache、
//   enqueueCacheJob、drainCacheLanes、removeUnusedStoredCopy、removeUnusedPreviewCopy、previewFileExists、previewFileValid、
//   runOfficialCacheCollect、startOfficialCacheSweep、runOfficialCacheSweep、reportFailure、notifyChanged、removeStoredCopy、
//   shutdown 的 cache 部分、resolveReadyPath）；
//   collectNewExternalAttachmentsLocally／sweepRecoveredExternalAttachments 來源：D:\LINEJS\apps\desktop\src\main\connected-facade.ts（約第 3216–3261 行）
// 刪除（F1〈從 LINEJS 切除〉與〈附件〉「不做 download bridge」）：
//   - download bridge：ExternalBridgeDownloads、verifyNew/RecoveredExternalAttachment、planManualBridgeDownload、runBridgeDownload、
//     downloadExternalClaimed、expireUnsentExternal、bridgeDiagnostic、verifiedMatch／recoveredMatch／verifyStarted 等記憶集合。
//   - worker 下載（LINEJS 系統登入路徑，LineBridge 沒有 worker）：AttachmentWorker、downloadById、downloadClaimed、enqueue、kick、recover、
//     recoveryScans、scheduleDurableWake、armWake、randomGapMs、setAutomaticAttemptLimit、revokeAttachmentOwner、inFlight／waiters／controllers。
//     外部來源列在 LINEJS 這條路徑只會寫入封鎖原因 EXTERNAL_SOURCE_DOWNLOAD_UNAVAILABLE，LineBridge 投影時已寫入（external-monitor.ts）。
//   - recordBlock／backfillBlockReasons：封鎖原因的稽核（operational audit），LineBridge 沒有 audit。
//   - storeSentMedia／adoptSentMedia：本 App 送出的檔案（LINEJS worker 送出路徑）。
//   - recoverFromLocalDownloads／recoveredLocally／copyLocalFile／downloadManually：從使用者「下載」資料夾找回檔案，
//     F1〈附件〉只寫官方本機快取；手動點擊（F1〈附件〉複製時機 3）改由呼叫端直接呼叫 collectFromOfficialCache（LINEJS downloadManually
//     對外部來源列的本機步驟即為這一個呼叫）。
//   - onPrimaryReady（attachmentStorageService 的第二份存放）、OFFICIAL_BRIDGE_WORKER_ID／DiagnosticIdentity、accountId 欄位。
// LineBridge：
//   - repository 是同步的 SQLite 版（AttachmentStore），呼叫處拿掉 await。
//   - accountId 由 options.accountId() 補上（見 local-cache/attachment.ts）。
//   - 錯誤改成錯誤代碼（ARCHITECTURE〈錯誤代碼〉）：reportFailure 回報 `attachment_<stage>_failed` 與下層代碼 cause；
//     recordExtract 只收結果代碼與 sourceKind。
//   - sweepRecoveredExternalAttachments：LINEJS 只做 download bridge 的驗證，official cache 沒有對應行為，所以是 no-op；
//     啟動時的重試是 startOfficialCacheSweep（LINEJS facade 啟動時呼叫）。
/* eslint-disable @typescript-eslint/no-non-null-assertion, no-useless-assignment -- 照搬 LINEJS 原文，保留其非空斷言與初始值寫法 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, rm, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { AttachmentStore, ChangedMessageKey } from '../db/index.js';
import type { CollectorAttachment } from './local-cache/attachment.js';
import { LOCAL_CACHE_SOURCE_STATUS, LocalCacheStoreError, effectiveOriginalName, sameFileName, type LocalCacheResultCode,
  type OfficialCacheCollector, type SweepIndex } from './local-cache/official-cache-collector.js';

/** A bridge download starts by itself only for a message that is not older than this. An older row waits for a user click. */
export const EXTERNAL_BRIDGE_AUTO_MAX_AGE_MS = 10 * 60 * 1_000;
/** LINEJS runOfficialCacheSweep：每頁 100 筆。 */
const SWEEP_PAGE_SIZE = 100;
/** LINEJS shutdown：等目前的 cache run 結束，最多 30 秒。 */
const CACHE_DRAIN_TIMEOUT_MS = 30_000;

/** LINEJS SafeDiagnostic['stage'] 中 cache 路徑用到的四種。 */
export type AttachmentCollectorStage = 'store' | 'persist' | 'execute' | 'read';

/**
 * 附件收集元件的錯誤代碼（ARCHITECTURE〈錯誤代碼〉）。
 * - attachment_store_failed：受管存放失敗（cause：AttachmentStoreError 的代碼，例如 NATIVE_BROKER_REQUIRED；或 LOCAL_CACHE_STORE_MISMATCH）
 * - attachment_persist_failed：寫入 attachments／external_attachment_sources 失敗（cause：SQLite 錯誤代碼）
 * - attachment_execute_failed：其他未預期的失敗（cause：下層代碼，沒有時為 null）
 * - attachment_read_failed：附件選取查詢失敗（cause：SQLite 錯誤代碼）
 * - attachment_account_unavailable：還不知道官方 LINE 帳號（尚未選定來源），不能決定存放路徑
 */
export const ATTACHMENT_COLLECTOR_ERROR_CODES = ['attachment_store_failed', 'attachment_persist_failed', 'attachment_execute_failed',
  'attachment_read_failed', 'attachment_account_unavailable'] as const;
export type AttachmentCollectorErrorCode = typeof ATTACHMENT_COLLECTOR_ERROR_CODES[number];
export interface AttachmentCollectorFailure {
  code: AttachmentCollectorErrorCode;
  /** 下層的代碼（不含任何訊息內容、檔名或路徑）。 */
  cause: string | null;
}

/**
 * 每次收集的結果代碼（LINEJS LocalCacheResultCode；寫進 external_attachment_sources.source_status）：
 * LOCAL_CACHE_READY、LOCAL_CACHE_THUMB_READY、LOCAL_CACHE_NOT_CACHED、LOCAL_CACHE_HMAC_FAILED、LOCAL_CACHE_KEY_MISSING、LOCAL_CACHE_FORMAT_INVALID。
 */
export type { LocalCacheResultCode };

/** Collection of External Monitor files from the local official LINE data. No network is used. */
export interface OfficialCacheCollection {
  readonly collector: OfficialCacheCollector;
  /** LINEJS 的稽核紀錄改為只收結果代碼與 source kind。只記 priority lane 的每一筆。It never throws. */
  readonly recordExtract?: (record: { code: LocalCacheResultCode; sourceKind: 'saved' | 'original' | 'original_preview' | 'thumbnail' | null }) => void;
  /** 〔補強〕一輪 sweep 結束時記一筆：查了幾筆、各結果代碼幾筆（null 是沒有執行或沒有複製成功）。It never throws. */
  readonly recordSweep?: (summary: SweepSummary) => void;
}

/** 〔補強〕一輪 sweep 的結果統計。`stopped` 為 true 表示因關閉程式而中途停止。 */
export interface SweepSummary {
  checked: number;
  results: Partial<Record<LocalCacheResultCode | 'none', number>>;
  stopped: boolean;
}

export interface AttachmentCollectorOptions {
  readonly store: AttachmentStore;
  /** 受管附件根目錄（%LOCALAPPDATA%\LineBridge\attachments）。 */
  readonly root: string;
  /** 官方 LINE 帳號的 MID；還沒選定來源時回傳 null。 */
  readonly accountId: () => string | null;
  readonly officialCache?: OfficialCacheCollection;
  readonly onChanged?: (attachmentId: string) => void | Promise<void>;
  readonly onError?: (failure: AttachmentCollectorFailure) => void;
}

/** One local cache run. It waits in a lane, then runs, then resolves with the result code (or null). */
interface CacheJob {
  readonly attachmentId: string;
  lane: 'priority' | 'sweep';
  state: 'waiting' | 'running';
  sweepIndex: SweepIndex | undefined;
  readonly promise: Promise<LocalCacheResultCode | null>;
  readonly resolve: (value: LocalCacheResultCode | null) => void;
}

/** 〔補強〕讓出主程式一次：等目前排著的 I/O 先處理完。 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

/** 下層錯誤的代碼：只取短的代碼字串（例如 AttachmentStoreError.code、SQLite 的 ERR_SQLITE_ERROR），不取 message。 */
function lowerCode(error: unknown): string | null {
  if (error instanceof LocalCacheStoreError) return 'LOCAL_CACHE_STORE_MISMATCH';
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code) ? code : null;
}

export class AttachmentCollector {
  private readonly messages: AttachmentStore;
  private readonly root: string;
  private readonly accountId: () => string | null;
  private readonly officialCache: OfficialCacheCollection | undefined;
  private readonly onChanged: AttachmentCollectorOptions['onChanged'];
  private readonly onError: AttachmentCollectorOptions['onError'];
  private closed = false;

  constructor(options: AttachmentCollectorOptions) {
    this.messages = options.store;
    this.root = options.root;
    this.accountId = options.accountId;
    this.officialCache = options.officialCache;
    this.onChanged = options.onChanged;
    this.onError = options.onError;
  }

  /** The running local official cache collections (priority runs and sweep runs). A run never rejects. */
  private readonly cacheJobs = new Map<string, CacheJob>();
  /** Two lanes, one worker: one cache run at a time. The worker takes the priority lane first. */
  private readonly priorityLane: CacheJob[] = [];
  private readonly sweepLane: CacheJob[] = [];
  private cacheWorker: Promise<void> | null = null;
  private cacheSweep: Promise<void> | null = null;
  private cacheSweepAgain = false;

  /**
   * Collects the file of one External Monitor attachment from the local official LINE data. No network is used.
   * This is the priority lane (new message, click). One worker runs one cache run at a time and takes the priority lane first,
   * so a priority call waits only for the run that is active now.
   * Only a row with status queued, failed or expired runs. Calls for one attachment share one run.
   * A call for a row that waits in the sweep lane moves that row to the priority lane.
   * It reads the chat folder again (no sweep index).
   * Resolves with the result code, or null when the row does not run or the managed copy could not be made. It never throws.
   */
  collectFromOfficialCache(attachmentId: string): Promise<LocalCacheResultCode | null> {
    return this.enqueueCacheJob(attachmentId, 'priority', undefined);
  }

  /**
   * connected-facade collectNewExternalAttachmentsLocally：Local official cache collection for the new External Monitor attachments
   * (image, video, audio and file). It never runs inside the ingest transaction. Errors never reach the monitor.
   */
  async collectNewExternalAttachmentsLocally(changed: readonly ChangedMessageKey[]): Promise<void> {
    if (this.closed || changed.length === 0) return;
    try {
      const rows = this.messages.listNewExternalAttachments(changed, EXTERNAL_BRIDGE_AUTO_MAX_AGE_MS);
      for (const id of rows) void this.collectFromOfficialCache(id).catch(() => undefined);
    } catch (error) {
      // A collection error must not change monitoring. The row waits for the sweep or a user click.
      this.reportFailure('read', error);
    }
  }

  /**
   * connected-facade sweepRecoveredExternalAttachments：LINEJS 只對 download bridge 做驗證（verifyRecoveredExternalAttachment），
   * official cache 沒有對應的行為。download bridge 已切除，所以這裡什麼都不做。
   */
  sweepRecoveredExternalAttachments(signal: AbortSignal): Promise<void> {
    void signal;
    return Promise.resolve();
  }

  private enqueueCacheJob(attachmentId: string, lane: 'priority' | 'sweep', sweepIndex: SweepIndex | undefined): Promise<LocalCacheResultCode | null> {
    if (!this.officialCache || this.closed) return Promise.resolve(null);
    const existing = this.cacheJobs.get(attachmentId);
    if (existing) {
      if (lane === 'priority' && existing.state === 'waiting' && existing.lane === 'sweep') {
        const at = this.sweepLane.indexOf(existing);
        if (at >= 0) this.sweepLane.splice(at, 1);
        existing.lane = 'priority';
        existing.sweepIndex = undefined;
        this.priorityLane.push(existing);
      }
      return existing.promise;
    }
    let resolveJob!: (value: LocalCacheResultCode | null) => void;
    const promise = new Promise<LocalCacheResultCode | null>((resolve) => { resolveJob = resolve; });
    const job: CacheJob = { attachmentId, lane, state: 'waiting', sweepIndex, promise, resolve: resolveJob };
    this.cacheJobs.set(attachmentId, job);
    (lane === 'priority' ? this.priorityLane : this.sweepLane).push(job);
    if (!this.cacheWorker) this.cacheWorker = Promise.resolve().then(() => this.drainCacheLanes());
    return promise;
  }

  /** The one worker of all cache runs. It always takes the next priority item first. */
  private async drainCacheLanes(): Promise<void> {
    for (;;) {
      const job = this.closed ? undefined : (this.priorityLane.shift() ?? this.sweepLane.shift());
      if (!job) {
        // No await between the last shift and this line, so a new job always starts a new worker.
        this.cacheWorker = null;
        return;
      }
      job.state = 'running';
      let result: LocalCacheResultCode | null = null;
      try { result = await this.runOfficialCacheCollect(job.attachmentId, job.sweepIndex, job.lane); } catch { result = null; }
      this.cacheJobs.delete(job.attachmentId);
      job.resolve(result);
    }
  }

  /**
   * Removes a managed copy that no row uses. The local run and the bridge can get the same managed path for one attachment.
   * The copy stays when the row is `downloading`, when the row is `ready` with this path, or when the row cannot be read.
   */
  private async removeUnusedStoredCopy(attachmentId: string, relativePath: string): Promise<void> {
    try {
      const row = this.messages.getAttachment(attachmentId);
      if (row && (row.status === 'downloading' || (row.status === 'ready' && row.relativePath === relativePath))) return;
    } catch { return; }
    await this.removeStoredCopy(relativePath);
  }

  /**
   * Removes a managed preview copy that the source row does not use. A repeat run can get the same managed path as a prior preview.
   * The copy stays when the source row has this path, or when the row cannot be read.
   */
  private async removeUnusedPreviewCopy(attachmentId: string, relativePath: string): Promise<void> {
    try {
      const source = this.messages.getExternalAttachmentSource(attachmentId);
      if (source && source.thumbnailRelativePath === relativePath) return;
    } catch { return; }
    await this.removeStoredCopy(relativePath);
  }

  /** True when the managed preview file exists. Same path guard as `removeStoredCopy`. False when the root is not set. */
  private async previewFileExists(relativePath: string): Promise<boolean> {
    if (!this.root || relativePath.startsWith('/') || relativePath.split('/').some((part) => !part || part === '..' || part === '.')) return false;
    try { return (await stat(resolve(this.root, ...relativePath.split('/')))).isFile(); } catch { return false; }
  }

  /**
   * True when the preview file exists and its bytes have the stored sha256. A file with other bytes is removed, but only when
   * its name has a preview infix (`.preview.` or `.thumb.`), so the file of a true original is never removed here.
   */
  private async previewFileValid(relativePath: string, sha256: string | null, attachmentName: string | null): Promise<boolean> {
    if (!await this.previewFileExists(relativePath)) return false;
    if (sha256 === null || !this.root) return false;
    let actual: string | null = null;
    try {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(resolve(this.root, ...relativePath.split('/')))) hash.update(chunk as Buffer);
      actual = hash.digest('hex');
    } catch { actual = null; }
    if (actual !== null && actual === sha256.toLowerCase()) return true;
    const fileName = relativePath.slice(relativePath.lastIndexOf('/') + 1);
    // Remove the file only when it is certainly a preview: it has a preview infix and it is not the name of the true original.
    const originalName = effectiveOriginalName(attachmentName);
    const couldBeOriginal = originalName !== null && sameFileName(fileName, originalName);
    if ((fileName.includes('.preview.') || fileName.includes('.thumb.')) && !couldBeOriginal) await this.removeStoredCopy(relativePath);
    return false;
  }

  private async runOfficialCacheCollect(attachmentId: string, sweepIndex: SweepIndex | undefined,
    lane: CacheJob['lane']): Promise<LocalCacheResultCode | null> {
    const cache = this.officialCache;
    if (!cache || this.closed) return null;
    try {
      const row = this.messages.getAttachment(attachmentId);
      if (!row || !row.externalSource || (row.status !== 'queued' && row.status !== 'failed' && row.status !== 'expired')
        || !(row.kind === 'image' || row.kind === 'video' || row.kind === 'audio' || row.kind === 'file')) return null;
      // LineBridge：LINEJS 的 attachment.accountId 改由 options.accountId() 補上。
      const accountId = this.accountId();
      if (accountId === null) {
        this.reportFailure('account');
        return null;
      }
      const attachment: CollectorAttachment = { ...row, accountId };
      const source = this.messages.getExternalAttachmentSource(attachmentId);
      // A row that holds a preview keeps it. The collector reuses it when it finds no true original.
      // The preview file must exist on disk. Without it the collection runs again and restores the preview.
      const previewKind = source && source.sourceStatus === 'thumb_ready' && source.thumbnailRelativePath !== null
        && (source.sourceKind === 'original_preview' || source.sourceKind === 'thumbnail') ? source.sourceKind : null;
      const holdsPreview = previewKind !== null && await this.previewFileValid(source!.thumbnailRelativePath!, source!.thumbnailSha256, attachment.name);
      const existingPreview = holdsPreview && previewKind !== null ? { kind: previewKind } : null;
      let outcome;
      try {
        outcome = await cache.collector.collect(attachment, source?.originalCachePath ?? null, { ...(sweepIndex ? { sweepIndex } : {}), existingPreview });
      } catch (error) {
        if (error instanceof LocalCacheStoreError) await this.removeUnusedStoredCopy(attachmentId, error.stored.relativePath);
        if (!this.closed) this.reportFailure('store', error);
        return null;
      }
      // A run that sees the shutdown after its store call removes its copy and writes nothing.
      if (this.closed) {
        if (outcome.stored) await this.removeUnusedStoredCopy(attachmentId, outcome.stored.relativePath);
        if (outcome.preview) await this.removeUnusedPreviewCopy(attachmentId, outcome.preview.relativePath);
        return null;
      }
      // Reuse outcome: the source row keeps its preview. Nothing is stored, written or audited.
      if (outcome.code === 'LOCAL_CACHE_THUMB_READY' && outcome.preview === null && outcome.stored === null) return outcome.code;
      if (outcome.preview && (outcome.sourceKind === 'original_preview' || outcome.sourceKind === 'thumbnail')) {
        // A preview never changes the attachment row. Only the source row holds the preview file.
        let previewMarked = false;
        try {
          this.messages.markExternalAttachmentPreview({ attachmentId, sourceKind: outcome.sourceKind,
            relativePath: outcome.preview.relativePath, sha256: outcome.preview.sha256 });
          previewMarked = true;
        } catch (error) { this.reportFailure('persist', error); }
        if (!previewMarked) { await this.removeUnusedPreviewCopy(attachmentId, outcome.preview.relativePath); return null; }
      }
      if (outcome.stored) {
        let marked = false;
        try {
          marked = this.messages.markAttachmentRecoveredFromLocal({ attachmentId,
            relativePath: outcome.stored.relativePath, sha256: outcome.stored.sha256, sizeBytes: outcome.stored.sizeBytes });
        } catch { marked = false; }
        if (!marked) { await this.removeUnusedStoredCopy(attachmentId, outcome.stored.relativePath); return null; }
      }
      // The preview run wrote its source row already (`markExternalAttachmentPreview`).
      // A failure result never downgrades a row that holds a preview.
      if (!outcome.preview && !(holdsPreview && outcome.stored === null)) {
        try {
          this.messages.upsertExternalAttachmentSource({ attachmentId, originalCachePath: outcome.cachePath,
            sourceKind: outcome.sourceKind, sourceStatus: LOCAL_CACHE_SOURCE_STATUS[outcome.code],
            // The row listed a preview, but its file is gone and this run found nothing. The row must not keep the dead preview columns.
            ...(source?.sourceStatus === 'thumb_ready' && !holdsPreview && outcome.stored === null ? { clearPreview: true } : {}) });
        } catch (error) { this.reportFailure('persist', error); }
      }
      // 〔補強〕sweep lane 不逐筆記錄，結果併入該輪的 recordSweep。
      if (lane === 'priority') {
        try {
          cache.recordExtract?.({ code: outcome.code, sourceKind: outcome.sourceKind });
        } catch { /* An audit record must not change attachment handling. */ }
      }
      if (outcome.stored || outcome.preview) this.notifyChanged(attachmentId);
      return outcome.code;
    } catch (error) {
      this.reportFailure('execute', error);
      return null;
    }
  }

  /**
   * One sweep over every External Monitor attachment with status queued, failed or expired. It runs in the background, one row at a time.
   * It returns at once. A call during a sweep asks for one more sweep after the running one ends. `shutdown` stops the sweep.
   */
  startOfficialCacheSweep(): void {
    const cache = this.officialCache;
    if (!cache || this.closed) return;
    if (this.cacheSweep) {
      this.cacheSweepAgain = true;
      return;
    }
    this.cacheSweep = this.runOfficialCacheSweep(cache)
      .catch((error: unknown) => this.reportFailure('execute', error))
      .finally(() => {
        this.cacheSweep = null;
        if (this.cacheSweepAgain) {
          this.cacheSweepAgain = false;
          this.startOfficialCacheSweep();
        }
      });
  }

  private async runOfficialCacheSweep(cache: OfficialCacheCollection): Promise<void> {
    // The sweep lane holds one row at a time. Only its runs use this folder index. The index is dropped at the end.
    const sweepIndex = cache.collector.createSweepIndex();
    const summary: SweepSummary = { checked: 0, results: {}, stopped: false };
    let after: string | null = null;
    try {
      while (!this.closed) {
        const ids = this.messages.listExternalCacheSweepCandidates(after, SWEEP_PAGE_SIZE);
        if (ids.length === 0) return;
        for (const id of ids) {
          if (this.closed) return;
          const code = await this.enqueueCacheJob(id, 'sweep', sweepIndex);
          summary.checked++;
          const key = code ?? 'none';
          summary.results[key] = (summary.results[key] ?? 0) + 1;
          // 〔補強〕每查一筆讓主程式先處理其他工作（讀取程式的請求、畫面），再查下一筆。
          await yieldToEventLoop();
        }
        after = ids[ids.length - 1]!;
      }
    } finally {
      summary.stopped = this.closed;
      if (summary.checked > 0) {
        try { cache.recordSweep?.(summary); } catch { /* A summary record must not change attachment handling. */ }
      }
    }
  }

  private reportFailure(stage: AttachmentCollectorStage | 'account', error?: unknown): void {
    const code: AttachmentCollectorErrorCode = stage === 'account' ? 'attachment_account_unavailable' : `attachment_${stage}_failed`;
    try { this.onError?.({ code, cause: error === undefined ? null : lowerCode(error) }); } catch { /* Diagnostics never change attachment state. */ }
  }

  private notifyChanged(attachmentId: string): void {
    if (this.closed) return;
    try { void Promise.resolve(this.onChanged?.(attachmentId)).catch(() => undefined); } catch { /* State publication must not affect attachment durability. */ }
  }

  private async removeStoredCopy(relativePath: string): Promise<void> {
    if (!this.root || relativePath.startsWith('/') || relativePath.split('/').some((part) => !part || part === '..' || part === '.')) return;
    try { await rm(resolve(this.root, ...relativePath.split('/')), { force: true }); } catch { /* A partial copy that stays is only unused bytes. */ }
  }

  async shutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    // Both cache lanes are emptied: a waiting job resolves with null. The sweep loop stops at its next check.
    // The active cache run ends before shutdown returns. The wait is limited to 30 s, so a hung disk cannot block the close.
    for (const lane of [this.priorityLane, this.sweepLane]) {
      for (const job of lane.splice(0)) {
        this.cacheJobs.delete(job.attachmentId);
        job.resolve(null);
      }
    }
    const cacheDrain = Promise.allSettled([...(this.cacheWorker ? [this.cacheWorker] : []), ...(this.cacheSweep ? [this.cacheSweep] : [])]).then(() => undefined);
    let cacheTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([cacheDrain, new Promise<void>((resolve) => { cacheTimer = setTimeout(resolve, CACHE_DRAIN_TIMEOUT_MS); })]);
    } finally { if (cacheTimer) clearTimeout(cacheTimer); }
  }

  async resolveReadyPath(attachmentId: string): Promise<string | null> {
    if (!this.root) throw new Error('Managed attachment root is not configured');
    const item = this.messages.getAttachment(attachmentId);
    if (!item || item.status !== 'ready' || !item.relativePath || item.relativePath.includes('\\')
      || item.relativePath.startsWith('/') || item.relativePath.split('/').some((part) => !part || part === '..' || part === '.')) return null;
    const root = await realpath(this.root);
    const target = await realpath(resolve(root, ...item.relativePath.split('/')));
    const rel = relative(root, target);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    return target;
  }
}
