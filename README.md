# LineBridge

**English** | [繁體中文](README.zh-TW.md) | [日本語](README.ja.md) | [한국어](README.ko.md)

LineBridge is not affiliated with, endorsed by, or connected to LY Corporation or LINE.

LineBridge is a local MCP server for Windows. It lets your AI agent use the official Windows LINE app on your own computer: read messages, find a chat, and send text and files for you. All data stays on your computer.

## Requirements
- Windows 10 or 11, x64.
- The official Windows LINE app, installed and signed in. LineBridge uses the account that is signed in.
- For agents that connect through stdio (for example Claude Code): Node.js (`node` must run from the command line).

## Install and run
1. Download `LineBridge-<version>-win.zip` from [Releases](https://github.com/Saxo0213/LineBridge/releases) (or build it, see below).
2. Extract it to any folder, for example `D:\Apps\LineBridge`. No installer, no registry entries. To update, quit LineBridge and extract the new zip over the old folder.
3. Run `LineBridge.exe`.
4. On first start, LineBridge imports the local LINE data. The dashboard shows the progress. After that it watches for new messages.
5. Closing the window keeps LineBridge in the system tray. To quit, right-click the tray icon and choose Quit.

The dashboard is available in English, 繁體中文, 日本語 and 한국어 (Language, on the Settings page).

Data folder: `%LOCALAPPDATA%\LineBridge\` (one database per LINE account, logs without chat content, settings). Updating does not delete it.

## Permissions
Every chat has a level. Only you can change it, on the dashboard. New chats start at `read`.

| Level | Agent can read | Agent can open the chat | Agent can send |
|---|---|---|---|
| `hidden` | No (not listed) | No | No |
| `read` | Yes | Yes | No |
| `confirm` | Yes | Yes | Only after you approve on the dashboard |
| `auto` | Yes | Yes | Yes |

- The "Stop all sends" switch blocks all sends at once.
- Every send (including denied, expired and failed ones) is recorded in the send log.

## Connect your agent
LineBridge runs an MCP server on `127.0.0.1` (default port `38571`, local connections only).

1. On the dashboard, open "MCP client settings".
2. Click "Set up Claude MCP" or "Set up Codex MCP". A dialog shows the file and the entry it writes, and the backup file. Click Confirm.
3. Restart the agent.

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
| `delete_message` | Delete a text message in a LINE community (OpenChat) for all members, if your account may delete it |

Example request to your agent: "List my LINE chats, then summarize today's messages in the chat named Project."

## Voice and video calls: you build the agent
**LineBridge does not answer calls by itself.** It has no speech recognition, no text-to-speech and no image recognition, and it never decides whether to pick up. It only gives your own agent the controls and a live feed. To have an agent take calls, you must build and run that agent yourself.

What LineBridge gives you:
- Call tools: `get_call_state`, `answer_call`, `decline_call`, `hang_up`, `open_call_stream`.
- An event trigger: on an incoming call or a new message, LineBridge can start the agent you set up on the dashboard ("Comms" page) through ACP and hand it the event.
- A live stream (one direction, call → agent): `open_call_stream` returns a local WebSocket URL and a one-call token. You get 16 kHz PCM16 mono audio of the call and, if you ask for it, JPEG frames of the LINE call window. Nothing is recorded or saved.

What you must set up yourself:
1. **Register your agent.** Call tools need a token. Your agent calls `request_agent_registration`, you confirm on the dashboard, and the agent gets a token. The token works only for the LINE account it was registered on.
2. **Allow answering per chat.** On the Permissions page, "Can answer" is off for every chat by default. Turn it on only for the chats you choose.
3. **Audio in (LINE → agent).** Install a virtual audio cable (for example VB-CABLE) and set LINE's speaker to it. On the dashboard, choose that device as "Media device A (call audio)". LineBridge records from it.
4. **Audio out (agent → LINE).** Your agent plays its own voice into a virtual microphone, and you set LINE's microphone to that device. LineBridge does not handle this.
5. **Video out.** Your agent provides a virtual camera, and you choose it in LINE's settings. LineBridge does not handle this.

Limits: LineBridge cannot turn the camera on or off, and in a video call window it can only hang up. Group calls send one mixed audio track. Speaker names are available only in group voice calls.

## Build from source
```powershell
npm install
npm run typecheck
npm test
npm run package   # builds the native helpers and release\LineBridge-<version>-win.zip
```

## Limits
- Windows x64 only, one LINE account (the signed-in one).
- New LINE versions: reading works without a LineBridge update. Before it sends or opens a chat, LineBridge checks the LINE window against the closest LINE version it has measured, and refuses if the structure is different.
- LINE interface language: sending and opening chats work in all 11 LINE interface languages. Deleting messages, calls, and telling apart chats with the same name by their messages work only when LINE is set to Traditional Chinese.
- Messages that were already unsent before LineBridge first saw them have no text.
