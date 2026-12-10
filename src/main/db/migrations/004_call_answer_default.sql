-- F9「接聽權限」預設值：call_answer 的資料列是個別設定（allowed 1 可接聽、0 不可接聽）；沒有資料列的聊天室用
-- settings 的 default_call_answer。原有的資料列都是「開著」，所以預設 1。
ALTER TABLE call_answer ADD COLUMN allowed integer NOT NULL DEFAULT 1 CHECK (allowed IN (0, 1));
