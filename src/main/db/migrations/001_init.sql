-- LineBridge 001_init
-- 來源：D:\LINEJS\packages\database\migrations 的 001、002、003、021、023、024、028、030、032、033、034、035、037、044、045、046、089、123、153、155，
-- 合併成最終狀態。逐欄判定與理由見 docs/reference/migration-map.md；型別轉換依 docs/specs/F2-sqlite-schema.md〈型別轉換規則〉。
-- 共通轉換：
--   - 移除 account_id 以及含它的鍵。
--   - jsonb → TEXT；timestamptz → INTEGER（ms）；bigint、integer → INTEGER；uuid → TEXT（應用層 crypto.randomUUID()）；boolean → INTEGER 0/1。
--   - DEFAULT now() → DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))。
--   - regex CHECK、jsonb 形狀 CHECK 移到應用層 zod。
-- DEFERRABLE：LINEJS 唯一的 DEFERRABLE FK 是 line_accounts_selected_source_fk，隨 line_accounts 刪除；
--   沿用的表沒有 DEFERRABLE FK，所以本檔不需要 DEFERRABLE INITIALLY DEFERRED。
-- PRAGMA foreign_keys=ON、journal_mode=WAL 由 connection 設定，不寫在 migration。

-- ── 聊天室與人 ──────────────────────────────────────────────

CREATE TABLE conversations (
  chat_type text NOT NULL CHECK (chat_type IN ('direct', 'group', 'room', 'community', 'thread')),
  chat_id text NOT NULL,
  title text NOT NULL DEFAULT '',
  unread_count integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  -- 032：鍵集合 midType／parentChatId／communityId 與各值型別移到 zod，這裡只確認是 JSON 物件。
  native_metadata text NOT NULL DEFAULT '{"midType":null,"parentChatId":null,"communityId":null}'
    CHECK (json_valid(native_metadata) AND json_type(native_metadata) = 'object'),
  picture_path text,
  -- 123：NULL 表示 LINE 沒有提供。
  can_add_member_as_friend integer CHECK (can_add_member_as_friend IN (0, 1)),
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (chat_type, chat_id)
);

CREATE TABLE conversation_members (
  chat_type text NOT NULL CHECK (chat_type IN ('direct', 'group', 'room', 'community', 'thread')),
  chat_id text NOT NULL,
  member_id text NOT NULL,
  display_name text,
  picture_path text,
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (chat_type, chat_id, member_id),
  FOREIGN KEY (chat_type, chat_id) REFERENCES conversations (chat_type, chat_id) ON DELETE CASCADE
);

-- 037、046
CREATE TABLE line_contacts (
  mid text NOT NULL CHECK (mid <> '' AND length(mid) <= 512),
  display_name text CHECK (display_name IS NULL OR (display_name <> '' AND length(display_name) <= 256)),
  nickname text CHECK (nickname IS NULL OR (nickname <> '' AND length(nickname) <= 256)),
  native_type integer,
  native_status integer,
  picture_path text,
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (mid)
);
-- 037 COMMENT：display_name 是 LINE 個人資料名稱；nickname 是帳號擁有者在本機設定的名稱（官方 _contact._displayNameOverridden）。

-- ── 訊息 ──────────────────────────────────────────────────

CREATE TABLE messages (
  message_id text NOT NULL,
  event_id text NOT NULL,
  chat_type text NOT NULL CHECK (chat_type IN ('direct', 'group', 'room', 'community', 'thread')),
  chat_id text NOT NULL,
  sender_id text NOT NULL,
  kind text NOT NULL,
  text_content text,
  content text,
  content_rule_version integer NOT NULL DEFAULT 0,
  reply_to_message_id text,
  mention_ids text NOT NULL DEFAULT '[]',
  mention_ranges text NOT NULL DEFAULT '[]',
  ingestion_source text NOT NULL CHECK (ingestion_source IN ('live', 'history')),
  occurred_at integer NOT NULL,
  raw text NOT NULL,
  recalled_at integer,
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (chat_type, chat_id, message_id),
  -- LINEJS 的 PK (account_id, message_id) 去掉 account_id；message_revisions、message_source_provenance 用它當 FK。
  UNIQUE (message_id),
  FOREIGN KEY (chat_type, chat_id) REFERENCES conversations (chat_type, chat_id) ON DELETE CASCADE
);

