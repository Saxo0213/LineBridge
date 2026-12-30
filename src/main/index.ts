import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, protocol, Tray, nativeImage, screen, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ACCOUNT_FOLDER, ensureAccountDirs, ensureAppDirs, LEGACY_DATA_ITEMS, resolveAppPaths, type AppPaths } from './paths.js';
import { accountKey, applyDecision, decideAccount, INITIAL_SEND_GUARD, listAccountFolders, moveLegacyData, nextSendGuard, readRegistry,
  writeRegistry, type AccountRegistry } from './accounts/index.js';
import { clearDataItems, clearDataRelaunchArgs, consumeClearDataRequest, writeClearDataRequest } from './data-reset.js';
import { createSendGlow } from './send-glow.js';
import { createLogger } from './logger.js';
import { DEFAULT_MCP_PORT, MIN_WINDOW_WIDTH, openingBounds, readSettings, writeSettings, type AppSettings } from './app-settings.js';
import { detectLocale, t, type Locale } from '../shared/i18n/index.js';
import { INITIAL_SYNC_SNAPSHOT, reduceSyncSnapshot } from '../shared/dashboard-sync.js';
import { ATTACHMENT_SCHEME, type DashboardSyncSnapshot, type UpdateStatus } from '../shared/ipc-contract.js';
import { AgentEventRepository, AgentRegistrationRepository, AttachmentRepository, CallRepository, DashboardRepository, ExternalMonitorRepository, MessageQueryRepository, MetaRepository, migrate,
  openDatabase, PendingSendRepository, PermissionRepository, SendLogRepository, SETTINGS_KEYS, SettingsRepository, ViewerRepository,
  type DatabaseSync, type PreviewLabels } from './db/index.js';
import { AgentConfigSchema, agentWantsEvent, AgentRunner, bearerToken, checkAcpBotPaths, hashAgentToken, identifyAgent, issueAgentToken,
  LAUNCHED_AGENT_ID, MessageTrigger, parseAgentConfigText, PermissionQuestions, RegistrationRequests, testAgent } from './agent/index.js';
import { CallStreamServer, CallWatcher, createMediaClient, pickCallChat, type CallState, type CallStatePort, type MediaClient, type MediaStream } from './call/index.js';
import { ATTACHMENT_SCHEME_PRIVILEGES, createAttachmentProtocolHandler, createDashboardIpcHandlers, createDataIpcHandlers,
  createUpdateIpcHandlers, createViewerIpcHandlers, forwardDashboardEvents, registerDashboardIpc, registerDataIpc, registerUpdateIpc,
  createAgentIpcHandlers, registerAgentIpc, type AgentIpcDeps,
  registerViewerIpc, resolveAttachmentPath, type DashboardStore } from './ipc/index.js';
import { checkForUpdate } from './update/index.js';
import { createEventBus, type EventBus } from './events/index.js';
import { beginExternalImport, createExternalMonitorRuntime, createJsOfficialSnapshotImporter, externalMonitorBootstrapReason,
  mainExternalSourceProbeAdmission, OfficialBuildTrustService, startOfficialLineSync, type ExternalMonitorRuntime,
  type OfficialSnapshotImporter, AttachmentCollector, createBridgeAttachmentStore, createWindowsAttachmentBroker, defaultOfficialCacheRoot,
  DpapiUserSecretBackend, OfficialCacheCollector, OfficialThumbKeyProbe, OfficialThumbKeyService, SyncSupervisor,
  runObservationCompaction } from './bridge/index.js';
import { homedir } from 'node:os';
import { createCallTools, createDeleteApprovalGate, createDeleteMessageTool, createFindChatWindowTool, createRegistrationTool, createReadTools,
  createSendApprovalGate, createSendToTargetTool, createToolRegistry, DELETE_MESSAGE_DEFINITION, McpDispatcher,
  McpHttpServer, McpLocalClients, resolveStdioBridgePath, type DeleteLookupCode, type DeleteMessageInput, type DeleteTargetInfo, type McpApprovalGate,
  type McpTool } from './mcp/index.js';
import { approvalLogState, checkSendFile, createSendLogger, createSendQueue, SlidingWindowRateLimiter, type SendLogger } from './system/index.js';
import { callVisible, createApprovalBroker, createPermissionGuard, createSendRecheck, decideCallAction, isVisible, targetFromArguments,
  type ApprovalBroker,
  type PermissionGuardConfig, type PermissionStore, type PermissionToolCall, type ResolvedTargets } from './permissions/index.js';
import { collectPlainTexts, createCallControl, createChatWindowFinder, createDeleteAction, deleteNeighborNames, listedMessageNames,
  createFileDialogSender, createImagePaster, createLanguageCheck, createResultChecker, createSendAction,
  createLineWindowReader, createStateChecker, createUiaClient,
  previewExpectation, recentTextMessages, type ChatContentExpectation, type ExpectedMessage, type ListedMessage, type StoredMessage } from './uia/index.js';
import type { McpMessageRecord } from '../shared/mcp-schemas.js';
import type { ChatType } from '../shared/contracts/account.js';

/** F1 同步的設定值（ARCHITECTURE〈模組化介面〉：數字由組裝點提供，元件不寫死）。 */
const SYNC_CONFIG = {
  /** 讀取官方 LINE 目前登入帳號的期限。要掃 LINE 程式的記憶體找金鑰，LINE 開久了會超過 1 分鐘（〔補強〕）。 */
  identityTimeoutMs: 600_000,
  /** 〔補強〕背景整理舊觀察列：一頁 200 列，每頁之間暫停 50 毫秒。 */
  compactionPageSize: 200,
  compactionPauseMs: 50,
  /** 自動重試：第一次等 30 秒，每次加倍，最長 10 分鐘（LINEJS MONITOR_RETRY_INITIAL_MS／MONITOR_RETRY_MAX_MS）。 */
  retryInitialMs: 30_000,
  retryMaxMs: 600_000,
  /** 同步狀態的分類（F1〈錯誤處理〉）：bridge 的下層代碼。 */
  classification: {
    /** 官方 DB 結構變更（build-trust-session.ts SCHEMA_FAILURE_CODES 加上 mid_or_schema_mismatch）：停止同步。 */
    schemaChangedDetails: new Set(['source_schema_unsupported', 'snapshot_database_header_invalid', 'mid_or_schema_mismatch']),
    /** 官方 LINE 沒有執行。 */
    lineNotRunningDetails: new Set(['process_missing']),
  },
  /** 同步失敗時的本機診斷檔名（只含代碼，LINEJS 放在 userData）。 */
  diagnosticFile: 'external-monitor-failure.json',
} as const;

/** T8.3 新版提示的設定值（SPEC〈發佈方式〉：發佈資料夾與版本檔）。 */
const UPDATE_CONFIG = {
  folder: 'X:\\0000_ArchApp\\LineBridge-S',
  manifestName: 'latest.json',
  /** 發佈資料夾可能在沒有連上的網路磁碟：超過期限就當成沒有新版本。 */
  timeoutMs: 10_000,
  maxBytes: 4096,
} as const;

/**
 * F4 MCP server 的設定值（T3.1）。port 來自 settings.mcpPort；timeout、body 上限、socket 上限沿用照搬的 LINEJS 常數。
 * log 代碼：mcp_start_failed（啟動失敗且沒有 errno 代碼）、mcp_transport_failed（傳輸層例外，http-server 的 onDiagnostic）。
 */
const MCP_CONFIG = {
  /** 全域 rate limit：每分鐘 60 次（F4〈送出規則〉）。 */
  rateLimit: { limit: 60, windowMs: 60_000 },
  /** initialize 回傳的 protocol 版本（LINEJS 外部路徑的值）。 */
  protocolVersion: '2024-11-05',
  serverName: 'linebridge',
  /** 使用長 timeout（605 秒）的工具；其他 request 5 秒（F4〈Transport〉）。和 stdio bridge 的 LONG_TOOL_NAMES 相同。 */
  // F9：request_agent_registration 等使用者確認（60 秒）；find_chat_window 與通話工具操作 LINE 介面，常超過 5 秒。
  sendToolNames: ['send_to_target', 'delete_message', 'request_agent_registration', 'find_chat_window',
    'get_call_state', 'answer_call', 'decline_call', 'hang_up', 'set_camera'],
} as const;

/** T3.2 權限判斷的設定（F5、F4〈送出規則〉）。工具 → 動作；沒列出的工具一律拒絕。 */
const PERMISSION_CONFIG: PermissionGuardConfig = {
  // 社群與分串跟其他聊天室一樣，由 hidden/read/confirm/auto 與全域停送決定是否可發送。
  unsendableChatTypes: [],
  // F3〈刪除訊息〉：只有社群的「全員」刪除會從所有成員端刪除。
  deletableChatTypes: ['community'],
  toolActions: {
    list_targets: 'read', query_target_messages: 'read', query_target_messages_by_time: 'read',
    list_active_chats: 'read', read_message_attachment: 'read',
    find_chat_window: 'find_window', send_to_target: 'send', delete_message: 'delete',
    // F9：參數沒有聊天室，dispatcher 當成 read；通話權限在工具的 authorize（permissions/call-policy.ts）判斷。
    get_call_state: 'read', answer_call: 'read', decline_call: 'read', hang_up: 'read', set_camera: 'read', open_call_stream: 'read',
    // F9：登記要使用者在儀表板確認，工具本身不讀聊天內容。
    request_agent_registration: 'read',
  },
};

/** F9 通話的設定值。 */
const CALL_CONFIG = {
  streamPort: 38572,
  // 每次讀取啟動一次 LineUia（含聊天清單快照），2 秒一次。
  watchIntervalMs: 2_000,
  readTimeoutMs: 8_000,
  // 群組加入最長：開聊天室、加入、確認、等通話視窗（約 20 秒）。
  actionTimeoutMs: 30_000,
  // 同名聊天室用通話事件分辨時，事件要在這段時間內。
  callEventWindowMs: 10 * 60_000,
  // F9〈媒體裝置〉：LineMedia.exe 錄裝置 A、擷取 LINE 通話視窗（F9〈LINE 通話視窗〉的通話中視窗）。
  mediaExeName: 'LineMedia.exe',
  mediaProcessName: 'LineCall',
  mediaWindowClasses: ['VoiceCallWindow', 'GroupCallWindow', 'VideoCallWindow_QMLTYPE_75'],
  // 設定頁「測試」：錄 3 秒。
  mediaLevelMs: 3_000,
} as const;

/**
 * 找窗的搜尋可能等候搜尋框、結果列與開啟後標題；單次 UIA 請求要涵蓋整段操作。
 */
const UIA_CONFIG = {
  exeName: 'LineUia.exe',
  whitelistName: 'uia-whitelist.json',
  requestTimeoutMs: 25_000,
  chatWindow: {
    openTimeoutMs: 10_000,
    pollMs: 250,
    /** 開啟後讀訊息清單最後幾項（F3〈同名聊天室〉第 3 項）。 */
    verifyItemCount: 30,
    /** LINE 26.6 的顯示格式（research-uia-text-accuracy.md）；LINE 改版時和 uia-whitelist.json 一起更新。 */
    format: {
      separator: ', ',
      unreadCount: /^\d+$/,
      memberCount: /^\d+人$/,
      dateLabel: /^(\d{4})年(\d{1,2})月(\d{1,2})日$/,
      am: '上午',
      pm: '下午',
      read: '已讀',
      reply: '{sender}回覆{quotedSender}的訊息。{quotedSender}的原始訊息：{quotedText}。回覆內容：{text}。',
    },
  },
  /** 預期值從每個同名聊天室最新幾則非系統訊息取得；開啟後比對目標聊天室最新幾則純文字訊息。 */
  expectationScanLimit: 20,
  recentTextMessages: 5,
  /** 其他同名聊天室的純文字訊息分頁讀取：每頁幾列、最多幾頁。 */
  plainTextPageSize: 100,
  plainTextMaxPages: 20,
  /** 聊天室類型 → LINE 清單上的群組標記（isGroup）。沒列出的類型（room、community、thread）未實測，不用來排除候選。 */
  listGroupFlag: { direct: false, group: true } as Readonly<Record<string, boolean>>,
} as const;

/**
 * T5.3～T5.5 送出的設定（F3〈送文字的元件〉、F4〈送出規則〉、F5〈規則〉）。send_to_target 走 605 秒的送出 timeout（F4〈Transport〉），
 * 所以送出用的 LineUia 呼叫期限放寬到 15 秒（結果檢查最多輪詢 5 秒，再觀察 1.5 秒）。
 */
