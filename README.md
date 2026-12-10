# LineBridge

[English](#english) | [繁體中文](#繁體中文)

LineBridge is not affiliated with, endorsed by, or connected to LY Corporation or LINE.

---

## English

LineBridge is a local MCP server for Windows. It lets an agent (Claude Code, Codex) use the official Windows LINE app on your own computer: read messages, find a chat, and send text and files for you. All data stays on your computer.

### Requirements
- Windows 10 or 11, x64.
- The official Windows LINE app, installed and signed in. LineBridge uses the account that is signed in.
- For Claude Code: Node.js (`node` must run from the command line). Codex does not need it.

### Install and run
1. Get `LineBridge-<version>-win.zip` (or build it, see below).
2. Extract it to any folder, for example `D:\Apps\LineBridge`. No installer, no registry entries.
3. Run `LineBridge.exe`.
4. On first start, LineBridge imports the local LINE data. The dashboard shows the progress. After that it watches for new messages.
5. Closing the window keeps LineBridge in the system tray. To quit, right-click the tray icon and choose Quit.

Data folder: `%LOCALAPPDATA%\LineBridge\` (one database per LINE account, logs without chat content, settings).

### Permissions
Every chat has a level. Only you can change it, on the dashboard. New chats start at `read`.

| Level | Agent can read | Agent can open the chat | Agent can send |
|---|---|---|---|
| `hidden` | No (not listed) | No | No |
| `read` | Yes | Yes | No |
| `confirm` | Yes | Yes | Only after you approve on the dashboard |
| `auto` | Yes | Yes | Yes |

- The global "stop sending" switch blocks all sends at once.
- Every send (including denied, expired and failed ones) is recorded in the send log.

### Connect your agent
LineBridge runs an MCP server on `127.0.0.1` (default port `38571`, local connections only).

1. On the dashboard, open "MCP client settings".
2. Click "Set up Claude MCP" or "Set up Codex MCP". A dialog shows the file and the entry it writes, and the backup file. Click Confirm.
3. Restart Claude Code or Codex.

Main tools:

| Tool | Use |
|---|---|
| `list_targets` | List chats |
| `query_target_messages` | Read messages of a chat (keyword optional) |
| `query_target_messages_by_time` | Read messages in a time range |
| `list_active_chats` | Chats with messages in a time range |
| `read_message_attachment` | Local path of an attachment |
| `find_chat_window` | Find and open a chat in LINE |
| `send_to_target` | Send text or files to a chat. In a group, `@member name` becomes a LINE mention |

Example request to your agent: "List my LINE chats, then summarize today's messages in the chat named Project."

### Build from source
```powershell
npm install
npm run typecheck
npm test
npm run package   # builds the native helpers and release\LineBridge-<version>-win.zip
```

### Limits
- Windows x64 only, one LINE account (the signed-in one).
- Sending and opening chats work only on LINE versions that LineBridge has verified.
- Messages that were already unsent before LineBridge first saw them have no text.

---

## 繁體中文

LineBridge 是 Windows 上的本機 MCP server，讓 agent（Claude Code、Codex）透過你電腦上的官方 Windows LINE 讀取訊息、找到聊天室，並代你送出文字和檔案。所有資料都留在你的電腦上。

### 需求
- Windows 10 或 11（x64）。
- 已安裝並登入官方 Windows 版 LINE。LineBridge 使用目前登入的那個帳號。
- 給 Claude Code 用時需要 Node.js（命令列可以執行 `node`）。Codex 不需要。

### 安裝與執行
1. 取得 `LineBridge-<版本>-win.zip`（或自行建置，見下方）。
2. 解壓縮到任一個資料夾，例如 `D:\Apps\LineBridge`。不需要安裝，也不寫登錄檔。
3. 執行 `LineBridge.exe`。
4. 第一次啟動會從 LINE 的本機資料做初次匯入，儀表板會顯示進度；完成後持續監看新訊息。
5. 關閉視窗時會縮到系統匣繼續執行。要結束，在系統匣圖示按右鍵選「結束」。

資料位置：`%LOCALAPPDATA%\LineBridge\`（每個 LINE 帳號一個資料庫、不含聊天內容的執行紀錄、設定）。

### 權限
每個聊天室都有權限等級，只能由你在儀表板設定。新的聊天室預設是 `read`。

| 等級 | agent 可以讀 | agent 可以開啟聊天室 | agent 可以送出 |
|---|---|---|---|
| `hidden` | 否（不列出） | 否 | 否 |
| `read` | 是 | 是 | 否 |
| `confirm` | 是 | 是 | 你在儀表板核准後才送出 |
| `auto` | 是 | 是 | 是 |

- 「全域停送」開關打開後，所有聊天室都不能送出。
- 每一次送出（包括被拒絕、逾時、失敗）都記在送出紀錄。

### 連接 agent
LineBridge 在 `127.0.0.1` 開 MCP server（預設 port `38571`，只接受本機連線）。

1. 在儀表板打開「MCP client 設定」。
2. 按「設定 Claude MCP」或「設定 Codex MCP」。確認視窗會列出要寫入的設定檔、項目與備份檔，按「確認」才寫入。
3. 重新啟動 Claude Code 或 Codex。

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

對 agent 的範例指令：「列出我的 LINE 聊天室，然後摘要『專案』這個聊天室今天的訊息。」

### 從原始碼建置
```powershell
npm install
npm run typecheck
npm test
npm run package   # 建置原生小工具，產生 release\LineBridge-<版本>-win.zip
```

### 限制
- 只支援 Windows x64，只支援一個 LINE 帳號（目前登入的那個）。
- 送出與開啟聊天室只支援 LineBridge 驗證過的 LINE 版本。
- LineBridge 第一次看到時就已收回的訊息，沒有原文。