-- 001；〔補強〕S1：content、reason、digest
CREATE TABLE message_revisions (
  revision_id text NOT NULL PRIMARY KEY,
  message_id text NOT NULL,
  text_content text,
  content text,
  raw text,
  reason text NOT NULL CHECK (reason IN ('edit', 'recall', 'content_change', 'reproject')),
  digest text NOT NULL,
  revised_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  UNIQUE (message_id, digest),
  FOREIGN KEY (message_id) REFERENCES messages (message_id) ON DELETE CASCADE
);

-- 001、002、003、035；download_* 租約欄位刪除（見 migration-map 1.5）
CREATE TABLE attachments (
  attachment_id text NOT NULL PRIMARY KEY,
  external_attachment_id text NOT NULL,
  chat_type text NOT NULL CHECK (chat_type IN ('direct', 'group', 'room', 'community', 'thread')),
  chat_id text NOT NULL,
  message_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'file')),
  name text,
  mime_type text,
  size_bytes integer CHECK (size_bytes >= 0),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'downloading', 'ready', 'failed', 'expired')),
  relative_path text,
  sha256 text,
  error text,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  retry_after integer,
  expires_at integer,
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  CHECK (status <> 'ready' OR (relative_path IS NOT NULL AND sha256 IS NOT NULL)),
  UNIQUE (chat_type, chat_id, message_id, external_attachment_id),
  -- 〔補強〕S4：LINEJS 為 ON DELETE CASCADE，改為 RESTRICT。
  FOREIGN KEY (chat_type, chat_id, message_id) REFERENCES messages (chat_type, chat_id, message_id) ON DELETE RESTRICT
);

