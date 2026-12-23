# LineBridge

[English](README.md) | **繁體中文** | [日本語](README.ja.md) | [한국어](README.ko.md)

LineBridge 與 LY Corporation 及 LINE 沒有任何關係，也未獲其認可或支持。

LineBridge 是 Windows 上的本機 MCP server，讓你的 AI agent 透過你電腦上的官方 Windows LINE 讀取訊息、找到聊天室，並代你送出文字和檔案。所有資料都留在你的電腦上。

## 需求
- Windows 10 或 11（x64）。
- 已安裝並登入官方 Windows 版 LINE。LineBridge 使用目前登入的那個帳號。
- 用 stdio 連線的 agent（例如 Claude Code）需要 Node.js（命令列可以執行 `node`）。

## 安裝與執行
1. 從 [Releases](https://github.com/Saxo0213/LineBridge/releases) 下載 `LineBridge-<版本>-win.zip`（或自行建置，見下方）。
2. 解壓縮到任一個資料夾，例如 `D:\Apps\LineBridge`。不需要安裝，也不寫登錄檔。更新時先結束 LineBridge，再把新版 zip 解壓縮覆蓋原本的資料夾。
3. 執行 `LineBridge.exe`。
4. 第一次啟動會從 LINE 的本機資料做初次匯入，儀表板會顯示進度；完成後持續監看新訊息。
5. 關閉視窗時會縮到系統匣繼續執行。要結束，在系統匣圖示按右鍵選「結束」。

儀表板有 English、繁體中文、日本語、한국어 四種介面語言（「狀態」頁的「語言」）。

資料位置：`%LOCALAPPDATA%\LineBridge\`（每個 LINE 帳號一個資料庫、不含聊天內容的執行紀錄、設定）。更新不會刪除這裡的資料。

## 權限
每個聊天室都有權限等級，只能由你在儀表板設定。新的聊天室預設是 `read`。

| 等級 | agent 可以讀 | agent 可以開啟聊天室 | agent 可以送出 |
|---|---|---|---|
| `hidden` | 否（不列出） | 否 | 否 |
| `read` | 是 | 是 | 否 |
| `confirm` | 是 | 是 | 你在儀表板核准後才送出 |
| `auto` | 是 | 是 | 是 |

- 「全域停送」開關打開後，所有聊天室都不能送出。
- 每一次送出（包括被拒絕、逾時、失敗）都記在送出紀錄。

## 連接 agent
LineBridge 在 `127.0.0.1` 開 MCP server（預設 port `38571`，只接受本機連線）。

1. 在儀表板打開「MCP client 設定」。
2. 按「設定 Claude MCP」或「設定 Codex MCP」。確認視窗會列出要寫入的設定檔、項目與備份檔，按「確認」才寫入。
3. 重新啟動 agent。

其他 agent：在同一頁的「其他 agent」複製 MCP 網址、HTTP 設定或 stdio 設定（`mcpServers` JSON；stdio 需要 Node.js），貼到 agent 的 MCP 設定。

主要工具：

| 工具 | 用途 |
|---|---|
| `list_targets` | 列出聊天室 |
| `query_target_messages` | 依聊天室查訊息（可加關鍵字） |
| `query_target_messages_by_time` | 依時間範圍查訊息 |
| `list_active_chats` | 某段時間內有訊息的聊天室 |
| `read_message_attachment` | 取得附件的本機路徑 |
| `find_chat_window` | 在 LINE 中找到並開啟聊天室 |
| `send_to_target` | 對聊天室送出文字或檔案。群組裡寫 `@成員名稱` 會變成 LINE 標註 |
| `delete_message` | 在 LINE 社群（OpenChat）為所有成員刪除一則文字訊息（你的帳號要有刪除權限） |

對 agent 的範例指令：「列出我的 LINE 聊天室，然後摘要『專案』這個聊天室今天的訊息。」

## 語音、視訊通話：agent 要自己建立
**LineBridge 不會自己接電話。** 它沒有語音辨識、語音合成、影像辨識，也不判斷要不要接。它只提供控制工具和即時串流給你自己的 agent。要讓 agent 接電話，你必須自己建立並執行那個 agent。

LineBridge 提供：
- 通話工具：`get_call_state`、`answer_call`、`decline_call`、`hang_up`、`open_call_stream`。
- 事件觸發：來電或收到新訊息時，LineBridge 可以用 ACP 啟動你在儀表板「通訊」頁設定的 agent，把事件交給它。
- 即時串流（只有通話 → agent 一個方向）：`open_call_stream` 回傳本機 WebSocket 網址和只對這一通有效的 token。你會收到 16 kHz PCM16 單聲道的通話聲音；有要求時另外收到 LINE 通話視窗的 JPEG 畫面。不錄音、不存檔。

你要自己準備：
1. **登記 agent**：通話工具需要 token。agent 呼叫 `request_agent_registration`，你在儀表板確認後，agent 拿到 token。token 只能用在登記時的那個 LINE 帳號。
2. **逐個聊天室開放接聽**：「權限」頁的「可接聽」預設全部關閉，只對你選定的聊天室打開。
3. **聲音輸入（LINE → agent）**：安裝虛擬音訊線（例如 VB-CABLE），把 LINE 的喇叭設成它，並在儀表板把它選為「媒體裝置 A（通話聲音）」，LineBridge 從這裡錄音。
4. **聲音輸出（agent → LINE）**：agent 自己把語音播到虛擬麥克風，你在 LINE 設定裡把麥克風設成那個裝置。LineBridge 不經手。
5. **影像輸出**：agent 自己提供虛擬鏡頭，你在 LINE 設定裡選那個鏡頭。LineBridge 不經手。

限制：LineBridge 不能開關鏡頭；視訊通話視窗只能掛斷。群組通話的聲音是所有人的混音；只有群組語音通話讀得到發話者名稱。

## 從原始碼建置
```powershell
npm install
npm run typecheck
npm test
npm run package   # 建置原生小工具，產生 release\LineBridge-<版本>-win.zip
```

## 限制
- 只支援 Windows x64，只支援一個 LINE 帳號（目前登入的那個）。
- LINE 新版本：讀取不需要等 LineBridge 更新。送出或開啟聊天室之前，LineBridge 會拿 LINE 視窗和最接近的已實測版本比對，結構不同就拒絕執行。
- LINE 介面語言：送出與開啟聊天室支援 LINE 的 11 種介面語言。刪除訊息、通話，以及用訊息內容分辨同名聊天室，只在 LINE 設為繁體中文時可用。
- LineBridge 第一次看到時就已收回的訊息，沒有原文。