const SEND_CONFIG = {
  /** 2026-12-09：填字前最多等使用者閒置 10 秒，期限從 15 秒放寬到 30 秒。 */
  uiaRequestTimeoutMs: 30_000,
  /** 每項之間隨機 1–5 秒；一項 failed 或 unknown 後同一批其餘 skipped。 */
  queue: { minIntervalMs: 1_000, maxIntervalMs: 5_000, skipAfterFailure: true },
  /** confirm 等級等待核准的上限（F5：600 秒）。 */
  approvalTimeoutMs: 600_000,
  /** 不打擾使用者：使用者閒置 1.5 秒才動 LINE，最多等 10 秒，等不到回 failed（send_action_user_busy）。 */
  sendAction: { fillTimeoutMs: 1_500, fillPollMs: 100, idleMs: 1_500, idleWaitMs: 10_000 },
  resultCheck: { timeoutMs: 5_000, pollMs: 250, settleMs: 1_500 },
  /**
   * T6.3 圖片、檔案。超過上限的檔案約 7–10 秒才跳提示視窗（T6.2），所以檔案要觀察 12 秒沒有提示才算 sent；
   * 這些指令比文字久，用另一個逾時較長的 LineUia 呼叫（逾時會結束程序，剪貼簿就來不及還原）。
   */
  mediaRequestTimeoutMs: 40_000,
  imagePaste: { timeoutMs: 3_000, pollMs: 100, idleMs: 1_500, idleWaitMs: 10_000 },
  fileDialog: { dialogTimeoutMs: 5_000, pollMs: 50 },
  /** F3〈刪除訊息〉：畫面上沒有目標時用聊天室搜尋，搜尋字取訊息第一行最多 100 字；讀 DB 找 messageId 最多 10 頁、每頁 100 則。 */
  deleteAction: { maxQueryChars: 100 },
  /** 搜尋（最多逐筆看 20 筆結果）加上選單、對話框約 20～30 秒。 */
  deleteRequestTimeoutMs: 60_000,
  deleteLookup: { pageSize: 100, maxPages: 10 },
  /** 送出中的光暈：每隔這麼久重新讀 LINE 視窗位置。 */
  glowPollMs: 1_000,
  mediaResultCheck: { timeoutMs: 15_000, pollMs: 250, settleMs: 1_500, imageAlertWatchMs: 3_000, fileAlertWatchMs: 12_000 },
} as const;

/** T5.4 核准元件；儀表板（T4.5）的核准、拒絕卡片呼叫它的 approve、reject。DB 開啟失敗時為 null。 */
export let approvalBroker: ApprovalBroker | null = null;

const outDir = fileURLToPath(new URL('..', import.meta.url));

// 所有資料都放在 %LOCALAPPDATA%\LineBridge，程式資料夾不寫入任何東西（SPEC §4）。
// M12：資料庫與附件放在帳號資料夾（accounts\<資料夾>），讀過對照表之後才決定，見下方 paths。
const basePaths = resolveAppPaths(process.env['LOCALAPPDATA']);
// setPath 要求資料夾已存在；單一執行個體鎖依 userData 決定，所以先設定 userData 再取得鎖。
mkdirSync(basePaths.electronDir, { recursive: true });
app.setPath('userData', basePaths.electronDir);
const hasInstanceLock = app.requestSingleInstanceLock();
// 沒有取得鎖：已有另一個程序（second-instance 會打開它的視窗）。立即結束，不建立資料目錄、不讀設定、不開 log 與 DB
// （T4.4 審查第 2 輪 P1：另一個程序可能正在清除資料）。process.exit 是同步的，後面的程式不會執行。
if (!hasInstanceLock) process.exit(0);
// T4.4「清除所有資料」的第 2 段：上一次結束前已停止 MCP 與 bridge、關閉 DB。取得單一執行個體鎖之後才刪除
// （審查第 1 輪 P1：其他程序不會同時開啟資料目錄），而且在建立資料目錄、開啟 log 與 DB 之前。
const clearOutcome = consumeClearDataRequest(basePaths, process.argv);
ensureAppDirs(basePaths);
const logger = createLogger(basePaths.logsDir);
if (clearOutcome.kind === 'cleared') logger.info('data', 'cleared');
else if (clearOutcome.kind === 'failed') logger.warn('data', 'clear failed', { code: clearOutcome.code, cause: clearOutcome.cause });
const accountSetup = prepareAccountFolder(basePaths);
/** M12：目前帳號的對照表；帳號綁定或改變時更新。 */
let accountRegistry: AccountRegistry = accountSetup.registry;
const paths = resolveAppPaths(process.env['LOCALAPPDATA'], accountRegistry.active);
ensureAccountDirs(paths);
let settings: AppSettings = readSettings(paths.settingsFile);

let database: DatabaseSync | null = null;
let officialSync: ExternalMonitorRuntime | null = null;
/** T2.5 自動重試與同步狀態。 */
let syncSupervisor: SyncSupervisor | null = null;
/** 同步的啟動工作（建立 importer、讀取帳號）；結束時中止並等它結束，再停止同步與關閉 DB（M2 里程碑審查）。 */
let syncStarting: Promise<void> | null = null;
const syncStartAbort = new AbortController();
/** T2.4 附件收集與縮圖金鑰探測；結束時在 DB 關閉前停止。 */
let attachments: AttachmentCollector | null = null;
const thumbProbeAbort = new AbortController();
let stopThumbProbe: (() => void) | null = null;
/** 〔補強〕背景整理舊觀察列；結束時在 DB 關閉前停止並等它結束。 */
const compactionAbort = new AbortController();
let compaction: Promise<void> | null = null;
/** T3.1 MCP HTTP server；結束時在 DB 關閉前停止。 */
let mcpServer: McpHttpServer | null = null;
/** F9 agent 觸發器（DB 開啟後建立）。 */
let agentRunner: AgentRunner | null = null;
let messageTrigger: MessageTrigger | null = null;
/** F9 agent 的工具詢問（儀表板確認／取消）。 */
const permissionQuestions = new PermissionQuestions();
/** F9 外部 agent 用 MCP 要求登記（儀表板確認／取消；和工具詢問共用卡片清單）。 */
const registrationRequests = new RegistrationRequests();
/** 工具詢問卡片的類別：登記要求用這個值，卡片另外顯示 LINE 帳號。 */
const REGISTRATION_QUESTION_KIND = 'registration';
/** F9 agent 登記：LineBridge 啟動的 agent 這次執行的 token（不存檔；格式同登記的 token，只對目前帳號有效）。 */
const launchedAgentToken = issueAgentToken(accountRegistry.active);

/** 目前 LINE 帳號的帳號鍵（accounts.json 對照表裡對到目前資料夾的那一個）；帳號還沒確認時為 null。 */
function currentAccountKey(): string | null {
  if (!accountVerified) return null;
  const entry = Object.entries(accountRegistry.accounts).find(([, folder]) => folder === accountRegistry.active);
  return entry?.[0] ?? null;
}
/** F9 通話：來電偵測與串流接口（MCP 啟動時建立）。 */
let callWatcher: CallWatcher | null = null;
let callStream: CallStreamServer | null = null;

/**
 * T3.4：寫入 Claude（stdio bridge，用 node 執行）與 Codex（HTTP）的 MCP 設定。
 * 設定檔路徑：Claude Code 的使用者設定 %USERPROFILE%\.claude.json；Codex 的 %CODEX_HOME%\config.toml（沒有設定時 %USERPROFILE%\.codex，同 LINEJS）。
 * port 取自執行中 server 的 status()（預設 port 被占用時是隨機 port），不寫死。
 * F6〈變更確認〉：儀表板先呼叫 previewConnect 顯示確認視窗，使用者確認後才呼叫 applyConnect（T4.4 的 mcpClient:* IPC）。
 */
const userProfile = process.env['USERPROFILE'] ?? homedir();
export const mcpLocalClients = new McpLocalClients({
  claudeConfigPath: join(userProfile, '.claude.json'),
  codexConfigPath: join(process.env['CODEX_HOME'] ?? join(userProfile, '.codex'), 'config.toml'),
  nodeCommand: 'node',
  bridgePath: resolveStdioBridgePath(app.getAppPath(), app.isPackaged),
  getPort: () => mcpServer?.status().port ?? null,
});
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** 目前的介面語言（F7）。app ready 後由 resolveLocale 決定，T8.1 切換語言時更新。 */
let currentLocale: Locale = settings.locale ?? 'zh-TW';

/** F8 檢視器聊天室清單與回覆摘要的文字，跟隨介面語言（F7）。 */
function previewLabels(locale: Locale): PreviewLabels {
  return {
    image: t(locale, 'viewer.image'), video: t(locale, 'viewer.video'), audio: t(locale, 'viewer.audio'), file: t(locale, 'viewer.file'),
    sticker: t(locale, 'viewer.sticker'), queued: t(locale, 'viewer.queued'), downloading: t(locale, 'viewer.downloading'),
    failed: t(locale, 'viewer.downloadFailed'), expired: t(locale, 'viewer.expired'), call: t(locale, 'viewer.call'), gift: t(locale, 'viewer.gift'),
    postNotification: t(locale, 'viewer.postNotification'), chatEvent: t(locale, 'viewer.chatEvent'),
    postNote: t(locale, 'viewer.postNoteNotification'), postAlbum: t(locale, 'viewer.postAlbumNotification'),
    systemMessage: t(locale, 'viewer.systemMessage'), unsent: t(locale, 'viewer.unsentMessage'), deleted: t(locale, 'viewer.deletedMessage'),
    rich: t(locale, 'viewer.richMessage'), contact: t(locale, 'viewer.lineContact'), location: t(locale, 'viewer.location'),
    unsupported: t(locale, 'viewer.unsupportedMessage'), messageContent: t(locale, 'viewer.messageContent'),
    withStatus: (name, status) => t(locale, 'viewer.previewWithStatus', { arg0: name, arg1: status }),
  };
}

/**
 * T4.1：main 的單一 event bus（ARCHITECTURE〈模組依賴方向〉）。同步狀態、每輪監控、待核准送出、send_log 都從這裡發出，
 * ipc 的 forwardDashboardEvents 轉給儀表板視窗。訂閱者例外只記事件類型。
 */
const eventBus: EventBus = createEventBus({ onListenerError: ({ code, type, cause }) => logger.warn('events', 'failed', { code, type, cause }) });

/** T4.3：同步事件的序號（renderer 依它判斷事件與快照的新舊）。 */
let syncSeq = 0;
const nextSyncSeq = (): number => ++syncSeq;
/** T4.3：同步狀態的最新值（視窗開啟時由 dashboard:getSyncSnapshot 讀取）。同步開始前就訂閱。 */
let syncSnapshot: DashboardSyncSnapshot = INITIAL_SYNC_SNAPSHOT;
eventBus.subscribe((event) => { syncSnapshot = reduceSyncSnapshot(syncSnapshot, event); });
/** T4.3：同一個階段裡的匯入進度事件最多每隔這麼久發一次（階段改變時立即發）。 */
const SYNC_PROGRESS_EVENT_INTERVAL_MS = 500;

/** 打包後圖示在 resources\icons（electron-builder extraResources）；開發時在專案的 resources/icons。 */
const iconsDir = app.isPackaged ? join(process.resourcesPath, 'icons') : join(app.getAppPath(), 'resources', 'icons');

function createTrayIcon(): Electron.NativeImage {
  // 16px 為基準，32px 給 200% 縮放。
  const icon = nativeImage.createFromPath(join(iconsDir, 'tray-16.png'));
  icon.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(join(iconsDir, 'tray-32.png')).toPNG() });
  return icon;
}

function persistSettings(next: AppSettings): void {
  settings = next;
  try {
    writeSettings(paths.settingsFile, settings);
  } catch (err) {
    logger.warn('settings', 'write failed', { code: (err as NodeJS.ErrnoException).code ?? null });
  }
}

function saveWindowBounds(win: BrowserWindow): void {
  persistSettings({ ...settings, window: win.getNormalBounds() });
}

/** 第一次啟動時依 Windows UI 語言決定介面語言，之後沿用 settings 的值（F7）。 */
function resolveLocale(): Locale {
  if (settings.locale) return settings.locale;
  const locale = detectLocale(app.getPreferredSystemLanguages());
  persistSettings({ ...settings, locale });
  logger.info('i18n', 'locale detected', { locale });
  return locale;
}