-- 153、155；audit trigger 擴充刪除
CREATE TABLE external_attachment_sources (
  attachment_id text NOT NULL PRIMARY KEY REFERENCES attachments (attachment_id) ON DELETE CASCADE,
  original_cache_path text,
  source_kind text CHECK (source_kind IN ('saved', 'original', 'original_preview', 'thumbnail')),
  source_status text NOT NULL CHECK (source_status IN ('ready', 'thumb_ready', 'not_cached', 'hmac_failed', 'key_missing', 'format_invalid')),
  thumbnail_relative_path text,
  thumbnail_sha256 text,
  checked_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

-- ── 同步紀錄（023、024、028、030、033、034、045）────────────────
-- line_account_sources 刪除，所以 source_id／generation 不再有 FK；64-hex digest 格式改由 zod 檢查。

CREATE TABLE external_source_batches (
  source_id text NOT NULL,
  generation integer NOT NULL,
  batch_id text NOT NULL,
  payload_digest text NOT NULL,
  result text NOT NULL,
  committed_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (source_id, generation, batch_id)
);

CREATE TABLE external_source_observations (
  source_id text NOT NULL,
  generation integer NOT NULL,
  observation_id text NOT NULL,
  batch_id text NOT NULL,
  canonical_message_id text,
  normalized_digest text NOT NULL,
  normalized_payload text NOT NULL,
  status text NOT NULL CHECK (status IN ('STAGED', 'PROJECTED', 'CONFLICT')),
  conflict_reason text,
  redacted integer NOT NULL DEFAULT 1 CHECK (redacted IN (0, 1)),
  observed_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (source_id, generation, observation_id),
  FOREIGN KEY (source_id, generation, batch_id)
    REFERENCES external_source_batches (source_id, generation, batch_id) ON DELETE CASCADE
);

CREATE TABLE external_source_checkpoints (
  source_id text NOT NULL PRIMARY KEY,
  generation integer NOT NULL,
  cursor text NOT NULL,
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  initial_import_complete integer NOT NULL DEFAULT 0 CHECK (initial_import_complete IN (0, 1)),
  committed_count integer NOT NULL DEFAULT 0 CHECK (committed_count >= 0),
  high_water text,
  eligible_count integer CHECK (eligible_count IS NULL OR eligible_count >= 0),
  import_schema_version text,
  snapshot_digest text
);

CREATE TABLE external_source_conflicts (
  source_id text NOT NULL,
  generation integer NOT NULL,
  observation_id text NOT NULL,
  batch_id text NOT NULL,
  canonical_message_id text,
  normalized_digest text NOT NULL,
  normalized_payload text NOT NULL,
  conflict_reason text NOT NULL CHECK (conflict_reason IN ('SOURCE_ID_REUSED_WITH_CHANGED_DIGEST', 'CANONICAL_ARCHIVE_MISMATCH')),
  redacted integer NOT NULL DEFAULT 1 CHECK (redacted IN (0, 1)),
  observed_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (source_id, generation, observation_id, batch_id),
  FOREIGN KEY (source_id, generation, observation_id)
    REFERENCES external_source_observations (source_id, generation, observation_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id, generation, batch_id)
    REFERENCES external_source_batches (source_id, generation, batch_id) ON DELETE CASCADE
);

CREATE TABLE message_source_provenance (
  message_id text NOT NULL,
  source_id text NOT NULL,
  generation integer NOT NULL,
  observation_id text NOT NULL,
  -- LineBridge 只寫 EXTERNAL_MONITOR；保留完整清單讓照搬的寫入邏輯不用改。
  origin text NOT NULL CHECK (origin IN ('SYSTEM_LOGIN_LIVE', 'SYSTEM_LOGIN_HISTORY', 'EXTERNAL_MONITOR')),
  redacted integer NOT NULL CHECK (redacted IN (0, 1)),
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (source_id, generation, observation_id),
  FOREIGN KEY (message_id) REFERENCES messages (message_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id, generation, observation_id)
    REFERENCES external_source_observations (source_id, generation, observation_id) ON DELETE CASCADE
);

CREATE TABLE native_source_catalog_records (
  source_id text NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  table_name text NOT NULL CHECK (table_name IN (
    '_chat', '_chatOption', '_contact', '_profile', '_profileMappedId', '_groupChat', '_room', '_square',
    '_squareChat', '_squareMember', '_squareThread', '_squareBot', '_buddyDetail', '_buddyStatusBar',
    '_message_sticker', '_stickerProductNew', '_sticker_history', '_sticonProduct', '_sticon_mapping'
  )),
  record_key text NOT NULL CHECK (record_key <> ''),
  source_digest text NOT NULL,
  -- 045：format 1（dpapi）／format 2（plain）信封結構移到 zod，這裡只確認是合法 JSON。
  native_payload text NOT NULL CHECK (json_valid(native_payload)),
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (source_id, generation, table_name, record_key)
);
-- 045 COMMENT：官方 LINE 目錄資料列，依來源 generation 分組；信封可能是受保護或明文的列。

-- ── LineBridge 自有表（F2〈LineBridge 自有表〉）─────────────────

CREATE TABLE meta (
  key text NOT NULL PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE settings (
  key text NOT NULL PRIMARY KEY,
  value text NOT NULL
);

-- F5：沒有資料列的聊天室視為 read。不設 FK，清除後重新匯入時權限仍保留。
CREATE TABLE permissions (
  chat_type text NOT NULL,
  chat_id text NOT NULL,
  level text NOT NULL CHECK (level IN ('hidden', 'read', 'confirm', 'auto')),
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (chat_type, chat_id)
);

CREATE TABLE pending_sends (
  id text NOT NULL PRIMARY KEY,
  chat_type text NOT NULL,
  chat_id text NOT NULL,
  items_json text NOT NULL CHECK (json_valid(items_json)),
  requested_at integer NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'expired')),
  decided_at integer
);

