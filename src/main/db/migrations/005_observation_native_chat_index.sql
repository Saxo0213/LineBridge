-- 來源：D:\LINEJS\packages\database\migrations\182_external_observation_native_chat_index.sql（PostgreSQL ->> 改成 SQLite json_extract）。
-- 指紋比對的 presence window 依 nativeConversationId 找這個聊天室的 observation。
CREATE INDEX IF NOT EXISTS external_source_observations_native_chat_idx
  ON external_source_observations (source_id, generation, json_extract(normalized_payload, '$.nativeConversationId'));