function createWindow(locale: Locale): BrowserWindow {
  // 記錄的位置不在任何螢幕的工作區內時改用預設位置；寬度小於 800 時以 800 開啟（F6〈形式〉）。
  const win = new BrowserWindow({
    ...openingBounds(settings.window, screen.getAllDisplays().map((d) => d.workArea)),
    minWidth: MIN_WINDOW_WIDTH,
    show: false,
    title: t(locale, 'app.name'),
    icon: join(iconsDir, 'icon.ico'),
    webPreferences: {
      preload: join(outDir, 'preload', 'index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // F6〈形式〉：主視窗不顯示選單列（File、Edit、View、Window），按 Alt 也不出現。系統匣選單是另一個 Menu，不受影響。
  // Windows 上輸入框的 Ctrl+C／V／A 由 Chromium 處理，不靠選單列的 Edit 角色。
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  // F8〈安全〉：視窗只顯示自己的頁面；訊息裡的連結不能讓視窗導向別處或開新視窗。
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // 移動或縮放後就記錄位置，程式被強制結束時也不會遺失。
  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowBounds(win), 500);
  };
  win.on('move', scheduleSave);
  win.on('resize', scheduleSave);

  // 關閉視窗時縮到系統匣，程式不結束（F6〈形式〉）。
  win.on('close', (event) => {
    saveWindowBounds(win);
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });

  loadPage(win, locale);
  return win;
}

/** 載入畫面；介面語言用 query 傳給 renderer（F7）。 */
function loadPage(win: BrowserWindow, locale: Locale): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    const url = new URL(devUrl);
    url.searchParams.set('locale', locale);
    void win.loadURL(url.toString());
  } else {
    void win.loadFile(join(outDir, 'renderer', 'index.html'), { query: { locale } });
  }
}

/**
 * T8.1 變更介面語言（F7）：先寫入 settings（失敗時拋出，不改任何東西），再更新視窗標題、重新載入畫面、
 * 重建系統匣選單；之後的通知與 MCP 錯誤說明也用新的語言。
 */
function applyLocale(locale: Locale): void {
  const next: AppSettings = { ...settings, locale };
  writeSettings(paths.settingsFile, next);
  settings = next;
  currentLocale = locale;
  logger.info('i18n', 'locale changed', { locale });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setTitle(t(locale, 'app.name'));
    // IPC 回覆之後才重新載入，renderer 收得到結果。
    const win = mainWindow;
    setImmediate(() => { if (!win.isDestroyed()) loadPage(win, locale); });
  }
  if (tray) {
    tray.setToolTip(t(locale, 'app.name'));
    tray.setContextMenu(trayMenu(locale));
  }
}

function showWindow(): void {
  // 0.1.24（測試電腦實測）：結束流程中（視窗已關閉、還在等同步與附件停止）再開一次程式，second-instance 會呼叫這裡；
  // 視窗已銷毀時呼叫 isMinimized 會拋 TypeError 讓主程序崩潰。結束中就不處理；不是結束中而視窗不見了就重建。
  if (quitting) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (!app.isReady()) return;
    mainWindow = createWindow(currentLocale);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/**
 * T4.5 待確認送出的 Windows 通知（F6）。只寫聊天室名稱，不寫送出內容；名稱是空字串時用不含名稱的文字。
 * 不支援通知時略過（畫面的卡片仍會出現）。
 */
function showPendingNotification(locale: Locale, chatTitle: string): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: t(locale, 'notify.pendingTitle'),
    body: chatTitle ? t(locale, 'notify.pendingBody', { arg0: chatTitle }) : t(locale, 'notify.pendingBodyNoTitle'),
  });
  notification.on('click', showWindow);
  notification.show();
}

function createTray(locale: Locale): Tray {
  const trayIcon = new Tray(createTrayIcon());
  trayIcon.setToolTip(t(locale, 'app.name'));
  trayIcon.setContextMenu(trayMenu(locale));
  trayIcon.on('click', showWindow);
  return trayIcon;
}

