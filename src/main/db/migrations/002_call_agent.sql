-- M11（F9）：來電「可接聽」開關與通話紀錄。agent 設定存在 settings 表的 agent_config（JSON）。

-- 「可接聽」開著的聊天室（有資料列 = 開著）。和 permissions 分開：permissions 沒有資料列代表用預設等級。
CREATE TABLE call_answer (
  chat_type text NOT NULL,
  chat_id text NOT NULL,
  updated_at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  PRIMARY KEY (chat_type, chat_id)
);

-- 通話工具呼叫與串流連線的紀錄。不存聲音、影像或訊息內容。
CREATE TABLE call_log (
  id integer PRIMARY KEY AUTOINCREMENT,
  at integer NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
  call_id text,
  chat_type text,
  chat_id text,
  action text NOT NULL CHECK (action IN ('get_state', 'answer', 'decline', 'hang_up', 'set_camera', 'open_stream', 'stream_connect', 'stream_close')),
  result text NOT NULL
);

CREATE INDEX call_log_at ON call_log(at);
