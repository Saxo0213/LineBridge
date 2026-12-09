-- F9〈agent 登記〉：外部 agent 登記後才能接聽、開鏡頭、取得通話串流。登記跟著 LINE 帳號（每個帳號的 DB 各自一份）。
-- token 只存 SHA-256；原文只在登記時顯示一次。token 只對登記時的 LINE 帳號有效（account_key 不同時拒絕）。

CREATE TABLE agent_registrations (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  token_hash text NOT NULL UNIQUE,
  -- 登記時的 LINE 帳號：accounts.json 的帳號鍵與資料夾名稱（例如 a1）。
  account_key text NOT NULL,
  account_folder text NOT NULL,
  created_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  last_used_at integer
);

-- 通話紀錄註記是哪個 agent（id；LineBridge 啟動的 agent 是 'launched'；沒有登記是 NULL）。
ALTER TABLE call_log ADD COLUMN agent_id text;