function trayMenu(locale: Locale): Electron.Menu {
  return Menu.buildFromTemplate([
    { label: t(locale, 'tray.open'), click: showWindow },
    { type: 'separator' },
    {
      label: t(locale, 'tray.quit'),
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}

/**
 * M12 啟動時決定帳號資料夾：
 * 1. 讀 accounts.json；不存在時用 a1；格式不對時也用 a1（不覆寫原檔，下一次帳號綁定時才寫入新的對照表）。
 * 2. 資料目錄最上層還有 0.1.21 以前的資料庫或附件：一律搬進 a1（只搬不刪，目的地已有就不搬）。
 *    舊資料屬於升級前的帳號，也就是 a1；不搬進目前的資料夾（目前可能是剛建立、屬於另一個帳號的資料夾）。
 * 3. 目前是 a1、舊資料庫搬不動（a1 也沒有資料庫）：不開資料庫（blocked），避免在 a1 建立空的資料庫、和舊資料分家。
 */
function prepareAccountFolder(base: AppPaths): { registry: AccountRegistry; blocked: boolean } {
  const read = readRegistry(base.accountsFile);
  if (!read.ok) logger.warn('accounts', 'registry unreadable', { code: read.code });
  const existing = read.ok ? read.registry : null;
  const registry: AccountRegistry = existing ?? { active: DEFAULT_ACCOUNT_FOLDER, accounts: {} };
  const legacyDir = join(base.accountsDir, DEFAULT_ACCOUNT_FOLDER);
  const moved = moveLegacyData(base.dataDir, legacyDir, LEGACY_DATA_ITEMS);
  if (moved.moved.length > 0) logger.info('accounts', 'legacy moved', { folder: DEFAULT_ACCOUNT_FOLDER, items: moved.moved.join(',') });
  for (const failure of moved.failed) logger.warn('accounts', 'legacy move failed', { item: failure.item, code: failure.code });
  const blocked = registry.active === DEFAULT_ACCOUNT_FOLDER && existsSync(join(base.dataDir, 'linebridge.db'))
    && !existsSync(join(legacyDir, 'linebridge.db'));
  if (read.ok && existing === null && !blocked) {
    try {
      writeRegistry(base.accountsFile, registry);
    } catch {
      logger.warn('accounts', 'registry write failed', { code: 'account_registry_write_failed' });
    }
  }
  return { registry, blocked };
}

/**
 * M12：同步讀到官方 LINE 帳號後呼叫（sync-start.ts 的 checkAccount）。
 * 目前資料夾還沒綁定帳號 → 綁定；是別的帳號 → 對照表改成那個帳號的資料夾（沒有就用新資料夾），回 'changed'。
 * log 只記資料夾名稱，不記 MID 或帳號鍵。
 */
function checkOfficialAccount(mid: string, meta: MetaRepository): 'ok' | 'changed' {
  const key = accountKey(mid);
  const boundMid = meta.getSelectedExternalSource()?.ownMid ?? null;
  const decision = decideAccount(accountRegistry, key, boundMid ? accountKey(boundMid) : null, listAccountFolders(paths.accountsDir));
  accountVerified = decision.action !== 'switch';
  if (!accountVerified) logger.info('accounts', 'send blocked', { reason: 'account_changed' });
  if (decision.action === 'ok') return 'ok';
  const next = applyDecision(accountRegistry, key, decision);
  try {
    writeRegistry(paths.accountsFile, next);
    accountRegistry = next;
  } catch {
    logger.warn('accounts', 'registry write failed', { code: 'account_registry_write_failed' });
  }
  if (decision.action === 'bind') {
    logger.info('accounts', 'bound', { folder: next.active });
    return 'ok';
  }
  logger.warn('accounts', 'changed', { from: paths.database.split(/[\\/]/).at(-2) ?? null, folder: decision.folder, created: decision.created });
  void promptAccountChanged();
  return 'changed';
}

let accountChangePrompted = false;
/**
 * M12：電腦版 LINE 的帳號已確認和目前資料夾相同時才允許送出。
 * checkOfficialAccount 回 ok 或同步進入 monitoring 時設為 true；同步離開監控（重試、停止、結構變更）時設為 false。
 */
let accountVerified = INITIAL_SEND_GUARD.verified;
/** 這次離開監控後已經重讀過帳號（accounts/send-guard.ts）。 */
let accountRecheckUsed = INITIAL_SEND_GUARD.recheckUsed;

/**
 * M12：官方 LINE 換了帳號。先停止 MCP（不再讀舊帳號的資料、也不會送到錯的聊天室），
 * 再顯示確認視窗：確認 → 重新啟動，改開新帳號的資料夾；取消 → 保持停止，直到使用者自己重新啟動。
 */
async function promptAccountChanged(): Promise<void> {
  if (accountChangePrompted) return;
  accountChangePrompted = true;
  const server = mcpServer;
  mcpServer = null;
  await (server?.shutdown() ?? Promise.resolve()).catch(() => undefined);
  logger.info('mcp', 'stopped', { reason: 'account_changed' });
  showWindow();
  const options = {
    type: 'warning' as const,
    buttons: [t(currentLocale, 'account.changed.confirm'), t(currentLocale, 'account.changed.cancel')],
    defaultId: 0,
    cancelId: 1,
    title: t(currentLocale, 'account.changed.title'),
    message: t(currentLocale, 'account.changed.message'),
    detail: t(currentLocale, 'account.changed.detail'),
  };
  const result = mainWindow && !mainWindow.isDestroyed() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
  logger.info('accounts', 'change prompt', { decision: result.response === 0 ? 'restart' : 'cancel' });
  if (result.response !== 0) return;
  app.relaunch();
  setImmediate(() => {
    quitting = true;
    app.quit();
  });
}

/** 開啟目前帳號資料夾的 linebridge.db 並執行尚未套用的 migration（F2）。失敗時只記錄錯誤碼，不記錄內容。 */
function openAppDatabase(): DatabaseSync | null {
  if (accountSetup.blocked) {
    logger.error('db', 'open failed', { code: 'account_migrate_failed' });
    return null;
  }
  let db: DatabaseSync | null = null;
  try {
    db = openDatabase(paths.database);
    const result = migrate(db);
    logger.info('db', 'ready', { from: result.from, to: result.to, applied: result.applied.join(',') });
    return db;
  } catch (err) {
    logger.error('db', 'open failed', { code: syncLogCode((err as NodeJS.ErrnoException).code ?? (err as Error).message, 'db_open_failed') });
    db?.close();
    return null;
  }
}

/**
 * log 只記代碼（ARCHITECTURE〈錯誤代碼〉）：`code` 或 `code:phase:detail` 形式（大小寫英數與底線）才保留，其他（自由文字）換成 fallback。
 * 代碼清單：sync_import_failed（匯入失敗，但下層沒有給代碼）、sync_start_failed（同步啟動拋錯，沒有代碼）、
 * db_open_failed（開 DB 或 migration 失敗，沒有代碼）。
 */
function syncLogCode<T extends string | null>(message: string | null | undefined, fallback: T): string | T {
  // 小寫的元件代碼（external_monitor_*）與大寫的結果代碼（EXTERNAL_IMPORT_UNAVAILABLE）都保留；有空白或標點的自由文字不保留。
  return message && /^[A-Za-z][A-Za-z0-9_]{0,63}(:[A-Za-z][A-Za-z0-9_]{0,63}){0,3}$/.test(message) ? message : fallback;
}

/**
 * F1 同步的組裝（LINEJS main.ts 約第 292–320 行的 importer／build trust 建立，加上 facade 啟動時的匯入或監控）。
 * 只記錄原因碼與進度階段，不記錄任何訊息內容。
 */
async function startOfficialSync(db: DatabaseSync): Promise<void> {
  const meta = new MetaRepository(db);
  const buildTrust = new OfficialBuildTrustService({
    read: () => Promise.resolve(meta.getOfficialBuildTrust()),
    write: (state) => Promise.resolve(meta.setOfficialBuildTrust(state)),
  });
  const createImporter = (): Promise<OfficialSnapshotImporter> => createJsOfficialSnapshotImporter({ packaged: app.isPackaged,
    appPath: app.getAppPath(), resourcesPath: process.resourcesPath, localAppData: process.env['LOCALAPPDATA'],
    admission: mainExternalSourceProbeAdmission, buildTrust });
  let importer: OfficialSnapshotImporter | undefined;
  let importerFailure: ReturnType<typeof externalMonitorBootstrapReason> | undefined;
  try {
    importer = await createImporter();
  } catch (err) {
    importerFailure = externalMonitorBootstrapReason(err);
    logger.warn('sync', 'reader bootstrap failed', { reason: importerFailure ?? null });
  }
  if (syncStartAbort.signal.aborted) return;
  const thumbKeys = createThumbKeys(meta, buildTrust);
  attachments = createAttachmentCollector(db, meta, thumbKeys);
  // LINEJS facade 啟動時：一次背景 sweep，重試 queued／failed／expired 的外部附件（T2.4 驗收 2）。
  attachments.startOfficialCacheSweep();
  // 〔補強〕背景整理舊觀察列（migration 006 之前寫入的資料）。
  compaction = runObservationCompaction({ store: new ExternalMonitorRepository(db), signal: compactionAbort.signal,
    pageSize: SYNC_CONFIG.compactionPageSize, pauseMs: SYNC_CONFIG.compactionPauseMs,
    onFinished: (summary) => logger.info('db', 'observation compaction', summary),
    onError: (error) => logger.warn('db', 'observation compaction failed', {
      cause: typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : null }) });
  let lastStage: string | null = null;
  let lastProgressEvent: { stage: string; at: number } | null = null;
  // 〔補強〕0.1.34：狀態相同時 onStatus 不通知，重試會完全沒有 log；每次嘗試記一筆（只記次數），診斷「一直停在重試中」用。
  let startAttempts = 0;
  let resumeAttempts = 0;
  // T2.5：supervisor 和 runtime 互相需要對方，用 closure 取得已建立的 runtime。
  const supervisor = new SyncSupervisor({
    retryInitialMs: SYNC_CONFIG.retryInitialMs,
    retryMaxMs: SYNC_CONFIG.retryMaxMs,
    classification: SYNC_CONFIG.classification,
    start: (signal) => {
      startAttempts += 1;
      if (startAttempts > 1) logger.info('sync', 'retry', { kind: 'start', attempt: startAttempts });
      return startOfficialLineSync({ runtime: runtime(), store: meta, beginImport: beginExternalImport,
        identityTimeoutMs: SYNC_CONFIG.identityTimeoutMs, checkAccount: (mid) => checkOfficialAccount(mid, meta), signal });
    },
    resume: () => {
      resumeAttempts += 1;
      logger.info('sync', 'retry', { kind: 'resume', attempt: resumeAttempts });
      return runtime().resumeExternalMonitor(meta.getSelectedExternalSource(), 'auto_retry');
    },
    busy: () => runtime().state.closing || runtime().state.externalImportOwner !== null,
    // syncStatus：寫 log（只記狀態與代碼），並發到 event bus（T4.1）。
    onStatus: (status) => {
      // M12：執行中換帳號時，監控用原帳號的 MID 讀新帳號的 DB，回 mid_or_schema_mismatch 停止，
      // 而重試走 resumeExternalMonitor，不會再經過 checkAccount。規則見 accounts/send-guard.ts。
      const guard = nextSendGuard({ verified: accountVerified, recheckUsed: accountRecheckUsed }, status);
      if (accountVerified && !guard.verified) logger.info('accounts', 'send blocked', { reason: 'sync_not_monitoring' });
      accountVerified = guard.verified;
      accountRecheckUsed = guard.recheckUsed;
      if (status.state === 'monitoring') {
        try { messageTrigger?.onMonitoring(); } catch { logger.warn('agent', 'failed', { code: 'agent_message_trigger_failed' }); }
      }
      if (guard.recheck) {
        // 0.1.26：走同步啟動重讀帳號；換了帳號時 checkAccount 跳「LINE 帳號已變更」視窗。
        logger.info('accounts', 'recheck', { reason: 'mid_or_schema_mismatch' });
        setImmediate(() => { void supervisor.run(); });
      }
      logger.info('sync', 'status', { state: status.state, code: syncLogCode(status.code, null), retryInMs: status.retryInMs });
      eventBus.emit({ type: 'syncStatus', seq: nextSyncSeq(), state: status.state, code: syncLogCode(status.code, null), retryInMs: status.retryInMs });
    },
  });
  syncSupervisor = supervisor;
  const runtime = (): ExternalMonitorRuntime => {
    if (!officialSync) throw new Error('sync_runtime_missing');
    return officialSync;
  };
  officialSync = createExternalMonitorRuntime({
    attachments,
    retry: supervisor.retryHooks,
    onDiagnostic: (diagnostic) => supervisor.observeDiagnostic(diagnostic),
    externalMonitor: new ExternalMonitorRepository(db),
    ...(importer ? { officialSnapshotImporter: importer } : {}),
    ...(importerFailure ? { officialSnapshotImporterFailure: importerFailure } : {}),
    createOfficialSnapshotImporter: createImporter,
    externalMonitorDiagnosticPath: join(paths.logsDir, SYNC_CONFIG.diagnosticFile),
    // T4.1：一輪監控結束而且有資料變動（LINEJS externalMonitorRoundComplete）。
    onRoundComplete: () => {
      eventBus.emit({ type: 'syncRoundComplete', at: new Date().toISOString() });
      // F9：別人傳來的新訊息交給 agent（帳號確認過才觸發，換帳號期間不送舊帳號的事件）。
      if (accountVerified) {
        try { messageTrigger?.onRoundComplete(); } catch { logger.warn('agent', 'failed', { code: 'agent_message_trigger_failed' }); }
      }
    },
    // T4.3：每一輪 poll 結束（F6「最後一次 poll 的時間」）。
    onPollComplete: () => eventBus.emit({ type: 'syncPolled', seq: nextSyncSeq(), at: new Date().toISOString() }),
    onProgress: (progress) => {
      supervisor.observeProgress(progress);
      // T4.3：進度事件只帶階段與數字（不帶 message）；同一階段裡限制頻率。
      const now = Date.now();
      if (!lastProgressEvent || lastProgressEvent.stage !== progress.stage || now - lastProgressEvent.at >= SYNC_PROGRESS_EVENT_INTERVAL_MS) {
        lastProgressEvent = { stage: progress.stage, at: now };
        eventBus.emit({ type: 'syncProgress', seq: nextSyncSeq(), stage: progress.stage, copiedBytes: progress.copiedBytes, totalBytes: progress.totalBytes,
          committedRows: progress.committedRows, eligibleRows: progress.eligibleRows });
      }
      if (progress.stage === lastStage) return;
      lastStage = progress.stage;
      // 失敗階段的 message 通常是原因碼；LINEJS 的 fallback 是自由文字，轉成 sync_import_failed。
      logger.info('sync', 'stage', { stage: progress.stage, committedRows: progress.committedRows, eligibleRows: progress.eligibleRows,
        ...(progress.stage === 'failed' ? { code: syncLogCode(progress.message, 'sync_import_failed') } : {}) });
    },
    logger,
  });
  const started = await supervisor.run();
  // 失敗時 message 可能是原因碼，也可能是 LINEJS 的英文說明；只有符合代碼格式的才記錄。
  logger.info('sync', 'start', started.ok ? { ok: true }
    : { ok: false, code: started.code, reason: syncLogCode(started.message, null), retryable: started.retryable });
  if (syncStartAbort.signal.aborted) return;
  startThumbKeyProbe(db, meta, buildTrust, thumbKeys, officialSync, attachments);
}

/** T2.4：縮圖金鑰（LINEJS main.ts 約第 305–309 行）。LINEJS 存在 app_settings，LineBridge 存在 meta。 */
function createThumbKeys(meta: MetaRepository, buildTrust: OfficialBuildTrustService): OfficialThumbKeyService {
  return new OfficialThumbKeyService({
    settings: {
      getOfficialThumbKey: () => Promise.resolve(meta.getOfficialThumbKey()),
      setOfficialThumbKey: (value) => Promise.resolve(meta.setOfficialThumbKey(value)),
    },
    secret: new DpapiUserSecretBackend(),
    currentBuildVersion: async () => (await buildTrust.state()).lastObserved?.version ?? null,
  });
}

/**
 * T2.4 附件立即複製的組裝（LINEJS connected-facade.ts 約第 929、1777–1844 行的 attachmentBroker／AttachmentService／OfficialCacheCollector）。
 * log 只記代碼與 source kind，不記檔名、路徑或訊息內容。
 */
function createAttachmentCollector(db: DatabaseSync, meta: MetaRepository, thumbKeys: OfficialThumbKeyService): AttachmentCollector {
  const brokerHelper = app.isPackaged ? join(process.resourcesPath, 'bin', 'AttachmentBroker.exe')
    : join(app.getAppPath(), 'resources', 'bin', 'AttachmentBroker.exe');
  const cacheRoot = defaultOfficialCacheRoot();
  return new AttachmentCollector({
    store: new AttachmentRepository(db),
    root: paths.attachmentsDir,
    accountId: () => meta.getSelectedExternalSource()?.ownMid ?? null,
    // An External Monitor file is taken from the local official LINE data. The collector only reads that folder.
    ...(cacheRoot ? { officialCache: {
      collector: new OfficialCacheCollector({ cacheRoot,
        store: createBridgeAttachmentStore({ root: paths.attachmentsDir, broker: createWindowsAttachmentBroker({ helperPath: brokerHelper }) }),
        // A new 16-byte copy for each call. The collector clears it.
        thumbKeyProvider: (accountId: string) => thumbKeys.getKey(accountId) }),
      recordExtract: (record) => logger.info('attachments', 'extract', { code: record.code, sourceKind: record.sourceKind }),
      recordSweep: (summary) => logger.info('attachments', 'sweep', { checked: summary.checked, stopped: summary.stopped, ...summary.results }),
    } } : {}),
    onError: (failure) => logger.warn('attachments', 'failed', { code: failure.code, cause: failure.cause }),
  });
}

/**
 * LINEJS connected-facade.ts 約第 1846–1866 行：官方 LINE 帳號的縮圖金鑰在啟動時與 LINE build 改變時各探測一次；
 * 存下金鑰後再跑一次 sweep。LineBridge：帳號是 meta 的 ownMid（LINEJS 是 PRIMARY_ADMIN），在同步啟動後才確定。
 */
function startThumbKeyProbe(db: DatabaseSync, meta: MetaRepository, buildTrust: OfficialBuildTrustService, thumbKeys: OfficialThumbKeyService,
  runtime: ExternalMonitorRuntime, collector: AttachmentCollector): void {
  const cacheRoot = defaultOfficialCacheRoot();
  if (!cacheRoot) return;
  const store = new AttachmentRepository(db);
  const probe = new OfficialThumbKeyProbe({
    keys: thumbKeys,
    reader: () => runtime.ensureOfficialSnapshotImporter(),
    listSources: (_accountId, limit) => Promise.resolve(store.listRecentExternalThumbnailSources(limit)),
    cacheRoot,
    onKeyReady: () => { if (!thumbProbeAbort.signal.aborted) collector.startOfficialCacheSweep(); },
  });
  const runThumbProbe = (): void => {
    if (thumbProbeAbort.signal.aborted) return;
    const accountId = meta.getSelectedExternalSource()?.ownMid;
    if (accountId) void probe.probeIfNeeded(accountId, thumbProbeAbort.signal).catch(() => undefined);
  };
  runThumbProbe();
  stopThumbProbe = buildTrust.onChange(runThumbProbe);
}

/**
 * T4.2、T4.3：儀表板的讀寫（聊天室列表、權限、送出紀錄、全域停送開關）。
 * 權限寫入走 PermissionRepository（IPC 專用的 setLevel），停送開關走 SettingsRepository；MCP 每次呼叫都重新讀取，所以立即生效。
 */
function createDashboardStore(db: DatabaseSync): DashboardStore {
  const chats = new DashboardRepository(db);
  const permissions = new PermissionRepository(db);
  const settingsStore = new SettingsRepository(db);
  return {
    listChats: () => chats.listChats(),
    getChat: (chatType, chatId) => chats.getChat(chatType, chatId),
    setLevel: (chatType, chatId, level) => permissions.setLevel(chatType, chatId, level),
    clearLevel: (chatType, chatId) => permissions.clearLevel(chatType, chatId),
    getDefaultLevel: () => settingsStore.getDefaultPermissionLevel(),
    setDefaultLevel: (level) => settingsStore.setDefaultPermissionLevel(level),
    listSendLog: (limit, filter) => chats.listSendLog(limit, filter),
    isSendStopped: () => settingsStore.isSendStopped(),
    setSendStopped: (stopped) => settingsStore.setSendStopped(stopped),
  };
}

/**
 * T4.4「清除所有資料」的第 1 段（使用者確認後）：寫入一次性 token，安排帶 token 重新啟動，再結束程式。
 * 結束流程（will-quit）先停止 MCP 與 bridge、再關閉 DB；重新啟動後由 consumeClearDataRequest 刪除資料目錄（data-reset.ts）。
 * 結束延到下一輪事件，讓 IPC 的回覆先送出。
 */
function requestClear(): void {
  const token = writeClearDataRequest(paths);
  app.relaunch({ args: clearDataRelaunchArgs(process.argv.slice(1), token) });
  logger.info('data', 'clear requested');
  setImmediate(() => {
    quitting = true;
    app.quit();
  });
}

/**
 * T3.2：權限判斷讀取的資料。DB 開啟失敗時 fail-closed：所有聊天室當成 hidden、停送開關當成打開。
 * 沒有個別設定的聊天室套用預設權限等級（F5〈權限等級〉：settings 的 default_permission_level，沒有設定時是 read）。
 */
function createPermissionStore(db: DatabaseSync | null): PermissionStore {
  if (!db) return { getLevel: () => 'hidden', isSendStopped: () => true };
  const permissions = new PermissionRepository(db);
  const settingsStore = new SettingsRepository(db);
  return {
    getLevel: (chatType, chatId) => permissions.getLevel(chatType, chatId) ?? settingsStore.getDefaultPermissionLevel(),
    // M12（0.1.23）：這次啟動還沒確認電腦版 LINE 的帳號就是目前資料夾的帳號時，一律停送。
    // 帳號讀不到（例如 candidate_limit）時，資料夾可能是別的帳號的，送出可能送到另一個帳號同名的聊天室。
    isSendStopped: () => !accountVerified || settingsStore.isSendStopped(),
  };
}

/**
 * T5.3～T5.5：組裝送出（F4〈系統元件〉「一次送出的組合」）。
 * - 核准：權限判斷回 permission_approval_required 時，dispatcher 交給這裡的 gate；gate 建立待核准項目並等待。
 *   拒絕、逾時、取消時每一項寫一筆 send_log（rejected 或 expired，F5〈規則〉），核准後交給 send_to_target（它寫 queued 與結果）。
 * - 送出：send_to_target 的每一項由佇列依序執行：權限再確認 → 找聊天室窗 → 狀態檢查 → 文字輸入 → 送出動作 → 結果檢查。
 * - 啟動時把上次留下、沒有人在等的 pending_sends 改成 expired。
 * log 只記代碼，不記文字或聊天室。
 */
function createSendWiring(db: DatabaseSync, binDir: string, permissionStore: PermissionStore,
  expectations: (title: string, target: { chatType: string; chatId: string }) => ChatContentExpectation | null,
  queries: MessageQueryRepository): { tool: McpTool; deleteTool: McpTool; approval: McpApprovalGate } {
  const sendClient = createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName),
    whitelistPath: join(binDir, UIA_CONFIG.whitelistName),
    timeoutMs: SEND_CONFIG.uiaRequestTimeoutMs,
  });
  const logger_: SendLogger = createSendLogger(new SendLogRepository(db));
  const record = (entry: Parameters<SendLogger['record']>[0]): ReturnType<SendLogger['record']> => {
    // 不是 queued／sent 的項目（UIA 失敗、權限拒絕、核准未通過…）寫一般 log：只記狀態與代碼（含下層代碼），不記文字或聊天室。
    if (entry.state !== 'queued' && entry.state !== 'sent') logger.warn('send', 'item', { state: entry.state, code: entry.error ?? null });
    const written = logger_.record(entry);
    if (!written.ok) logger.warn('send', 'failed', { code: written.code, ...(written.cause ? { cause: written.cause } : {}) });
    else eventBus.emit({ type: 'sendLogAppended', id: written.id, state: entry.state });
    return written;
  };
  const broker = createApprovalBroker({ store: new PendingSendRepository(db), config: { timeoutMs: SEND_CONFIG.approvalTimeoutMs } });
  // T4.1：待核准送出的建立與結束發到 event bus（T4.5 的卡片）。
  broker.onPendingSendCreated((pending) => eventBus.emit({ type: 'pendingSendCreated', ...pending }));
  broker.onPendingSendDecided((decided) => eventBus.emit({ type: 'pendingSendResolved', id: decided.id, state: decided.state }));
  const orphans = broker.expireOrphans();
  if (orphans.length > 0) logger.info('send', 'pending_expired', { count: orphans.length });
  approvalBroker = broker;

  const log = { nextRequestedAt: () => logger_.nextRequestedAt(), record };
  const sendApproval = createSendApprovalGate({
    approvalRequiredCode: 'permission_approval_required',
    request: (request, signal) => broker.request(request, signal),
    logState: approvalLogState,
    log,
  });
  const lookup = createDeleteLookup(queries, expectations);
  const deleteApproval = createDeleteApprovalGate({
    approvalRequiredCode: 'permission_approval_required',
    lookup,
    request: (request, signal) => broker.request(request, signal),
    logState: approvalLogState,
    log,
  });
  const approval: McpApprovalGate = {
    approvalRequiredCode: sendApproval.approvalRequiredCode,
    request: (call, signal) => call.toolName === DELETE_MESSAGE_DEFINITION.name ? deleteApproval.request(call, signal) : sendApproval.request(call, signal),
  };
  // 送出與刪除共用一個佇列：同一時間只有一個操作 LINE。
  const queue = createSendQueue(SEND_CONFIG.queue);

  const mediaClient = createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName),
    whitelistPath: join(binDir, UIA_CONFIG.whitelistName),
    timeoutMs: SEND_CONFIG.mediaRequestTimeoutMs,
  });
  const finder = createChatWindowFinder(sendClient, UIA_CONFIG.chatWindow);
  const stateChecker = createStateChecker(sendClient);
  const sendAction = createSendAction(sendClient, SEND_CONFIG.sendAction);
  const mediaResultChecker = createResultChecker(mediaClient, SEND_CONFIG.resultCheck, SEND_CONFIG.mediaResultCheck);
  const resultChecker = createResultChecker(sendClient, SEND_CONFIG.resultCheck, SEND_CONFIG.mediaResultCheck);
  const imagePaster = createImagePaster(mediaClient, SEND_CONFIG.imagePaste);
  const fileSender = createFileDialogSender(mediaClient, SEND_CONFIG.fileDialog);
  // 送出佇列一次只送一項，所以用一個變數記住這一項的輸入方式，給 restoreForeground 的 log 用。
  // 這一項有沒有用到會切前景的步驟（切「全部」篩選、訊息搜尋開啟、前景填字或貼圖、選檔視窗）。沒有時 LINE 沒被拉到前景，
  // restoreForeground 的 skip_user_moved 只是前景本來就不是記下的那個視窗，log 改記 not_needed（0.1.19、0.1.88 測試電腦實測）。
  let lineBroughtFront = false;
  // 0.1.36：這一項操作 LINE 的期間（記下前景之後到還原前景）在 LINE 視窗外圍顯示光暈。
  const glowReader = createLineWindowReader(sendClient);
  const sendGlow = createSendGlow({ readWindows: (signal) => glowReader.read(signal), pollMs: SEND_CONFIG.glowPollMs });
  const tool = createSendToTargetTool<ChatContentExpectation>({
    expectations,
    findWindow: async (title, signal, expectation) => {
      const startedAt = Date.now();
      let route: string | null = null;
      const found = await finder.find(title, signal, expectation, { backgroundOnly: true, onRoute: (value) => {
        route = value;
        if (value === 'all' || value === 'message') lineBroughtFront = true;
      } });
      // 0.1.39：只記開啟結果、耗時（含等使用者閒置的時間）與走的路（route），不記聊天室。
      logger.info('send', 'chat_window', found.ok ? { ok: true, window: found.window, alreadyOpen: found.alreadyOpen, route, elapsedMs: Date.now() - startedAt }
        : { ok: false, code: found.code, cause: found.cause ?? null, route, elapsedMs: Date.now() - startedAt });
      return found;
    },
    checkState: (title, signal, chatType) => stateChecker.check(title, signal, chatType),
    fillText: async (title, text, signal, mentions, chatType) => {
      // 填字到 Enter 是關鍵時段：光暈改紅色；填字失敗或 Enter 結束後回到橘色。
      sendGlow.setAlert(true);
      const filled = await sendAction.fillText(title, text, signal, mentions, chatType);
      if (!filled.ok) sendGlow.setAlert(false);
      // 只記輸入方式（background／foreground），不記內容。
      if (filled.ok) logger.info('send', 'input_mode', { mode: filled.inputMode });
      if (filled.ok && filled.inputMode === 'foreground') lineBroughtFront = true;
      return filled;
    },
    pressEnter: async (title, text, signal, gate, chatType) => {
      try { return await sendAction.pressEnter(title, text, signal, gate, chatType); } finally { sendGlow.setAlert(false); }
    },
    captureForeground: async (signal) => {
      lineBroughtFront = false;
      const prev = await sendAction.captureForeground(signal);
      // 讀不到前景時這一項不會呼叫 restoreForeground，所以只在有值時亮光暈，避免光暈不會熄滅。
      if (prev !== null) sendGlow.start();
      return prev;
    },
    restoreForeground: async (prev, signal) => {
      sendGlow.stop();
      // 只記代碼（決定、是否還原、方法），不記視窗。
      const restored = await sendAction.restoreForeground(prev, signal);
      const decision = !lineBroughtFront && restored.decision === 'skip_user_moved' ? 'not_needed' : restored.decision;
      lineBroughtFront = false;
      logger.info('send', 'foreground', { decision, restored: restored.restored, method: restored.method });
    },
    checkResult: (title, text, before, signal, inputText, chatType) => resultChecker.check(title, text, before, signal, inputText, chatType),
    // F3〈標註〉：DB 讀不到時不標註（@ 維持純文字）。
    mentionCandidates: (target) => {
      try {
        return queries.listMentionCandidates(target.chatType as ChatType, target.chatId);
      } catch {
        return { members: [], selfMid: null };
      }
    },
    inspectFile: (path) => checkSendFile(path),
    pasteImage: async (title, path, signal, chatType) => {
      sendGlow.setAlert(true);
      const pasted = await imagePaster.pasteImage(title, path, signal, chatType);
      if (!pasted.ok) sendGlow.setAlert(false);
      if (pasted.ok) logger.info('send', 'input_mode', { mode: pasted.inputMode, media: 'image' });
      if (pasted.ok && pasted.inputMode === 'foreground') lineBroughtFront = true;
      return pasted;
    },
    pressImageEnter: async (title, signal, gate, chatType) => {
      try { return await sendAction.pressImageEnter(title, signal, gate, chatType); } finally { sendGlow.setAlert(false); }
    },
    sendFile: async (title, path, signal, chatType) => {
      sendGlow.setAlert(true);
      lineBroughtFront = true;
      try { return await fileSender.sendFile(title, path, signal, chatType); } finally { sendGlow.setAlert(false); }
    },
    checkMedia: (title, media, before, signal, chatType) => mediaResultChecker.checkMedia(title, media, before, signal, chatType),
    recheck: createSendRecheck(permissionStore, PERMISSION_CONFIG),
    queue,
    log,
  });
  const deleteAction = createDeleteAction(createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName),
    whitelistPath: join(binDir, UIA_CONFIG.whitelistName),
    timeoutMs: SEND_CONFIG.deleteRequestTimeoutMs,
  }), SEND_CONFIG.deleteAction);
  // F3〈介面語言〉：刪除用的字樣只收部分介面語言；不支援時在找聊天室（打字進搜尋框）之前就回失敗。
  const languageCheck = createLanguageCheck(createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName),
    whitelistPath: join(binDir, UIA_CONFIG.whitelistName),
    timeoutMs: UIA_CONFIG.requestTimeoutMs,
  }));
  const deleteTool = createDeleteMessageTool<ChatContentExpectation>({
    lookup,
    findWindow: async (title, signal, expectation) => {
      const language = await languageCheck.supports('delete', signal);
      if (!language.ok) {
        logger.info('send', 'chat_window', { ok: false, code: language.code, cause: language.cause, action: 'delete' });
        return language;
      }
      const startedAt = Date.now();
      let route: string | null = null;
      let searchCode: string | null = null;
      const found = await finder.find(title, signal, expectation,
        { searchFirst: true, onRoute: (value, detail) => { route = value; searchCode = detail?.searchCode ?? searchCode; } });
      logger.info('send', 'chat_window', found.ok
        ? { ok: true, window: found.window, alreadyOpen: found.alreadyOpen, route, searchCode, elapsedMs: Date.now() - startedAt, action: 'delete' }
        : { ok: false, code: found.code, cause: found.cause ?? null, route, searchCode, elapsedMs: Date.now() - startedAt, action: 'delete' });
      return found;
    },
    deleteMessage: async (title, chatType, names, neighbors, own, text, signal) => {
      const startedAt = Date.now();
      const deleted = await deleteAction.deleteMessage(title, chatType, names, neighbors, own, text, signal);
      // 只記結果與代碼，不記聊天室或訊息。
      logger.info('send', 'delete', deleted.ok ? { ok: true, own, elapsedMs: Date.now() - startedAt }
        : { ok: false, code: deleted.code, cause: deleted.cause, own, elapsedMs: Date.now() - startedAt });
      return deleted;
    },
    recheck: createSendRecheck(permissionStore, PERMISSION_CONFIG, 'delete'),
    queue,
    log,
  });
  return { tool, deleteTool, approval };
}

