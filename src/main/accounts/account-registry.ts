// M12：每個官方 LINE 帳號一個資料夾（accounts\a1、accounts\a2…）。
// 對照表 accounts.json 記錄「帳號鍵 → 資料夾」與目前使用的資料夾。帳號鍵是 MID 的 SHA-256 前 16 個 hex，不存 MID 本身。
// 純函式（解析、決定、套用）和檔案操作（讀寫對照表、搬移舊資料）分開；檔案操作只在 src/main/index.ts 啟動時呼叫。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface AccountRegistry {
  /** 目前使用的帳號資料夾。 */
  active: string;
  /** 帳號鍵 → 資料夾。 */
  accounts: Record<string, string>;
}

/** 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）。 */
export const ACCOUNT_ERROR_CODES = ['account_registry_invalid', 'account_registry_write_failed', 'account_migrate_failed'] as const;
export type AccountErrorCode = (typeof ACCOUNT_ERROR_CODES)[number];

const FOLDER_PATTERN = /^a[1-9][0-9]{0,5}$/;
const KEY_PATTERN = /^[0-9a-f]{16}$/;

export function accountKey(mid: string): string {
  return createHash('sha256').update(mid, 'utf8').digest('hex').slice(0, 16);
}

export function isAccountFolder(value: unknown): value is string {
  return typeof value === 'string' && FOLDER_PATTERN.test(value);
}

/** 解析 accounts.json；格式不對回 null（呼叫端不覆寫原檔）。 */
export function parseRegistry(text: string): AccountRegistry | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!isAccountFolder(r['active']) || typeof r['accounts'] !== 'object' || r['accounts'] === null || Array.isArray(r['accounts'])) return null;
  const accounts: Record<string, string> = {};
  for (const [key, folder] of Object.entries(r['accounts'] as Record<string, unknown>)) {
    if (!KEY_PATTERN.test(key) || !isAccountFolder(folder)) return null;
    accounts[key] = folder;
  }
  return { active: r['active'], accounts };
}

/** 新帳號用的資料夾：比對照表和磁碟上已有的資料夾編號都大 1。 */
export function nextFolder(registry: AccountRegistry, existingFolders: readonly string[]): string {
  const numbers = [registry.active, ...Object.values(registry.accounts), ...existingFolders]
    .filter(isAccountFolder).map((folder) => Number(folder.slice(1)));
  return `a${Math.max(0, ...numbers) + 1}`;
}

export type AccountDecision =
  | { action: 'ok' }
  | { action: 'bind' }
  | { action: 'switch'; folder: string; created: boolean };

/**
 * 讀到官方 LINE 目前的帳號後，決定要不要換資料夾。
 * - key：目前帳號的帳號鍵。
 * - databaseKey：目前資料夾的資料庫已綁定的帳號鍵（meta 的選定來源）；還沒綁定是 null。
 * 規則：
 * 1. 對照表有這個帳號：就是目前資料夾 → ok；是別的資料夾 → switch（不建立）。
 * 2. 對照表沒有這個帳號：目前資料夾沒有被別的帳號用過（對照表沒有、資料庫也沒綁定，或綁定的就是它）→ bind；
 *    否則 → switch 到新資料夾。
 */
export function decideAccount(registry: AccountRegistry, key: string, databaseKey: string | null,
  existingFolders: readonly string[]): AccountDecision {
  const mapped = registry.accounts[key];
  if (mapped !== undefined) return mapped === registry.active ? { action: 'ok' } : { action: 'switch', folder: mapped, created: false };
  const activeOwner = Object.entries(registry.accounts).find(([, folder]) => folder === registry.active)?.[0] ?? null;
  const owner = activeOwner ?? databaseKey;
  if (owner === null || owner === key) return { action: 'bind' };
  return { action: 'switch', folder: nextFolder(registry, existingFolders), created: true };
}

/** 套用決定後的對照表（ok 時原樣傳回）。 */
export function applyDecision(registry: AccountRegistry, key: string, decision: AccountDecision): AccountRegistry {
  if (decision.action === 'ok') return registry;
  if (decision.action === 'bind') return { active: registry.active, accounts: { ...registry.accounts, [key]: registry.active } };
  return { active: decision.folder, accounts: { ...registry.accounts, [key]: decision.folder } };
}

// ---- 檔案操作 ----

export type RegistryRead = { ok: true; registry: AccountRegistry | null } | { ok: false; code: AccountErrorCode };

/** 讀對照表。檔案不存在 → registry null；讀到但格式不對 → account_registry_invalid。 */
export function readRegistry(file: string): RegistryRead {
  if (!existsSync(file)) return { ok: true, registry: null };
  try {
    const registry = parseRegistry(readFileSync(file, 'utf8'));
    return registry ? { ok: true, registry } : { ok: false, code: 'account_registry_invalid' };
  } catch {
    return { ok: false, code: 'account_registry_invalid' };
  }
}

export function writeRegistry(file: string, registry: AccountRegistry): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
}

/** accounts\ 底下已有的帳號資料夾名稱。 */
export function listAccountFolders(accountsDir: string): string[] {
  try {
    return readdirSync(accountsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isAccountFolder(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

export interface LegacyMoveResult {
  /** 搬進帳號資料夾的項目名稱（只有名稱，不含路徑）。 */
  moved: string[];
  failed: { item: string; code: string }[];
}

/**
 * 0.1.21 以前的資料（資料目錄最上層的 linebridge.db、-wal、-shm、attachments）搬進 accounts\<folder>\。
 * 只搬不刪：來源存在、目的地不存在才搬（rename，同一個磁碟）；目的地已存在就留在原處。
 * 每一項獨立，某一項失敗不影響其他項，下次啟動會再試。
 */
export function moveLegacyData(dataDir: string, accountDir: string, items: readonly string[]): LegacyMoveResult {
  const result: LegacyMoveResult = { moved: [], failed: [] };
  const pending = items.filter((item) => existsSync(join(dataDir, item)));
  if (pending.length === 0) return result;
  try {
    mkdirSync(accountDir, { recursive: true });
  } catch (err) {
    return { moved: [], failed: pending.map((item) => ({ item, code: codeOf(err) })) };
  }
  for (const item of pending) {
    const target = join(accountDir, item);
    if (existsSync(target)) continue;
    try {
      renameSync(join(dataDir, item), target);
      result.moved.push(item);
    } catch (err) {
      result.failed.push({ item, code: codeOf(err) });
    }
  }
  return result;
}

function codeOf(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(code) ? code : 'account_migrate_failed';
}
