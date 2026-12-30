-- 〔補強〕觀察列不重複存訊息的原始資料：external_source_observations.normalized_payload 的 nativePayload
-- 與 messages.raw 的 native 相同時，改存 nativePayloadRef（sourceDigest、encoding），讀取時從訊息補回。
-- 舊資料由程式在背景分批整理，進度記在 meta（整理完刪除）。版本號提高後，舊版程式不會開啟這份 DB。
INSERT INTO meta (key, value) VALUES ('observation_payload_compaction', '{"afterRowId":0}')
  ON CONFLICT (key) DO NOTHING;