/**
 * F3〈刪除訊息〉：delete_message 的讀取。聊天室要在同名的 DB 聊天室裡（找聊天室窗的預期內容），目標訊息從最新往前分頁找；
 * 要是沒收回的文字訊息，而且組得出預期 Name（listedMessageNames：一般文字訊息、別人回覆文字訊息）。
 * 找到後多讀一頁，組上下相鄰訊息與回覆對象（deleteNeighborNames）。文字只在系統內部比對，不寫 log。
 */
function createDeleteLookup(queries: MessageQueryRepository,
  expectations: (title: string, target: { chatType: string; chatId: string }) => ChatContentExpectation | null):
  (input: DeleteMessageInput) => DeleteTargetInfo<ChatContentExpectation> | DeleteLookupCode {
  return (input) => {
    const expectation = expectations(input.title, { chatType: input.chatType, chatId: input.chatId });
    if (!expectation) return 'delete_target_mismatch';
    const { pageSize, maxPages } = SEND_CONFIG.deleteLookup;
    const records: McpMessageRecord[] = [];
    let after: { occurredAt: string; messageId: string } | undefined;
    let foundAt = -1;
    for (let page = 0; page < maxPages; page += 1) {
      const rows = queries.queryTargetMessageRows({ chatType: 'community', chatId: input.chatId, limit: pageSize,
        ...(after ? { after } : {}) });
      records.push(...rows.map((row) => row.record));
      const wasFound = foundAt >= 0;
      if (!wasFound) foundAt = records.findIndex((record) => record.messageId === input.messageId);
      // 找到的那一頁之後再多讀一頁（較舊的相鄰訊息與回覆對象）。
      if (wasFound || rows.length < pageSize) break;
      after = rows[rows.length - 1]?.key;
    }
    const found = records[foundAt];
    if (!found) return 'delete_message_not_found';
    const byId = new Map(records.map((record) => [record.messageId, record]));
    const listed = (record: McpMessageRecord): ListedMessage => {
      const replyId = record.kind === 'text' ? queries.replyToMessageId('community', input.chatId, record.messageId) : null;
      const quoted = replyId === null ? undefined : byId.get(replyId);
      return { own: record.direction === 'outbound', senderName: record.senderName, kind: record.kind, text: record.text,
        recalled: record.recalled, occurredAt: record.occurredAt,
        reply: replyId === null ? null : { senderName: quoted?.senderName ?? null, text: quoted?.text ?? null, kind: quoted?.kind ?? 'unknown' } };
    };
    const format = UIA_CONFIG.chatWindow.format;
    const names = listedMessageNames(listed(found), format);
    if (names.length === 0) return 'delete_message_not_text';
    const neighbors = deleteNeighborNames(records.map(listed), foundAt, format);
    return { expectation, names, neighbors, own: found.direction === 'outbound', senderName: found.senderName, text: found.text ?? '' };
  };
}