CREATE TABLE send_log (
  -- id > 0：BEFORE INSERT 裡尚未分配的自動編號是 -1，禁止 id ≤ 0 才不會讓 send_log_no_replace 誤判。
  id integer PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  chat_type text NOT NULL,
  chat_id text NOT NULL,
  text text,
  requested_at integer NOT NULL,
  state text NOT NULL CHECK (state IN ('queued', 'sent', 'confirmed', 'failed', 'unknown', 'skipped', 'denied', 'rejected', 'expired')),
  message_id text,
  error text
);

-- ── 索引 ─────────────────────────────────────────────────

CREATE INDEX messages_chronology_idx ON messages (chat_type, chat_id, occurred_at DESC, message_id DESC);
CREATE INDEX messages_sender_date_idx ON messages (sender_id, occurred_at DESC);
-- 044：jsonb 運算子改 json_extract／json_type。
CREATE INDEX messages_content_reprojection_idx
  ON messages (json_extract(raw, '$.message.contentType'), content_rule_version)
  WHERE json_type(raw, '$.message') IS NOT NULL OR json_type(raw, '$.native') IS NOT NULL;
-- F2〈索引〉新增
CREATE INDEX messages_created_idx ON messages (chat_type, chat_id, created_at);

CREATE INDEX message_revisions_message_idx ON message_revisions (message_id, revised_at);

CREATE INDEX attachments_message_idx ON attachments (chat_type, chat_id, message_id);
CREATE INDEX attachments_recovery_idx ON attachments (status, retry_after, expires_at)
  WHERE status IN ('queued', 'downloading', 'failed');
CREATE INDEX attachments_status_idx ON attachments (status);

CREATE INDEX external_source_observations_projection_idx
  ON external_source_observations (source_id, generation, status, observed_at);
CREATE INDEX external_source_conflicts_observed_idx
  ON external_source_conflicts (source_id, generation, observed_at);
CREATE INDEX message_source_provenance_external_attachment_idx
  ON message_source_provenance (message_id) WHERE origin = 'EXTERNAL_MONITOR';

-- ── Trigger ───────────────────────────────────────────────

-- 089 set_message_recalled_at（PL/pgSQL BEFORE UPDATE）改寫。
-- SQLite trigger 不能指定 NEW.recalled_at，改成 AFTER UPDATE 再更新同一列。
-- recursive_triggers 預設關閉，trigger 內的 UPDATE 不會再觸發自己。
-- 規則同 089：新 content.type 為 unsent 且舊的不是 → 現在時間；兩者都是 unsent → 保留舊值；新的不是 → NULL。INSERT 不設定。
CREATE TRIGGER messages_set_recalled_at
AFTER UPDATE ON messages
FOR EACH ROW
BEGIN
  UPDATE messages SET recalled_at = CASE
    WHEN json_extract(NEW.content, '$.type') = 'unsent' THEN
      CASE WHEN json_extract(OLD.content, '$.type') IS NOT 'unsent'
        THEN CAST(unixepoch('subsec') * 1000 AS INTEGER)
        ELSE OLD.recalled_at END
    ELSE NULL
  END
  WHERE rowid = NEW.rowid;
END;

-- F2：send_log 只能新增。
CREATE TRIGGER send_log_no_update
BEFORE UPDATE ON send_log
BEGIN
  SELECT RAISE(ABORT, 'send_log is append-only');
END;

CREATE TRIGGER send_log_no_delete
BEFORE DELETE ON send_log
BEGIN
  SELECT RAISE(ABORT, 'send_log is append-only');
END;

-- INSERT OR REPLACE 會先刪掉舊列；recursive_triggers 關閉時，這個隱含刪除不會觸發上面的 DELETE trigger，
-- 所以另外擋下「新增已存在的 id」。不開 recursive_triggers，避免影響 messages_set_recalled_at。
-- 一般新增不指定 id，由 AUTOINCREMENT 產生，不會命中這個條件。
CREATE TRIGGER send_log_no_replace
BEFORE INSERT ON send_log
WHEN EXISTS (SELECT 1 FROM send_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'send_log is append-only');
END;
