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

Other agents: under "Other agents" on the same page, copy the MCP URL, the HTTP settings or the stdio settings (`mcpServers` JSON; stdio needs Node.js) into the agent's MCP settings.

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

### Voice and video calls: you build the agent
**LineBridge does not answer calls by itself.** It has no speech recognition, no text-to-speech and no image recognition, and it never decides whether to pick up. It only gives your own agent the controls and a live feed. To have an agent take calls, you must build and run that agent yourself.

What LineBridge gives you:
- Call tools: `get_call_state`, `answer_call`, `decline_call`, `hang_up`, `open_call_stream`.
- An event trigger: on an incoming call or a new message, LineBridge can start the agent you set up on the dashboard ("Comms" page) through ACP and hand it the event.
- A live stream (one direction, call → agent): `open_call_stream` returns a local WebSocket URL and a one-call token. You get 16 kHz PCM16 mono audio of the call and, if you ask for it, JPEG frames of the LINE call window. Nothing is recorded or saved.

What you must set up yourself:
1. **Register your agent.** Call tools need a token. Your agent calls `request_agent_registration`, you confirm on the dashboard, and the agent gets a token. The token works only for the LINE account it was registered on.
2. **Allow answering per chat.** On the Permissions page, "Call permission" is "Cannot answer" by default. Turn it on only for the chats you choose.
3. **Audio in (LINE → agent).** Install a virtual audio cable (for example VB-CABLE) and set LINE's speaker to it. On the dashboard, choose that device as "Media device A (call audio)". LineBridge records from it.
4. **Audio out (agent → LINE).** Your agent plays its own voice into a virtual microphone, and you set LINE's microphone to that device. LineBridge does not handle this.
5. **Video out.** Your agent provides a virtual camera, and you choose it in LINE's settings. LineBridge does not handle this.

Limits: LineBridge cannot turn the camera on or off, and in a video call window it can only hang up. Group calls send one mixed audio track. Speaker names are available only in group voice calls.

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

對 agent 的範例指令：「列出我的 LINE 聊天室，然後摘要『專案』這個聊天室今天的訊息。」

### 語音、視訊通話：agent 要自己建立
**LineBridge 不會自己接電話。** 它沒有語音辨識、語音合成、影像辨識，也不判斷要不要接。它只提供控制工具和即時串流給你自己的 agent。要讓 agent 接電話，你必須自己建立並執行那個 agent。

LineBridge 提供：
- 通話工具：`get_call_state`、`answer_call`、`decline_call`、`hang_up`、`open_call_stream`。
- 事件觸發：來電或收到新訊息時，LineBridge 可以用 ACP 啟動你在儀表板「通訊」頁設定的 agent，把事件交給它。
- 即時串流（只有通話 → agent 一個方向）：`open_call_stream` 回傳本機 WebSocket 網址和只對這一通有效的 token。你會收到 16 kHz PCM16 單聲道的通話聲音；有要求時另外收到 LINE 通話視窗的 JPEG 畫面。不錄音、不存檔。

你要自己準備：
1. **登記 agent**：通話工具需要 token。agent 呼叫 `request_agent_registration`，你在儀表板確認後，agent 拿到 token。token 只能用在登記時的那個 LINE 帳號。
2. **逐個聊天室開放接聽**：「權限」頁的「接聽權限」預設是不可接聽，只對你選定的聊天室打開。
3. **聲音輸入（LINE → agent）**：安裝虛擬音訊線（例如 VB-CABLE），把 LINE 的喇叭設成它，並在儀表板把它選為「媒體裝置 A」，LineBridge 從這裡錄音。
4. **聲音輸出（agent → LINE）**：agent 自己把語音播到虛擬麥克風，你在 LINE 設定裡把麥克風設成那個裝置。LineBridge 不經手。
5. **影像輸出**：agent 自己提供虛擬鏡頭，你在 LINE 設定裡選那個鏡頭。LineBridge 不經手。

限制：LineBridge 不能開關鏡頭；視訊通話視窗只能掛斷。群組通話的聲音是所有人的混音；只有群組語音通話讀得到發話者名稱。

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