/**
 * F9 agent 觸發器的組裝：設定存在 settings.agent_config；agent 用 LineBridge MCP（沒有 token，受 F5 權限管控）。
 * log 只記事件名稱、狀態與代碼，不記聊天室、訊息或 agent 的回覆。
 */
function createAgentTrigger(db: DatabaseSync): void {
  const settingsStore = new SettingsRepository(db);
  const events = new AgentEventRepository(db);
  const meta = new MetaRepository(db);
  const permissionStore = createPermissionStore(db);
  const getConfig = (): ReturnType<typeof parseAgentConfigText> => parseAgentConfigText(settingsStore.getText(SETTINGS_KEYS.agentConfig));
  const runner = new AgentRunner({
    getConfig,
    mcpEndpoint: () => {
      const port = mcpServer?.status().port ?? null;
      return port === null ? null : `http://127.0.0.1:${port}/mcp`;
    },
    mcpHeaders: () => [{ name: 'Authorization', value: `Bearer ${launchedAgentToken}` }],
    checkPaths: checkAcpBotPaths,
    askUser: (question, signal) => permissionQuestions.ask(question, signal),
    onTurn: (result) => logger.info('agent', 'turn', { event: result.event, status: result.status, stopReason: result.stopReason, code: result.code }),
    onStopped: (reason) => logger.info('agent', 'stopped', { reason }),
    onError: () => logger.warn('agent', 'failed', { code: 'agent_runner_failed' }),
  });
  agentRunner = runner;
  messageTrigger = new MessageTrigger({
    wanted: () => agentWantsEvent(getConfig(), 'message_received'),
    maxRowid: () => events.maxMessageRowid(),
    listAfter: (after, limit) => {
      const ownMid = meta.getSelectedExternalSource()?.ownMid ?? null;
      return ownMid ? events.listIncomingAfter(after, ownMid, limit) : null;
    },
    isHidden: (chatType, chatId) => !isVisible(permissionStore.getLevel(chatType, chatId)),
    enqueue: (event) => runner.enqueue(event),
  });
}

/** F9 儀表板 IPC 的讀寫：agent 設定、測試、工具詢問、「可接聽」開關。DB 沒有開啟時設定與開關都讀不到。 */
/** F9 LineMedia.exe（resources\bin）。 */
function mediaClient(): MediaClient {
  const binDir = app.isPackaged ? join(process.resourcesPath, 'bin') : join(app.getAppPath(), 'resources', 'bin');
  return createMediaClient(join(binDir, CALL_CONFIG.mediaExeName));
}

function createAgentIpcDeps(db: DatabaseSync | null): AgentIpcDeps {
  const settingsStore = db ? new SettingsRepository(db) : null;
  const calls = db ? new CallRepository(db) : null;
  const chats = db ? new DashboardRepository(db) : null;
  const registrations = db ? new AgentRegistrationRepository(db) : null;
  const need =<T>(value: T | null): T => {
    if (value === null) throw new Error('dashboard_unavailable');
    return value;
  };
  return {
    status: () => ({
      config: settingsStore ? parseAgentConfigText(settingsStore.getText(SETTINGS_KEYS.agentConfig)) : null,
      state: agentRunner?.state ?? 'stopped',
      lastErrorCode: agentRunner?.lastErrorCode ?? null,
      queued: agentRunner?.queued ?? 0,
    }),
    validateConfig: (input) => {
      const parsed = AgentConfigSchema.safeParse(input);
      if (parsed.success) return { ok: true, config: parsed.data };
      const issue = parsed.error.issues[0];
      const code = issue?.message.startsWith('agent_') ? issue.message : String(issue?.path[0] ?? 'config');
      return { ok: false, code };
    },
    writeConfig: (config) => {
      need(settingsStore).setText(SETTINGS_KEYS.agentConfig, JSON.stringify(config));
      void agentRunner?.invalidate();
    },
    testConfig: (config) => testAgent(config, { checkPaths: checkAcpBotPaths }),
    listQuestions: () => [
      ...registrationRequests.list().map((request) => ({ id: request.id, title: request.name, kind: REGISTRATION_QUESTION_KIND,
        accountFolder: request.accountFolder, expiresAt: request.expiresAt })),
      ...permissionQuestions.list(),
    ],
    decideQuestion: (id, decision) => registrationRequests.decide(id, decision === 'allow') || permissionQuestions.decide(id, decision),
    currentAccount: () => ({ folder: accountRegistry.active, verified: currentAccountKey() !== null }),
    listRegistrations: () => registrations?.list().map(({ id, name, accountFolder, createdAt, lastUsedAt }) =>
      ({ id, name, accountFolder, createdAt, lastUsedAt })) ?? [],
    register: (name, accountFolder) => {
      const accountKey = currentAccountKey();
      if (!accountKey) throw new Error('dashboard_account_unverified');
      const id = randomUUID();
      const token = issueAgentToken(accountFolder);
      need(registrations).add({ id, name, tokenHash: hashAgentToken(token), accountKey, accountFolder });
      return { id, name, accountFolder, token };
    },
    revoke: (id) => need(registrations).remove(id),
    listCallAnswer: () => calls?.listCallAnswer() ?? [],
    chatTitle: (chatType, chatId) => need(chats).getChat(chatType, chatId)?.title ?? null,
    getCallAnswer: (chatType, chatId) => need(calls).getCallAnswer(chatType, chatId),
    setCallAnswer: (chatType, chatId, on) => need(calls).setCallAnswer(chatType, chatId, on),
    getDefaultCallAnswer: () => settingsStore?.getDefaultCallAnswer() ?? false,
    setDefaultCallAnswer: (on) => need(settingsStore).setDefaultCallAnswer(on),
    countDefaultCallAnswer: () => need(chats).listChats().filter((chat) => need(calls).getCallAnswer(chat.chatType, chat.chatId) === null).length,
    listCaptureDevices: () => mediaClient().listDevices(),
    getCaptureDevice: () => settingsStore?.getText(SETTINGS_KEYS.callCaptureDevice) || null,
    setCaptureDevice: (id) => need(settingsStore).setText(SETTINGS_KEYS.callCaptureDevice, id),
    testCaptureDevice: (id) => mediaClient().level(id, CALL_CONFIG.mediaLevelMs),
  };
}

/**
 * F9 通話的組裝：來電偵測（CallWatcher）、串流接口（CallStreamServer）、6 個通話工具。
 * LINE 通話視窗的 UIA 讀取與操作走 LineUia call_state／call_action（T11.6，F9〈LINE 通話視窗〉）。
 * call_log 只記 callId、聊天室、動作與結果碼；log 不記名稱。
 */
