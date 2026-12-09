// M12 帳號資料夾：純函式的輸入輸出；moveLegacyData 在暫存資料夾裡斷言搬移結果。
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { accountKey, applyDecision, decideAccount, moveLegacyData, nextFolder, parseRegistry } from '../../src/main/accounts/index.ts';
import {
  DECIDE_CASES,
  EXPECTED_ACCOUNT_DIR_AFTER_MOVE,
  EXPECTED_FAKE_MID_KEY,
  EXPECTED_LEGACY_MOVE,
  EXPECTED_LEGACY_MOVE_TARGET_EXISTS,
  EXPECTED_NOTHING_TO_MOVE,
  EXPECTED_ROOT_AFTER_MOVE,
  EXPECTED_ROOT_AFTER_TARGET_EXISTS,
  FAKE_EXISTING_TARGET_DB,
  FAKE_LEGACY_FILES,
  FAKE_MID,
  LEGACY_ITEMS,
  NEXT_FOLDER_CASES,
  PARSE_REGISTRY_CASES,
} from '../fixtures/account-registry-data.ts';

describe('accountKey', () => {
  it('is the first 16 hex of the SHA-256 of the MID', () => {
    expect(accountKey(FAKE_MID)).toEqual(EXPECTED_FAKE_MID_KEY);
  });
});

describe('parseRegistry', () => {
  it.each(PARSE_REGISTRY_CASES)('$name', ({ text, expected }) => {
    expect(parseRegistry(text)).toEqual(expected);
  });
});

describe('nextFolder', () => {
  it.each(NEXT_FOLDER_CASES)('$name', ({ registry, existing, expected }) => {
    expect(nextFolder(registry, existing)).toEqual(expected);
  });
});

describe('decideAccount and applyDecision', () => {
  it.each(DECIDE_CASES)('$name', ({ registry, key, databaseKey, existing, expected, expectedRegistry }) => {
    const decision = decideAccount(registry, key, databaseKey, existing);
    expect(decision).toEqual(expected);
    expect(applyDecision(registry, key, decision)).toEqual(expectedRegistry);
  });
});

describe('moveLegacyData', () => {
  let root: string | null = null;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = null;
  });
  const setup = (): { dataDir: string; accountDir: string } => {
    root = mkdtempSync(join(tmpdir(), 'lb-accounts-'));
    for (const [relative, contents] of Object.entries(FAKE_LEGACY_FILES)) {
      const file = join(root, ...relative.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents, 'utf8');
    }
    return { dataDir: root, accountDir: join(root, 'accounts', 'a1') };
  };

  it('moves the old database, WAL and attachments into the account folder', () => {
    const { dataDir, accountDir } = setup();
    expect(moveLegacyData(dataDir, accountDir, LEGACY_ITEMS)).toEqual(EXPECTED_LEGACY_MOVE);
    expect(readdirSync(accountDir).sort()).toEqual(EXPECTED_ACCOUNT_DIR_AFTER_MOVE);
    expect(readdirSync(dataDir).sort()).toEqual(EXPECTED_ROOT_AFTER_MOVE);
    expect(readFileSync(join(accountDir, 'attachments', 'x', '1.bin'), 'utf8')).toEqual(FAKE_LEGACY_FILES['attachments/x/1.bin']);
  });

  it('leaves an item in place when the account folder already has it', () => {
    const { dataDir, accountDir } = setup();
    mkdirSync(accountDir, { recursive: true });
    writeFileSync(join(accountDir, 'linebridge.db'), FAKE_EXISTING_TARGET_DB, 'utf8');
    expect(moveLegacyData(dataDir, accountDir, LEGACY_ITEMS)).toEqual(EXPECTED_LEGACY_MOVE_TARGET_EXISTS);
    expect(readdirSync(dataDir).sort()).toEqual(EXPECTED_ROOT_AFTER_TARGET_EXISTS);
    expect(readFileSync(join(accountDir, 'linebridge.db'), 'utf8')).toEqual(FAKE_EXISTING_TARGET_DB);
  });

  it('does nothing when there is no old data', () => {
    const { dataDir, accountDir } = setup();
    moveLegacyData(dataDir, accountDir, LEGACY_ITEMS);
    expect(moveLegacyData(dataDir, accountDir, LEGACY_ITEMS)).toEqual(EXPECTED_NOTHING_TO_MOVE);
  });
});