function createCallWiring(db: DatabaseSync, binDir: string, permissionStore: PermissionStore, queries: MessageQueryRepository): McpTool[] {
  const calls = new CallRepository(db);
  const settingsStore = new SettingsRepository(db);
  const uia = (timeoutMs: number) => createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName), whitelistPath: join(binDir, UIA_CONFIG.whitelistName), timeoutMs });
  const reader = createCallControl(uia(CALL_CONFIG.readTimeoutMs));
  const actor = createCallControl(uia(CALL_CONFIG.actionTimeoutMs));
  const statePort: CallStatePort = {
    read: async (signal) => {
      const read = await reader.read(signal);
      if (!read.ok) return { ok: false, code: read.code };
      const c = read.call;
      return { ok: true, call: c.phase === 'none' ? { phase: 'none' }
        : { phase: c.phase, title: c.title, media: c.media, camera: c.camera, kind: c.kind } };
    },
  };
  const chatOf = (state: { chatType: string | null; chatId: string | null }) => state.chatType && state.chatId
    ? { level: permissionStore.getLevel(state.chatType, state.chatId),
      callAnswer: calls.isCallAnswer(state.chatType, state.chatId, settingsStore.getDefaultCallAnswer()) }
    : null;
  const media = mediaClient();
  // 一次只有一通電話、一條連線：一個擷取子程序。聲音、影像只轉送，不存、不記錄。
  let capture: { callId: string; handle: MediaStream } | null = null;
  let lastCall: CallState | null = null;
  const stopCapture = (callId: string | null): void => {
    if (!capture || (callId !== null && capture.callId !== callId)) return;
    capture.handle.stop();
    capture = null;
    logger.info('call', 'media', { action: 'stop' });
  };
  const stream = new CallStreamServer({
    port: CALL_CONFIG.streamPort,
    isActive: (callId) => callWatcher?.current.callId === callId && callWatcher.current.phase === 'active',
    onSession: (callId, hello) => {
      stopCapture(null);
      if (!hello) return;
      const deviceId = settingsStore.getText(SETTINGS_KEYS.callCaptureDevice);
      if (!deviceId) logger.info('call', 'media', { code: 'media_device_not_set' });
      logger.info('call', 'media', { action: 'start', audio: Boolean(deviceId), fps: hello.videoFps ?? 0 });
      capture = { callId, handle: media.startStream({
        deviceId: deviceId || null, fps: hello.videoFps ?? 0, processName: CALL_CONFIG.mediaProcessName,
        windowClasses: CALL_CONFIG.mediaWindowClasses,
        onFrame: (frame) => {
          if (frame.kind === 'audio') stream.pushAudio(callId, frame.pcm, frame.sampleRate);
          else if (frame.kind === 'video') stream.pushVideo(callId, frame.jpeg);
          else logger.info('call', 'media', { code: frame.code });
        },
      }) };
    },
    onLog: (entry) => {
      // 掛斷時的 stream_close 在狀態已變成 none 之後才記：用最近一通的聊天室。
      const state = callWatcher?.current.callId === entry.callId ? callWatcher.current : lastCall;
      const known = state?.callId === entry.callId;
      try {
        calls.appendLog({ callId: entry.callId, chatType: known ? state.chatType : null,
          chatId: known ? state.chatId : null, action: entry.action, result: entry.result });
      } catch { logger.warn('call', 'log failed', { code: 'call_log_write_failed' }); }
    },
  });
  callStream = stream;
  const watcher = new CallWatcher({
    port: statePort,
    intervalMs: CALL_CONFIG.watchIntervalMs,
    resolveChat: (title, kind) => {
      // 1 對 1 只找 direct，群組只找 group／room；名稱要完全相同而且只有一個（OCR 讀錯就對不到，不能接）。
      // 同名的有好幾個時，選最近有通話事件的那一個（DB 同步到「通話已開始」之後才對得到）。
      const same = queries.listTargetsByExactName(title).filter((t) => kind === null
        || (kind === 'direct' ? t.chatType === 'direct' : t.chatType === 'group' || t.chatType === 'room'));
      return pickCallChat(same.map((t) => ({ ...t, lastCallAt: same.length > 1 ? queries.latestCallEventAt(t.chatType, t.chatId) : null })),
        Date.now(), CALL_CONFIG.callEventWindowMs);
    },
    onChange: (next: CallState, prev: CallState) => {
      logger.info('call', 'state', { phase: next.phase, media: next.media, camera: next.camera });
      if (prev.callId) lastCall = prev;
      if (prev.callId && prev.callId !== next.callId) stream.endCall(prev.callId);
      if (next.callId && prev.callId === next.callId && prev.camera !== next.camera && next.camera !== null) {
        stream.sendControl(next.callId, { type: 'camera', state: next.camera ? 'on' : 'off' });
      }
      // 新的來電：聊天室認得出來、不是 hidden、「可接聽」開著，agent 選了 call_incoming 才觸發。
      const chat = chatOf(next);
      // 新的來電，或同一通響鈴中晚一點才對到聊天室（同名群組要等 DB 同步到通話事件）。
      const newlyKnown = next.callId !== prev.callId || prev.chatId === null;
      if (next.phase === 'ringing' && next.callId && newlyKnown && next.chatType && next.chatId && next.title && next.media
          && chat && chat.callAnswer && callVisible(chat) && accountVerified
          && agentWantsEvent(parseAgentConfigText(settingsStore.getText(SETTINGS_KEYS.agentConfig)), 'call_incoming')) {
        agentRunner?.enqueue({ event: 'call_incoming', callId: next.callId, chatId: next.chatId, title: next.title, chatType: next.chatType,
          media: next.media });
      }
    },
    onError: (code) => logger.info('call', 'watch unavailable', { code }),
  });
  callWatcher = watcher;
  watcher.start();
  void stream.start().then((port) => logger.info('call', 'stream listening', { port }))
    .catch(() => logger.warn('call', 'stream start failed', { code: 'stream_unavailable' }));
  const hiddenAsNone = (state: CallState): CallState => callVisible(chatOf(state)) ? state : { ...state, phase: 'none', callId: null,
    chatId: null, title: null, chatType: null, media: null, camera: null };
  return createCallTools({
    current: () => ({ state: hiddenAsNone(watcher.current), error: watcher.error }),
    authorize: (action, state, caller) => {
      const decision = decideCallAction({ action, chat: chatOf(state), accountVerified, agent: caller.status });
      return decision.allowed ? null : decision.code;
    },
    act: async (action, _options, signal) => {
      const done = await actor.act(action, signal);
      // 只記代碼；操作完重讀一次狀態，讀完才回（之後的 get_call_state 反映操作結果）。
      if (!done.ok) logger.info('call', 'action failed', { action, code: done.code, cause: done.cause });
      await watcher.refresh().catch(() => undefined);
      return done.ok ? { ok: true } : { ok: false, code: done.code };
    },
    openStream: (callId) => ({ url: stream.url(), token: stream.tokens.issue(callId) }),
    log: (entry) => {
      try {
        calls.appendLog({ callId: entry.state.callId, chatType: entry.state.chatType, chatId: entry.state.chatId, action: entry.action,
          result: entry.result, agentId: entry.agentId });
      } catch { logger.warn('call', 'log failed', { code: 'call_log_write_failed' }); }
    },
  });
}

/** F9〈agent 登記〉：request_agent_registration。登記寫入目前帳號的 DB，和儀表板的登記相同；log 只記帳號資料夾。 */
function createRegistrationWiring(db: DatabaseSync): McpTool {
  const agentDeps = createAgentIpcDeps(db);
  return createRegistrationTool({
    currentAccount: () => agentDeps.currentAccount(),
    ask: (request, signal) => registrationRequests.ask(request, signal),
    register: (name, accountFolder) => {
      const issued = agentDeps.register(name, accountFolder);
      logger.info('agent', 'registration', { action: 'register', via: 'mcp', folder: accountFolder });
      eventBus.emit({ type: 'agentQuestionsChanged' });
      return { token: issued.token, accountFolder: issued.accountFolder };
    },
  });
}

/**
 * T3.1：組裝 MCP（F4〈Transport〉〈系統元件〉）。傳輸只綁 127.0.0.1；dispatcher、速率限制、工具清單在這裡建立後傳入。
 * 權限判斷在 T3.2 接上。T3.3 加入 5 個讀取工具：查詢走 db 的 MessageQueryRepository；讀取工具不認識權限，
 * 這裡用 permissions 的 isVisible 與權限判斷同一個 store 的等級組出結果過濾的判斷式（hidden → false）再傳入。
 * DB 開啟失敗時不註冊讀取工具。log 只記代碼與 port，不記 request 內容。
 */
async function startMcpServer(): Promise<void> {
  const permissionStore = createPermissionStore(database);
  const readTools = database ? createReadTools({
    queries: new MessageQueryRepository(database),
    attachments: new AttachmentRepository(database),
    isVisible: (chatType, chatId) => isVisible(permissionStore.getLevel(chatType, chatId)),
    attachmentsRoot: paths.attachmentsDir,
  }) : [];
  const binDir = app.isPackaged ? join(process.resourcesPath, 'bin') : join(app.getAppPath(), 'resources', 'bin');
  const uiaClient = createUiaClient({
    exePath: join(binDir, UIA_CONFIG.exeName),
    whitelistPath: join(binDir, UIA_CONFIG.whitelistName),
    timeoutMs: UIA_CONFIG.requestTimeoutMs,
  });
  const queries = database ? new MessageQueryRepository(database) : null;
  // T5.2 補強（F3〈同名聊天室〉）：DB 的預期內容。聊天室要在名稱完全相同的 DB 聊天室裡，否則回 null（工具回 find_window_target_mismatch）。
  // 每個同名聊天室取最新幾則非系統訊息；文字只在系統內部比對，不寫 log。
  const expectations = (title: string, target: { chatType: string; chatId: string }): ChatContentExpectation | null => {
    if (!queries) return null;
    const same = queries.listTargetsByExactName(title);
    const isTarget = (t: { chatType: string; chatId: string }): boolean => t.chatType === target.chatType && t.chatId === target.chatId;
    const found = same.find(isTarget);
    if (!found) return null;
    const messagesOf = (t: (typeof same)[number], limit: number): StoredMessage[] => queries.queryTargetMessageRows({
      chatType: t.chatType, chatId: t.chatId, excludeKinds: ['event'], limit,
    }).map(({ record }) => record);
    // 純文字訊息（kind = text，沒有收回）新到舊取 `count` 則：收回、刪除的文字不算，往前分頁補足；
    // 讀到最舊仍不足時代表已取完（complete）。分頁數有上限，到上限還沒取完就標成不完整，比對時一律拒絕。
    const plainTextsOf = (t: (typeof same)[number], count: number): { recent: ExpectedMessage[]; recentComplete: boolean } =>
      collectPlainTexts<{ occurredAt: string; messageId: string }>((after) => queries.queryTargetMessageRows({
        chatType: t.chatType, chatId: t.chatId, kinds: ['text'], limit: UIA_CONFIG.plainTextPageSize, ...(after ? { after } : {}),
      }), count, UIA_CONFIG.plainTextPageSize, UIA_CONFIG.plainTextMaxPages);
    const targetMessages = messagesOf(found, UIA_CONFIG.expectationScanLimit);
    const groupFlag = (chatType: string): boolean | null => UIA_CONFIG.listGroupFlag[chatType] ?? null;
    return {
      chatType: found.chatType,
      target: previewExpectation(targetMessages),
      targetIsGroup: groupFlag(found.chatType),
      // 其他同名聊天室的純文字訊息取到開啟後會讀的項目數：開著的若是它們，畫面上可能出現的訊息都要排除（F3〈同名聊天室〉第 3 項）。
      others: same.filter((t) => !isTarget(t)).map((t) => ({
        isGroup: groupFlag(t.chatType),
        preview: previewExpectation(messagesOf(t, UIA_CONFIG.expectationScanLimit)),
        ...plainTextsOf(t, UIA_CONFIG.chatWindow.verifyItemCount),
      })),
      recent: recentTextMessages(targetMessages, UIA_CONFIG.recentTextMessages),
    };
  };
  const chatWindowFinder = createChatWindowFinder(uiaClient, UIA_CONFIG.chatWindow);
  const findForeground = createSendAction(uiaClient, SEND_CONFIG.sendAction);
  const findTool = createFindChatWindowTool({ expectations, finder: {
    // 記開啟結果、耗時與走的路（route），不記聊天室。
    find: async (title, signal, expectation) => {
      const startedAt = Date.now();
      let route: string | null = null;
      // 切「全部」篩選（F3〈聊天清單搜尋〉）會把 LINE 拉到前景：和送出一樣先記下前景，找完還原。
      const prevForeground = await findForeground.captureForeground(signal).catch(() => null);
      let found: Awaited<ReturnType<typeof chatWindowFinder.find>>;
      try {
        found = await chatWindowFinder.find(title, signal, expectation, { backgroundOnly: true, onRoute: (value) => { route = value; } });
      } finally {
        if (prevForeground !== null) {
          const restored = await findForeground.restoreForeground(prevForeground, signal).catch(() => null);
          // 沒走會切前景的路（切「全部」、訊息搜尋）時 skip_user_moved 只表示 LINE 本來就不在前景，記 not_needed（同送出）。
          const broughtFront = route === 'all' || route === 'message';
          if (restored) {
            logger.info('send', 'foreground', { decision: !broughtFront && restored.decision === 'skip_user_moved' ? 'not_needed' : restored.decision,
              restored: restored.restored, method: restored.method, action: 'find' });
          }
        }
      }
      logger.info('send', 'chat_window', found.ok
        ? { ok: true, window: found.window, alreadyOpen: found.alreadyOpen, route, elapsedMs: Date.now() - startedAt, action: 'find' }
        : { ok: false, code: found.code, cause: found.cause ?? null, route, elapsedMs: Date.now() - startedAt, action: 'find' });
      return found;
    },
  } });
  // T5.2：find_chat_window 有傳 chatType + chatId 時檢查那個聊天室；只帶名稱時，系統用名稱在 DB 找出同名的聊天室
  // （標題、暱稱、顯示名稱完全相同），每一個都要通過權限判斷。找不到或 DB 開啟失敗時回空陣列，權限判斷拒絕（fail-closed）。
  const resolveTarget = (call: PermissionToolCall): ResolvedTargets => {
    const direct = targetFromArguments(call.arguments);
    if (call.toolName !== 'find_chat_window' || direct) return direct;
    const title = call.arguments['title'];
    if (!queries || typeof title !== 'string' || title.trim().length === 0) return [];
    return queries.listTargetsByExactName(title);
  };
  // T5.3～T5.5：send_to_target 與 confirm 等級的核准。DB 開啟失敗時不註冊（send_log、pending_sends 都在 DB）。
  const send = database && queries ? createSendWiring(database, binDir, permissionStore, expectations, queries) : null;
  const dispatcher = new McpDispatcher({
    config: { protocolVersion: MCP_CONFIG.protocolVersion, serverInfo: { name: MCP_CONFIG.serverName, version: app.getVersion() } },
    tools: createToolRegistry([...readTools, findTool, ...(send ? [send.tool, send.deleteTool] : []),
      ...(database && queries ? createCallWiring(database, binDir, permissionStore, queries) : []),
      ...(database ? [createRegistrationWiring(database)] : [])]),
    rateLimiter: new SlidingWindowRateLimiter(MCP_CONFIG.rateLimit),
    guard: createPermissionGuard({ store: permissionStore, config: PERMISSION_CONFIG, resolveTarget }),
    ...(send ? { approval: send.approval } : {}),
    onDiagnostic: (code) => logger.warn('mcp', 'failed', { code }),
    // T8.1：錯誤回應的 data.description 用目前的介面語言（F7）；message 仍是代碼（F4）。
    describeError: (code) => t(currentLocale, `mcpError.${code}`),
    // F9 agent 登記：token 只對登記時的 LINE 帳號有效。DB 沒有開啟時只認得 LineBridge 啟動的 agent。
    identify: (authorization) => {
      const registrations = database ? new AgentRegistrationRepository(database) : null;
      const identity = identifyAgent(bearerToken(authorization), {
        findByHash: (hash) => registrations?.findByTokenHash(hash) ?? null,
        currentAccountKey,
        launchedToken: launchedAgentToken,
        launchedName: 'LineBridge agent',
      });
      if (identity.status === 'registered' && identity.agentId !== LAUNCHED_AGENT_ID) {
        try { registrations?.touch(identity.agentId, Date.now()); } catch { /* 最後使用時間寫不進去不影響呼叫。 */ }
      }
      return identity;
    },
  });
  // settings 是預設 port 時不指定 port，讓照搬的 start() 在 EADDRINUSE 時改用隨機 port（F4〈Transport〉、LINEJS mcpHttpPort 未設定的行為）。
  const server = new McpHttpServer(dispatcher, {
    unref: true,
    sendToolNames: MCP_CONFIG.sendToolNames,
    onDiagnostic: () => logger.warn('mcp', 'failed', { code: 'mcp_transport_failed' }),
    ...(settings.mcpPort === DEFAULT_MCP_PORT ? {} : { port: settings.mcpPort }),
  });
  mcpServer = server;
  await server.start();
  logger.info('mcp', 'listening', { port: server.status().port });
}

// 到這裡一定已取得單一執行個體鎖（沒有取得時在檔案開頭就結束了）。
{
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  // 視窗都關閉時仍留在系統匣，只有從系統匣選單結束。
  app.on('window-all-closed', () => undefined);

  // 先停止同步（abort 目前的匯入或監控、等它結束），再關閉 DB。
  let shuttingDown = false;
  app.on('will-quit', (event) => {
    if (shuttingDown) return;
    shuttingDown = true;
    event.preventDefault();
    // 0.1.24：記錄結束花了多久（系統匣「結束」後程序要等同步、附件收集停止，最多約 30 秒），診斷「按了結束沒反應」用。
    const quitStartedAt = Date.now();
    logger.info('app', 'quitting');
    // T3.1：先停止 MCP（不再收新的 request、中止進行中的 request），DB 關閉前等它結束。
    // F9：agent 先停（中止這一輪、結束程序），工具詢問全部取消。
    permissionQuestions.cancelAll();
    registrationRequests.cancelAll();
    const agentStopped = (agentRunner?.halt() ?? Promise.resolve()).catch(() => undefined);
    callWatcher?.stop();
    void callStream?.shutdown().catch(() => undefined);
    const mcpStopped = agentStopped.then(() => mcpServer?.shutdown()).catch(() => undefined);
    // M2 里程碑審查：中止啟動中的工作（建立 importer、讀取帳號）並等它結束，再停止已建立的匯入或監控。
    syncStartAbort.abort();
    const syncStartStopped = Promise.all([syncStarting ?? Promise.resolve(), syncSupervisor?.shutdown() ?? Promise.resolve()])
      .catch(() => undefined);
    thumbProbeAbort.abort();
    stopThumbProbe?.();
    compactionAbort.abort();
    void syncStartStopped.then(() => officialSync?.shutdown()).catch(() => undefined)
      .then(() => compaction).catch(() => undefined)
      // T2.4：附件收集在 DB 關閉前停止（LINEJS stopAttachmentService；最多等 30 秒）。
      .then(() => attachments?.shutdown()).catch(() => undefined).then(() => mcpStopped).finally(() => {
      mcpServer = null;
      attachments = null;
      officialSync = null;
      database?.close();
      database = null;
      logger.info('app', 'quit ready', { elapsedMs: Date.now() - quitStartedAt });
      // 〔補強〕0.1.34：清理很快結束時（例如換帳號後同步和 MCP 已停），這裡仍在 will-quit 的同一輪；
      // Electron 這時還沒清掉「結束中」的旗標，app.quit() 會被忽略，程式留在系統匣。延到下一輪再結束。
      setImmediate(() => app.quit());
    });
  });

  // T4.5：Windows 通知要有 AppUserModelID，和安裝程式建立的捷徑相同（electron-builder.yml 的 appId）。
  app.setAppUserModelId('app.linebridge');
  // T7.2：lb-attachment:// 要在 ready 之前登記權限（LINEJS main.ts 相同）。
  protocol.registerSchemesAsPrivileged([{ scheme: ATTACHMENT_SCHEME, privileges: ATTACHMENT_SCHEME_PRIVILEGES }]);
  void app.whenReady().then(() => {
    logger.info('app', 'started', { version: app.getVersion() });
    database = openAppDatabase();
    if (database) createAgentTrigger(database);
    // F8 檢視器（唯讀）：視窗載入前註冊。DB 開啟失敗時回空結果；附件的圖片、開啟、在資料夾中顯示都回「無法取得」。
    const attachmentFiles = database ? { attachments: new AttachmentRepository(database), attachmentsRoot: paths.attachmentsDir } : null;
    protocol.handle(ATTACHMENT_SCHEME, attachmentFiles
      ? createAttachmentProtocolHandler(attachmentFiles)
      : () => Promise.resolve(new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })));
    registerViewerIpc(ipcMain, createViewerIpcHandlers(database ? new ViewerRepository(database, () => previewLabels(currentLocale)) : null, {
      onError: (code, cause) => logger.warn('viewer', 'failed', { code, cause }),
      ...(attachmentFiles ? { attachments: {
        resolvePath: (attachmentId: string) => resolveAttachmentPath(attachmentFiles, attachmentId),
        open: (path: string) => shell.openPath(path),
        reveal: (path: string) => shell.showItemInFolder(path),
        // T7.3：F1〈附件〉複製時機 3（使用者手動點擊）。collector 在同步啟動後才建立，還沒有時回 null。
        retry: (attachmentId: string) => attachments?.collectFromOfficialCache(attachmentId) ?? Promise.resolve(null),
      } } : {}),
    }));
    // T4.2、T4.3 儀表板：聊天室列表、待核准清單、權限變更（預覽與執行兩步）、同步狀態、送出紀錄、全域停送開關。
    // 權限與停送開關寫入後，MCP 下一次呼叫就讀到新的值。
    registerDashboardIpc(ipcMain, createDashboardIpcHandlers({
      store: database ? createDashboardStore(database) : null,
      listPending: () => approvalBroker?.listPending() ?? [],
      getSyncSnapshot: () => syncSnapshot,
      decidePending: (id, decision) => {
        const broker = approvalBroker;
        if (!broker) return null;
        return decision === 'approve' ? broker.approve(id) : broker.reject(id);
      },
    }, {
      onError: (code, cause) => logger.warn('dashboard', 'failed', { code, cause }),
      // 只記聊天室類型與等級，不記聊天室 id 或名稱。
      onPermissionChanged: ({ chatType, from, to }) => logger.info('dashboard', 'permission', { chatType, from, to }),
      onDefaultPermissionChanged: ({ from, to }) => logger.info('dashboard', 'default permission', { from, to }),
      onSendStoppedChanged: (stopped) => logger.info('dashboard', 'send stopped', { stopped }),
      onPendingDecided: (decision) => logger.info('dashboard', 'pending decided', { decision }),
    }));
    // T4.4 資料管理與 MCP client 設定。
    registerDataIpc(ipcMain, createDataIpcHandlers({
      dataDir: paths.dataDir,
      clearItems: clearDataItems(paths),
      openFolder: () => shell.openPath(paths.dataDir),
      requestClear,
      mcpClients: {
        preview: (client) => mcpLocalClients.previewConnect(client),
        apply: (plan) => mcpLocalClients.applyConnect(plan),
        commands: () => mcpLocalClients.setupCommands(),
      },
      setLocale: applyLocale,
    }, {
      onError: (code, cause) => logger.warn('data', 'failed', { code, cause }),
      onMcpConfigWritten: (client) => logger.info('mcp', 'client config written', { client }),
    }));
    // T8.3 新版提示：啟動時讀一次發佈資料夾的版本檔。失敗時不顯示提示，只記代碼。
    const updateStatus: Promise<UpdateStatus> = checkForUpdate({ ...UPDATE_CONFIG, currentVersion: app.getVersion() }).then((result) => {
      if (!result.ok) {
        logger.info('update', 'check failed', { code: result.code, cause: result.cause });
        return { state: 'none' };
      }
      logger.info('update', 'checked', { state: result.state });
      return result.state === 'available'
        ? { state: 'available', currentVersion: result.currentVersion, latestVersion: result.latestVersion, file: result.file }
        : { state: 'none' };
    });
    registerUpdateIpc(ipcMain, createUpdateIpcHandlers({
      getStatus: () => updateStatus,
      openFolder: () => shell.openPath(UPDATE_CONFIG.folder),
    }, {
      onError: (code, cause) => logger.warn('update', 'failed', { code, cause }),
    }));
    // F9「來電與 agent」分頁、工具詢問卡片、「可接聽」開關。log 只記欄位名稱、決定與聊天室類型。
    registerAgentIpc(ipcMain, createAgentIpcHandlers(createAgentIpcDeps(database), {
      onError: (code, cause) => logger.warn('agent', 'ipc failed', { code, cause }),
      onConfigChanged: (fields) => logger.info('agent', 'config written', { fields: fields.join(',') }),
      onQuestionDecided: (decision) => logger.info('agent', 'question decided', { decision }),
      onCallAnswerChanged: ({ chatType, on }) => logger.info('call', 'answer switch', { chatType, on }),
      onCaptureDeviceChanged: () => logger.info('call', 'capture device written'),
      onRegistrationChanged: ({ action, accountFolder }) => {
        logger.info('agent', 'registration', { action, folder: accountFolder });
        // token 只在登記完成的視窗顯示一次：視窗被隱藏時（0.1.27 測試電腦實測）帶到前面，畫面才會更新。
        if (action === 'register') showWindow();
      },
    }));
    permissionQuestions.onChange(() => eventBus.emit({ type: 'agentQuestionsChanged' }));
    registrationRequests.onChange(() => {
      eventBus.emit({ type: 'agentQuestionsChanged' });
      // 登記要求要使用者回答：有新的一筆時把主視窗帶到前面（卡片在「狀態」頁）。
      if (registrationRequests.list().length > 0) showWindow();
    });
    // MCP 錯誤說明會用到介面語言，所以在啟動 MCP 之前決定。
    currentLocale = resolveLocale();
    // T3.1：DB 開啟之後啟動 MCP。操作工具（F3）不依賴 DB，所以 DB 開啟失敗時也啟動。
    startMcpServer().catch((err: unknown) => {
      logger.error('mcp', 'start failed', { code: syncLogCode((err as NodeJS.ErrnoException).code, 'mcp_start_failed') });
    });
    mainWindow = createWindow(currentLocale);
    // T4.1：儀表板事件轉給視窗；視窗已關閉（destroyed）時略過。
    forwardDashboardEvents((listener) => eventBus.subscribe(listener), (channel, event) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, event);
    });
    tray = createTray(currentLocale);
    // T4.5：有待確認的送出時跳出 Windows 通知（F6）；按通知打開視窗。
    const notifyStore = database ? new DashboardRepository(database) : null;
    eventBus.subscribe((event) => {
      if (event.type !== 'pendingSendCreated') return;
      let title = '';
      try {
        title = notifyStore?.getChat(event.chatType, event.chatId)?.title ?? '';
      } catch {
        // 讀不到名稱時通知不寫聊天室名稱。
      }
      showPendingNotification(currentLocale, title);
    });
    if (database) {
      syncStarting = startOfficialSync(database).catch((err: unknown) => {
        logger.error('sync', 'start failed', { code: syncLogCode((err as Error).message, 'sync_start_failed') });
      });
    }
  });
}

export { tray };
