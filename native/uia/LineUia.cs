// F3 T5.1：LineUia.exe，用 UI Automation 在官方 LINE 的聊天清單找聊天室、開啟聊天室、讀目前聊天室標題。
// 新寫，不是照搬。參考（唯讀）：
//   D:\LINEJS-research\line-pc-accessibility\tools\uia-write-test.ps1（select 步驟：清單項目 Invoke、確認標題）
//   X:\0000_ArchApp\LineBridge-S\uia-survey\tools\check.ps1（ClassName 鏈的寫法與檢查點比對方式）
//
// 協定：stdin 每行一個 JSON 請求，stdout 每行一個 JSON 回應；stdin 結束時程式結束。
//   請求：{"id"?: 字串或整數, "command": "...", ...參數}
//   回應：{"ok":true, ...} 或 {"ok":false, "code":"uia_<原因>", ...}。不回傳自由文字。
//   不寫 log、不寫 stderr、不寫檔案；聊天室名稱只出現在回給呼叫者的 stdout。
// 指令：
//   version                                      環境檢查：LINE 版本白名單 + 結構檢查點
//   find_chat {title, pollMs?}                   篩選切回「全部」後，聊天清單中第一欄等於 title 的所有候選
//                                                （isGroup 只是清單上有「N人」欄的推測，open_chat 的 chatKind 才是確認）
//   open_chat {index, title, itemName?, timeoutMs?, pollMs?} 篩選切回「全部」、重新列舉、核對候選後 Invoke，再確認目前聊天室標題與 chatKind
//                                                （T5.2：有 itemName 時，該列的 Name 要和它完全相同才 Invoke，綁定開啟前用內容確認過的那一列）
//   current_title                                目前開著的聊天室標題與 chatKind（主視窗與個別視窗 ChatWindow）
//   read_messages {title, count?}                T5.2：標題相符的已開聊天室（剛好一個）訊息清單最後 count 項的 Name
//                                                （F3〈同名聊天室〉：呼叫者用 DB 組出預期 Name 比對；不切篩選、不 Invoke、不送鍵）
//   T5.3（F3〈元件拆分〉，每個指令是一個元件的一步，彼此不互相呼叫；都先做同一個「定位」：標題相符的已開聊天室剛好一個
//   （DecideOpened 的規則），在主視窗時要在「聊天」分頁，它所在的視窗裡標題列剛好一個、輸入框剛好一個而且有 ValuePattern）：
//   check_state {title}                          狀態檢查：輸入框是空的（有草稿就拒絕，不動草稿）；回傳 inputFocused。不改變畫面
//   set_text {title, text, timeoutMs?, pollMs?}  文字輸入：輸入框是空的才 SetValue，等 Value 等於 text；不相等回 uia_text_mismatch
//                                                （內容還是 text 才清空，別的內容不動）
//   send_enter {title, text}                     送出動作：輸入框 Value 等於 text、鍵盤焦點在輸入框（不在就 SetFocus 後等），
//                                                重新定位確認還是同一個視窗與輸入框，才把 VK_RETURN 用 PostMessage 送到該視窗的頂層 hwnd；
//                                                回傳送鍵前訊息清單的項目數與最後一項 Name
//   check_result {title, text, beforeCount, beforeLast, timeoutMs?, pollMs?, settleMs?}
//                                                結果檢查：輪詢輸入框與訊息清單 → sent、failed（時限內 Value 還是 text：清空輸入框，
//                                                等 settleMs 後清單沒有變化才算）、unknown。不重試
//   text 只收一行（不含控制字元）：多行與 Tab 沒有實測。
//   T6.3（F3〈送檔案〉、docs/reference/file-send-experiments.md）：
//   paste_image {title, path, timeoutMs?, pollMs?}  圖片 (a)：輸入框是空的 → 備份剪貼簿 → 放入 CF_DIB + PNG → 輸入框 SetFocus →
//                                                重新定位、確認剪貼簿還是自己放的（sequence、owner）、前景是這個聊天室的視窗 → SendInput Ctrl+V →
//                                                等 Value 變成圖片草稿；出現 AlertWindow 就關閉（不選格式）並失敗 → 還原剪貼簿（sequence 沒變才還原）
//   send_enter {title, media:"image"}            同 send_enter，但要求 Value 等於圖片草稿
//   send_file {title, path, dialogTimeoutMs?, pollMs?} 檔案 (b)：輸入框是空的 → Invoke「傳送檔案」→ 等這個視窗擁有的 #32770 →
//                                                只用 Win32 操作直接子層：核對開啟／取消鈕（class、ctrlId、父視窗、文字）、檔名欄寫入後讀回 →
//                                                BM_CLICK 開啟。任何一項核對失敗就對 #32770 送 WM_CLOSE，不猜；不碰檔案清單
//   send_enter、send_file 另外回傳 beforeTail（訊息清單最後 8 項的 Name）。
//   check_result {title, media:"image"|"file", beforeCount, beforeTail, alertWatchMs?, ...}
//                                                圖片、檔案的結果檢查：輸入框是空的、訊息清單剛好插入一項（可以插在尾端固定的送失敗項目前面），
//                                                而且 alertWatchMs 內沒有 AlertWindow，才是 sent；出現 AlertWindow 就關閉，回 failed（alert:true）；
//                                                關不掉回 unknown（alertOpen:true）
//   這三個指令會改剪貼簿（paste_image，事後還原）、送 Ctrl+V（SendInput，送前確認前景）、按選檔視窗的「開啟」（會送出）。
// --pure 模式只跑純函式，不碰 UIA，也不找 LINE 程序（測試用）：check_version、parse_chat_item、match_title、chat_kind、decide_before_open、decide_opened、decide_line、decide_send_result、decide_media_result、error_codes
// 啟動引數：--whitelist <路徑>（預設為 exe 同目錄的 uia-whitelist.json）、--pure
//
// T5.1 限制（find_chat、open_chat、current_title、read_messages）：不送出、不碰輸入框、不開選單、不切分頁。
// 會寫輸入框的只有 set_text（SetValue）與 check_result（failed 時清空自己填的文字）；會送出的只有 send_enter。唯一的 Invoke 對象是聊天清單項目
// （白名單 chatListItem 選到的 Button），屬於 uia-capabilities.md §0 的 U 類操作。
// 唯一的按鍵是 find_chat／open_chat 前，對聊天清單篩選「全部」鈕 SetFocus 後用 PostMessage 送一次空白鍵到 LINE 主視窗，
// 把篩選切回「全部」（research-filter-group.md A、research-filter-bound.md：篩選狀態讀不出來，綁定元素的方法都不會切換）。
// 送鍵前確認焦點在這顆鈕上，送鍵前後比對輸入框 Value（只比對，不讀出、不寫回）。
// 定位只用 ClassName 鏈與樹狀位置（F3〈元素路徑〉）；Name 只用來比對聊天室名稱，以及比對白名單列出的 LINE 介面固定文字
// （篩選鈕「全部」、標題列通話鈕「撥號／開始通話」）。
// T5.2（F3〈同名聊天室〉）：find_chat 的候選另外回傳清單項目原始 Name（itemName，含預覽），read_messages 回傳訊息項目的 Name。
// 這些文字只寫到回給呼叫者的 stdout，由呼叫者在系統內部和 DB 比對；LineUia 本身不解讀、不保存。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

internal static class LineUia {
  // 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）。新增代碼時同時加在這裡與 docs/review/evidence/T5.1.md。
  internal static readonly string[] ErrorCodes = new string[] {
    "uia_request_invalid",          // 請求不是 JSON 物件、缺 command、id 型別不對、超過長度上限
    "uia_command_unknown",          // 不認得的指令；--pure 模式下呼叫 UIA 指令，或一般模式下呼叫純函式指令
    "uia_argument_invalid",         // 參數缺少、型別或範圍不對（回應帶 argument）；啟動引數不對
    "uia_whitelist_unreadable",     // 白名單檔讀不到
    "uia_whitelist_invalid",        // 白名單格式不對
    "uia_line_not_running",         // 找不到 LINE 程序
    "uia_line_version_unreadable",  // 讀不到 LINE.exe 的檔案版本
    "uia_line_version_ambiguous",   // 多個 LINE 程序的版本不同（回應帶 versions）
    "uia_version_unsupported",      // 版本不在白名單（回應帶 version、supportedVersions）
    "uia_main_window_not_found",    // 找不到主視窗（例如縮到系統匣）
    "uia_main_window_ambiguous",    // 同時有多個主視窗
    "uia_structure_mismatch",       // 白名單檢查點失敗（回應帶 failed、checkpoints）
    "uia_chat_tab_not_active",      // 不在「聊天」分頁（主視窗沒有 MainChatPanel）
    "uia_filter_not_found",         // 找不到聊天清單篩選「全部」鈕，或不只一個（回應帶 matched）
    "uia_filter_switch_failed",     // 送鍵前焦點不在「全部」鈕（不送鍵）；或送鍵後焦點不在「全部」、主視窗輸入框 Value 改變（帶 draftChanged）
    "uia_chat_not_found",           // 聊天清單沒有同名候選
    "uia_candidate_changed",        // open_chat：重新列舉後 index 上已經不是該候選
    "uia_candidate_name_mismatch",  // open_chat：候選的聊天室名稱不確定等於 title（chatName 為 null），不 Invoke
    "uia_open_title_preexisting",   // open_chat：Invoke 前已有標題相符的聊天室開著，無法確認開啟的是候選，不 Invoke（回應帶 window）
    "uia_open_title_unknown",       // open_chat：Invoke 前有已開聊天室的標題讀不到，無法排除它相符，不 Invoke
    "uia_invoke_unavailable",       // 清單項目沒有 InvokePattern
    "uia_invoke_failed",            // Invoke 丟出例外
    "uia_open_title_mismatch",      // Invoke 後，時限內目前聊天室標題沒有變成預期的聊天室
    "uia_open_title_ambiguous",     // Invoke 後，主視窗與個別視窗有超過一個聊天室的標題相符，無法確定是哪一個（回應帶 matched）
    "uia_chat_kind_mismatch",       // 標題是「預期名稱, N人」，但標題列通話鈕顯示是 1:1（名稱本身帶「, N人」的 1:1）
    "uia_chat_not_open",            // 主視窗與個別視窗都沒有開著的聊天室
    "uia_title_not_found",          // 有聊天室，但標題列沒有 Name 非空的按鈕
    "uia_message_chat_not_found",   // read_messages：沒有剛好一個標題相符、而且所有已開聊天室標題都讀得到的聊天室
    "uia_message_list_not_found",   // read_messages、send_enter、check_result：該聊天室找不到訊息清單，或不只一個（回應帶 matched）
    "uia_state_chat_not_found",     // T5.3 定位：沒有剛好一個標題相符、而且所有已開聊天室標題都讀得到的聊天室
    "uia_state_not_chat_tab",       // T5.3 定位：聊天室在主視窗，但主視窗不在「聊天」分頁
    "uia_state_input_not_found",    // T5.3 定位：該視窗的標題列或輸入框不是剛好一個，或輸入框沒有 ValuePattern（回應帶 matched）
    "uia_state_draft_present",      // check_state、set_text：輸入框已有文字（草稿），不動它
    "uia_text_set_failed",          // set_text：SetValue 丟出例外（回應帶 cleared）
    "uia_text_mismatch",            // set_text：時限內輸入框 Value 沒有變成 text；已嘗試清空（回應帶 cleared）
    "uia_send_input_mismatch",      // send_enter：輸入框 Value 不等於 text，不送鍵
    "uia_send_focus_failed",        // send_enter：鍵盤焦點不在輸入框，SetFocus 後也沒有移過去，不送鍵
    "uia_send_window_invalid",      // send_enter：讀不到該視窗的頂層 hwnd，或 hwnd 不屬於 LINE 程序，不送鍵
    "uia_send_target_changed",      // send_enter：等焦點後重新定位，已經不是同一個視窗或同一個輸入框，不送鍵
    "uia_send_post_failed",         // send_enter：PostMessage WM_KEYDOWN 失敗（沒有送出按鍵）
    "uia_alert_preexisting",        // paste_image、send_file：動作前已經有 LINE 提示視窗（AlertWindow）開著，不動它、不送
    "uia_alert_close_failed",       // paste_image：貼上後跳出的提示視窗關不掉（WindowPattern.Close 後仍在）；沒有送出，視窗留著要使用者處理
    "uia_file_unreadable",          // paste_image、send_file：路徑不是現存的檔案，或讀不到
    "uia_image_unreadable",         // paste_image：檔案不是能解碼的圖片
    "uia_clipboard_busy",           // paste_image：剪貼簿一直被別的程式開著，打不開（沒有改剪貼簿）
    "uia_clipboard_changed",        // paste_image：放入圖片後、按 Ctrl+V 前剪貼簿被別的程式改了，不貼上（不還原，那是別人的新內容）
    "uia_paste_focus_failed",       // paste_image：輸入框拿不到焦點，或前景視窗不是這個聊天室的視窗，不按 Ctrl+V
    "uia_paste_mismatch",           // paste_image：時限內輸入框 Value 沒有變成圖片草稿（回應帶 cleared）
    "uia_paste_alert",              // paste_image：貼上後 LINE 跳出提示視窗（已用 WindowPattern.Close 關閉，不選格式；回應帶 cleared）
    "uia_file_button_not_found",    // send_file：輸入框工具列的「傳送檔案」鈕不是剛好一個，或沒有 InvokePattern
    "uia_file_dialog_preexisting",  // send_file：Invoke 前這個視窗已經有選檔視窗開著，不 Invoke
    "uia_file_dialog_not_found",    // send_file：Invoke 後時限內沒有出現選檔視窗
    "uia_file_dialog_ambiguous",    // send_file：出現超過一個選檔視窗（都送 WM_CLOSE 關閉）
    "uia_file_dialog_mismatch",     // send_file：選檔視窗標題和白名單不同（送 WM_CLOSE 關閉）
    "uia_file_dialog_button_mismatch", // send_file：開啟／取消鈕的 class、ctrlId、父視窗或文字不符（送 WM_CLOSE 關閉，不按任何鈕）
    "uia_file_dialog_edit_not_found",  // send_file：找不到檔名欄（ComboBoxEx32 → ComboBox → Edit，ctrlId 都是 1148；送 WM_CLOSE 關閉）
    "uia_file_dialog_text_mismatch",   // send_file：檔名寫入後讀回不相等（送 WM_CLOSE 關閉）
    "uia_file_dialog_navigate_failed", // send_file：第 1 段切換到檔案所在資料夾沒有完成，或跳出訊息框（都送 WM_CLOSE 關閉；沒有送出）
    "uia_file_dialog_open_failed",  // send_file：按「開啟」後選檔視窗跳出訊息框（例如找不到檔案）而且還開著（都送 WM_CLOSE 關閉；沒有送出）
    "uia_file_dialog_stuck",        // send_file：按「開啟」後時限內選檔視窗沒有關閉、按「開啟」後跳出訊息框但關不掉，或切換資料夾時選檔視窗自己關了（是否送出不確定；關不掉時 cause 帶原本的代碼）
    "uia_file_dialog_close_failed", // send_file：最後一次按「開啟」之前的核對失敗，但 WM_CLOSE 後 2 秒內選檔視窗（或它的訊息框）沒有消失；沒有送出，視窗留著要使用者處理（cause 帶原本的代碼）
    "uia_element_unavailable",      // 讀取途中元素消失（畫面變動）
    "uia_internal"                  // 未預期的例外
  };

  const int MaxRequestChars = 65536;
  const int MaxIdChars = 200;
  const int MaxNameChars = 1000;
  const int MaxListIndex = 100000;
  const int MaxMessageCount = 200;
  const int MaxTextChars = 10000;  // LINE 一則文字訊息的上限
  const int MaxPathChars = 1024;   // T6.3：檔案路徑長度上限
  const long MaxImageBytes = 20L * 1024 * 1024;  // T6.3：圖片上限（同 LINEJS SEND_IMAGE_MAX_BYTES；呼叫者已先檢查，這裡再擋一次）
  const int FocusWaitMs = 500;   // SetFocus 後等「全部」拿到鍵盤焦點的上限
  const int FocusPollMs = 25;
  static readonly string[] SupportedPatterns = new string[] { "InvokePattern", "WindowPattern", "SelectionPattern" };
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

  internal sealed class UiaFailure : Exception {
    public readonly string Code;
    public readonly Dictionary<string, object> Extra = new Dictionary<string, object>();
    public UiaFailure(string code) : base(code) { Code = code; }
    public UiaFailure With(string key, object value) { Extra[key] = value; return this; }
  }

  // ---------------- 白名單 ----------------

  internal sealed class Selector {
    public Regex Chain;
    public string ControlType;
    public int SameClassIndex = -1;
    public Regex PathRegex;
  }

  internal sealed class Checkpoint {
    public string Id;
    public string Window;        // "main" 或 "chat"
    public Regex AppliesIf;      // null = 一律檢查；否則視窗裡有節點的鏈符合才檢查
    public Selector Select;
    public int Count = -1;
    public int MinCount = -1;
    public string ControlType;
    public string[] Patterns = new string[0];
    public bool NameNonEmpty;
  }

  internal sealed class NameFormat {
    public string Separator;
    public Regex UnreadCount;    // 第 1 組是數字
    public Regex MemberCount;    // 第 1 組是數字，例如 ^(\d+)人$
    public Regex TimeLabel;      // T5.3：訊息項目 Name 的時間欄（自己傳的訊息「內容, 時間[, 已讀]」）
    public Regex ReadLabel;      // T5.3：訊息項目 Name 的已讀欄
    public Regex SplitDateLabel; // T8.2：含分隔字串的日期欄（英文「December 8, 2026」）；沒有設定時為 null
  }

  internal sealed class Profile {
    public string Version;
    public string MainWindowClass;
    public string ChatWindowClass;
    public Regex ChatsTab;
    public Selector ChatListItem;
    public Selector ChatTitleBar;
    public string ChatTitleButtonClass;
    public Selector FilterButton;     // 聊天清單篩選鈕（全部／好友／群組）
    public HashSet<string> FilterAllName;  // 「全部」鈕的 Name（LINE 介面固定文字；T8.2 各語言的 Name，符合任一個即可）
    public Selector DraftInput;       // 輸入框（只在切篩選前後比對 Value 是否改變）
    public Selector InputBox;         // T5.3：主視窗或個別視窗的輸入框（AutoSuggestTextArea），文字輸入、送出動作、結果檢查用
    public string ChatKindClass;      // 標題列通話鈕的 ClassName
    public HashSet<string> ChatKindOneToOne;   // 1:1 的通話鈕 Name（T8.2 各語言）
    public HashSet<string> ChatKindGroup;      // 群組的通話鈕 Name（T8.2 各語言；和 1:1 不能有相同的 Name）
    public Selector MessageList;      // 聊天室的訊息清單（LcListView）
    public Selector MessageItem;      // 訊息清單的項目（Text，資訊全部在 Name）
    public NameFormat Format;
    public Selector SendFileButton;   // T6.3：輸入框工具列「傳送檔案」鈕（LcButton，同類第 0 個）
    public HashSet<string> SendFileName;  // 「傳送檔案」鈕的 Name（LINE 介面固定文字；T8.2 各語言）
    public Selector AlertWindow;      // T6.3：LINE 的提示視窗（貼上格式詢問、檔案超過上限、格式不支援），owned window
    public string ImageDraftValue;    // T6.3：圖片貼進輸入框後的 Value（U+FFFC + \n）
    public FileDialogSpec FileDialog; // T6.3：選檔視窗（Win32）
    public List<Checkpoint> Checkpoints = new List<Checkpoint>();
  }

  internal sealed class FileDialogSpec {
    public string ClassName;    // #32770
    public string Title;        // 視窗標題
    public int OpenId, CancelId, FileNameId;
    public string OpenText, CancelText;  // 按鈕文字（完整相等）
  }

  internal sealed class Whitelist {
    public string ProcessName;
    public SortedDictionary<string, Profile> Versions = new SortedDictionary<string, Profile>(StringComparer.Ordinal);

    public static Whitelist Load(string path) {
      string text;
      try { text = File.ReadAllText(path, Encoding.UTF8); }
      catch (Exception) { throw new UiaFailure("uia_whitelist_unreadable"); }
      try { return Parse(text); }
      catch (UiaFailure) { throw; }
      catch (Exception) { throw new UiaFailure("uia_whitelist_invalid"); }
    }

    static Whitelist Parse(string text) {
      Dictionary<string, object> root = Json.DeserializeObject(text) as Dictionary<string, object>;
      if (root == null) throw Invalid();
      object schema;
      if (!root.TryGetValue("schema", out schema) || !(schema is int) || (int)schema != 1) throw Invalid();
      var list = new Whitelist();
      list.ProcessName = Str(root, "processName");
      Dictionary<string, object> versions = Obj(root, "versions");
      if (versions.Count == 0) throw Invalid();
      foreach (KeyValuePair<string, object> entry in versions) {
        Dictionary<string, object> v = entry.Value as Dictionary<string, object>;
        if (v == null || entry.Key.Trim().Length == 0) throw Invalid();
        var p = new Profile();
        p.Version = entry.Key;
        p.MainWindowClass = Str(v, "mainWindowClass");
        p.ChatWindowClass = Str(v, "chatWindowClass");
        p.ChatsTab = Rx(Str(v, "chatsTab"));
        p.ChatListItem = Sel(Obj(v, "chatListItem"));
        p.ChatTitleBar = Sel(Obj(v, "chatTitleBar"));
        p.ChatTitleButtonClass = Str(v, "chatTitleButtonClass");
        p.FilterButton = Sel(Obj(v, "filterButton"));
        p.FilterAllName = Names(v, "filterAllName");
        p.DraftInput = Sel(Obj(v, "draftInput"));
        p.InputBox = Sel(Obj(v, "inputBox"));
        Dictionary<string, object> kind = Obj(v, "chatKind");
        p.ChatKindClass = Str(kind, "class");
        p.ChatKindOneToOne = Names(kind, "oneToOne");
        p.ChatKindGroup = Names(kind, "group");
        if (p.ChatKindOneToOne.Overlaps(p.ChatKindGroup)) throw Invalid();
        p.MessageList = Sel(Obj(v, "messageList"));
        p.MessageItem = Sel(Obj(v, "messageItem"));
        Dictionary<string, object> f = Obj(v, "nameFormat");
        p.Format = new NameFormat();
        p.Format.Separator = Str(f, "separator");
        p.Format.UnreadCount = CountRx(Str(f, "unreadCount"));
        p.Format.MemberCount = CountRx(Str(f, "memberCount"));
        p.Format.TimeLabel = Rx(Str(f, "timeLabel"));
        p.Format.ReadLabel = Rx(Str(f, "readLabel"));
        string splitDate = OptStr(f, "splitDateLabel");
        p.Format.SplitDateLabel = splitDate == null ? null : Rx(splitDate);
        p.SendFileButton = Sel(Obj(v, "sendFileButton"));
        p.SendFileName = Names(v, "sendFileName");
        p.AlertWindow = Sel(Obj(v, "alertWindow"));
        p.ImageDraftValue = Str(v, "imageDraftValue");
        Dictionary<string, object> fd = Obj(v, "fileDialog");
        p.FileDialog = new FileDialogSpec();
        p.FileDialog.ClassName = Str(fd, "class");
        p.FileDialog.Title = Str(fd, "title");
        p.FileDialog.OpenId = OptInt(fd, "openId");
        p.FileDialog.CancelId = OptInt(fd, "cancelId");
        p.FileDialog.FileNameId = OptInt(fd, "fileNameId");
        if (p.FileDialog.OpenId <= 0 || p.FileDialog.CancelId <= 0 || p.FileDialog.FileNameId <= 0 || p.FileDialog.OpenId == p.FileDialog.CancelId) throw Invalid();
        p.FileDialog.OpenText = Str(fd, "openText");
        p.FileDialog.CancelText = Str(fd, "cancelText");
        object[] checkpoints = Arr(v, "checkpoints");
        if (checkpoints.Length == 0) throw Invalid();
        foreach (object item in checkpoints) {
          Dictionary<string, object> c = item as Dictionary<string, object>;
          if (c == null) throw Invalid();
          var cp = new Checkpoint();
          cp.Id = Str(c, "id");
          cp.Window = Str(c, "window");
          if (cp.Window != "main" && cp.Window != "chat") throw Invalid();
          object applies;
          if (c.TryGetValue("appliesIf", out applies) && applies != null) {
            string s = applies as string;
            if (String.IsNullOrEmpty(s)) throw Invalid();
            cp.AppliesIf = Rx(s);
          }
          cp.Select = Sel(Obj(c, "select"));
          Dictionary<string, object> e = Obj(c, "expect");
          cp.Count = OptInt(e, "count");
          cp.MinCount = OptInt(e, "minCount");
          if (cp.Count < 0 && cp.MinCount < 0) throw Invalid();
          cp.ControlType = OptStr(e, "controlType");
          object patterns;
          if (e.TryGetValue("patternsInclude", out patterns)) {
            object[] arr = patterns as object[];
            if (arr == null) throw Invalid();
            cp.Patterns = new string[arr.Length];
            for (int i = 0; i < arr.Length; i++) {
              string name = arr[i] as string;
              if (name == null || Array.IndexOf(SupportedPatterns, name) < 0) throw Invalid();
              cp.Patterns[i] = name;
            }
          }
          object nameNonEmpty;
          if (e.TryGetValue("nameNonEmpty", out nameNonEmpty)) {
            if (!(nameNonEmpty is bool)) throw Invalid();
            cp.NameNonEmpty = (bool)nameNonEmpty;
          }
          p.Checkpoints.Add(cp);
        }
        list.Versions[p.Version] = p;
      }
      return list;
    }

    static UiaFailure Invalid() { return new UiaFailure("uia_whitelist_invalid"); }
    static string Str(Dictionary<string, object> d, string key) {
      object v; string s;
      if (!d.TryGetValue(key, out v) || (s = v as string) == null || s.Length == 0) throw Invalid();
      return s;
    }
    static string OptStr(Dictionary<string, object> d, string key) {
      object v;
      if (!d.TryGetValue(key, out v) || v == null) return null;
      string s = v as string;
      if (String.IsNullOrEmpty(s)) throw Invalid();
      return s;
    }
    /// <summary>
    /// T8.2 LINE 介面固定文字的 Name：一個字串，或各語言的字串陣列（F7〈和 F3 的關係〉；官方 LINE 的介面語言不同時 Name 不同）。
    /// 每個都要是非空字串、陣列不能是空的；比對時完整相等（Ordinal）。
    /// </summary>
    static HashSet<string> Names(Dictionary<string, object> d, string key) {
      object v;
      if (!d.TryGetValue(key, out v)) throw Invalid();
      var set = new HashSet<string>(StringComparer.Ordinal);
      string single = v as string;
      if (single != null) {
        if (single.Length == 0) throw Invalid();
        set.Add(single);
        return set;
      }
      object[] items = v as object[];
      if (items == null || items.Length == 0) throw Invalid();
      foreach (object item in items) {
        string s = item as string;
        if (s == null || s.Length == 0) throw Invalid();
        set.Add(s);
      }
      return set;
    }
    static int OptInt(Dictionary<string, object> d, string key) {
      object v;
      if (!d.TryGetValue(key, out v) || v == null) return -1;
      if (!(v is int) || (int)v < 0) throw Invalid();
      return (int)v;
    }
    static Dictionary<string, object> Obj(Dictionary<string, object> d, string key) {
      object v; Dictionary<string, object> o;
      if (!d.TryGetValue(key, out v) || (o = v as Dictionary<string, object>) == null) throw Invalid();
      return o;
    }
    static object[] Arr(Dictionary<string, object> d, string key) {
      object v; object[] a;
      if (!d.TryGetValue(key, out v) || (a = v as object[]) == null) throw Invalid();
      return a;
    }
    static Regex Rx(string pattern) {
      return new Regex(pattern, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
    }
    static Regex CountRx(string pattern) {
      Regex r = Rx(pattern);
      if (r.GetGroupNumbers().Length < 2) throw Invalid();
      return r;
    }
    static Selector Sel(Dictionary<string, object> d) {
      var s = new Selector();
      s.Chain = Rx(Str(d, "chain"));
      s.ControlType = OptStr(d, "controlType");
      s.SameClassIndex = OptInt(d, "sameClassIndex");
      string path = OptStr(d, "pathRegex");
      if (path != null) s.PathRegex = Rx(path);
      return s;
    }
  }

  // ---------------- 純函式（--pure 模式與 UIA 指令共用） ----------------

  /// <summary>版本白名單判斷：版本不在白名單就丟 uia_version_unsupported，並帶版本資訊。</summary>
  internal static Profile RequireProfile(Whitelist list, string version) {
    Profile p;
    if (version != null && list.Versions.TryGetValue(version, out p)) return p;
    throw new UiaFailure("uia_version_unsupported").With("version", version).With("supportedVersions", new List<string>(list.Versions.Keys));
  }

  internal sealed class ChatItemInfo {
    public bool ExactName;
    public string ChatName;   // 確定的聊天室名稱（= title）；名稱邊界不確定時為 null。open_chat 只接受 ChatName == title 的候選
    public int? UnreadCount;
    public int? MemberCount;
    public string DateLabel;
  }

  /// <summary>
  /// 聊天清單項目 Name（「名稱, 預覽, 日期」；有未讀時「名稱, 未讀數, 預覽, 日期」；群組多「N人」欄）
  /// 第一欄等於 title 時回傳解析結果，否則回 null。title 本身可以含分隔字串。
  /// 這裡不拆預覽；find_chat 另外回傳原始 Name（itemName），預覽由呼叫者照 F3〈同名聊天室〉剝出比對。
  /// </summary>
  internal static ChatItemInfo ParseChatItem(string name, string title, NameFormat f) {
    if (name == null || title == null) return null;
    var info = new ChatItemInfo();
    if (name == title) { info.ExactName = true; info.ChatName = title; return info; }
    string prefix = title + f.Separator;
    if (!name.StartsWith(prefix, StringComparison.Ordinal)) return null;
    string[] fields = name.Substring(prefix.Length).Split(new string[] { f.Separator }, StringSplitOptions.None);
    int last = fields.Length - 1;
    // T8.2：英文介面的日期「December 8, 2026」本身含分隔字串，佔兩欄。先決定日期佔幾欄，再判斷未讀數：
    // 最後兩欄合起來符合 SplitDateLabel，而且前面至少還有一欄 → 日期佔兩欄。
    string splitDate = f.SplitDateLabel != null && fields.Length >= 3
      ? fields[last - 1] + f.Separator + fields[last] : null;
    int dateSpan = splitDate != null && f.SplitDateLabel.IsMatch(splitDate) ? 2 : 1;
    int start = 0;
    // 未讀數欄後面至少還要有一欄預覽和日期欄
    if (fields.Length - dateSpan >= 2) {
      int? unread = CountOf(f.UnreadCount, fields[0]);
      if (unread.HasValue) { info.UnreadCount = unread; start = 1; }
    }
    int memberAt = -1;
    for (int i = start; i < fields.Length - (dateSpan - 1); i++) {
      int? members = CountOf(f.MemberCount, fields[i]);
      if (members.HasValue) { info.MemberCount = members; memberAt = i; break; }
    }
    if (dateSpan == 2) info.DateLabel = splitDate;
    else if (fields.Length - start >= 2 && memberAt != last) info.DateLabel = fields[last];
    // 聊天室名稱：沒有「N人」欄，或「N人」欄緊接在 title（與未讀數）後面 → 名稱就是 title。
    // 「N人」欄前面還有其他欄位 → 那些欄位可能是未命名群組的成員（T5.1 同名實測：第一個成員和 title 同名的未命名群組），
    // 也可能是含分隔字串的預覽；分不出來，所以名稱不確定（null），不回傳那些欄位（F3：不讀訊息內容），open_chat 拒絕開啟。
    info.ChatName = memberAt > start ? null : title;
    return info;
  }

  /// <summary>目前聊天室標題和預期名稱的比對：exact（相同）、group_suffix（預期名稱後面只多一欄「N人」）、none。</summary>
  internal static string MatchTitle(string current, string expected, NameFormat f) {
    if (current == null || expected == null) return "none";
    if (current == expected) return "exact";
    string prefix = expected + f.Separator;
    if (!current.StartsWith(prefix, StringComparison.Ordinal)) return "none";
    string rest = current.Substring(prefix.Length);
    if (rest.IndexOf(f.Separator, StringComparison.Ordinal) >= 0) return "none";
    return CountOf(f.MemberCount, rest).HasValue ? "group_suffix" : "none";
  }

  /// <summary>
  /// 聊天室類型：標題列通話鈕的 Name（LINE 介面文字，不是使用者取的名稱）。1:1＝「撥號」，群組＝「開始通話」
  /// （research-filter-group.md B）。其他（含沒有通話鈕）回 unknown。
  /// </summary>
  internal static string ChatKindOf(string callButtonName, Profile p) {
    if (callButtonName == null) return "unknown";
    if (p.ChatKindOneToOne.Contains(callButtonName)) return "one_to_one";
    if (p.ChatKindGroup.Contains(callButtonName)) return "group";
    return "unknown";
  }

  /// <summary>
  /// open_chat Invoke 前的判斷。輸入是每個已開聊天室標題的比對結果（exact、group_suffix、none、unknown＝標題讀不到）。
  /// 有相符的 → 回傳它的位置（呼叫者回 uia_open_title_preexisting，不 Invoke）；有標題讀不到的 → uia_open_title_unknown
  /// （無法排除它是相符的聊天室，第 4 輪審查 P1）；都不相符 → -1，可以 Invoke。
  /// </summary>
  internal static int DecideBeforeOpen(IList<string> matches) {
    for (int i = 0; i < matches.Count; i++) if (matches[i] == "exact" || matches[i] == "group_suffix") return i;
    if (matches.Contains("unknown")) throw new UiaFailure("uia_open_title_unknown");
    return -1;
  }

  /// <summary>
  /// open_chat Invoke 後每一輪的判斷。輸入是每個已開聊天室的比對結果與 chatKind（同 DecideBeforeOpen）。
  /// 回傳成功的那一個的位置；-1 = 下一輪再讀。相符超過一個 → uia_open_title_ambiguous（無法確定是這次開啟的候選）；
  /// 有標題讀不到的 → -1（資料不完整時不宣告唯一相符）；group_suffix 但 chatKind 是 one_to_one → uia_chat_kind_mismatch
  /// （名稱本身帶「, N人」的 1:1）；group_suffix 但 chatKind 還是 unknown → -1（通話鈕還沒出現）。
  /// </summary>
  internal static int DecideOpened(IList<string> matches, IList<string> kinds) {
    int found = -1, count = 0;
    for (int i = 0; i < matches.Count; i++) {
      if (matches[i] == "exact" || matches[i] == "group_suffix") { found = i; count++; }
    }
    if (count > 1) throw new UiaFailure("uia_open_title_ambiguous").With("matched", count);
    if (count == 0 || matches.Contains("unknown")) return -1;
    if (matches[found] != "group_suffix") return found;
    if (kinds[found] == "one_to_one") throw new UiaFailure("uia_chat_kind_mismatch");
    return kinds[found] == "group" ? found : -1;
  }

  static int? CountOf(Regex pattern, string field) {
    Match m = pattern.Match(field);
    int value;
    if (!m.Success || !Int32.TryParse(m.Groups[1].Value, out value)) return null;
    return value;
  }

  static Dictionary<string, object> InfoFields(Dictionary<string, object> r, ChatItemInfo info) {
    r["exactName"] = info.ExactName;
    r["chatName"] = info.ChatName;
    r["isGroup"] = info.MemberCount.HasValue;
    r["memberCount"] = info.MemberCount;
    r["unreadCount"] = info.UnreadCount;
    r["dateLabel"] = info.DateLabel;
    return r;
  }

  // ---------------- 請求與回應 ----------------

  static int Main(string[] args) {
    var writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    writer.AutoFlush = true;
    writer.NewLine = "\n";
    bool pure = false;
    string whitelistPath = null;
    for (int i = 0; i < args.Length; i++) {
      if (args[i] == "--pure") pure = true;
      else if (args[i] == "--whitelist" && i + 1 < args.Length && whitelistPath == null) whitelistPath = args[++i];
      else {
        writer.WriteLine(Json.Serialize(Fail("uia_argument_invalid")));
        return 2;
      }
    }
    if (whitelistPath == null) whitelistPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "uia-whitelist.json");
    Whitelist whitelist = null;
    string whitelistError = null;
    try { whitelist = Whitelist.Load(whitelistPath); } catch (UiaFailure f) { whitelistError = f.Code; }

    var reader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    string line;
    while ((line = reader.ReadLine()) != null) {
      if (line.Trim().Length == 0) continue;
      writer.WriteLine(Json.Serialize(Handle(line, pure, whitelist, whitelistError)));
    }
    return 0;
  }

  internal static Dictionary<string, object> Handle(string line, bool pure, Whitelist whitelist, string whitelistError) {
    object id = null;
    try {
      if (line.Length > MaxRequestChars) throw new UiaFailure("uia_request_invalid");
      Dictionary<string, object> request;
      try { request = Json.DeserializeObject(line) as Dictionary<string, object>; } catch (Exception) { request = null; }
      if (request == null) throw new UiaFailure("uia_request_invalid");
      object rawId;
      if (request.TryGetValue("id", out rawId)) {
        string s = rawId as string;
        if ((s != null && s.Length <= MaxIdChars) || rawId is int || rawId is long) id = rawId;
        else throw new UiaFailure("uia_request_invalid");
      }
      object rawCommand;
      string command = request.TryGetValue("command", out rawCommand) ? rawCommand as string : null;
      if (String.IsNullOrEmpty(command)) throw new UiaFailure("uia_request_invalid");
      Dictionary<string, object> result = pure
        ? RunPure(command, request, whitelist, whitelistError)
        : RunLine(command, request, whitelist, whitelistError);
      return WithId(result, id);
    } catch (UiaFailure f) {
      Dictionary<string, object> r = Fail(f.Code);
      foreach (KeyValuePair<string, object> e in f.Extra) r[e.Key] = e.Value;
      return WithId(r, id);
    } catch (ElementNotAvailableException) {
      return WithId(Fail("uia_element_unavailable"), id);
    } catch (Exception) {
      return WithId(Fail("uia_internal"), id);
    }
  }

  static Dictionary<string, object> RunPure(string command, Dictionary<string, object> request, Whitelist whitelist, string whitelistError) {
    if (command == "error_codes") {
      Dictionary<string, object> codes = Ok();
      codes["codes"] = ErrorCodes;
      return codes;
    }
    if (command == "decide_line") {
      // versions：每個 LINE 程序讀到的版本字串，讀不到的寫 null。
      object raw;
      object[] items = request.TryGetValue("versions", out raw) ? raw as object[] : null;
      if (items == null || items.Length > 64) throw new UiaFailure("uia_argument_invalid").With("argument", "versions");
      var perProcess = new List<string>();
      foreach (object item in items) {
        if (item != null && !(item is string)) throw new UiaFailure("uia_argument_invalid").With("argument", "versions");
        perProcess.Add(item as string);
      }
      Dictionary<string, object> decided = Ok();
      decided["version"] = DecideLineVersion(perProcess);
      return decided;
    }
    if (command == "decide_opened" || command == "decide_before_open") {
      // opened：每個已開聊天室 [{match:"exact"|"group_suffix"|"none"|"unknown", chatKind:"one_to_one"|"group"|"unknown"}]
      object rawOpened;
      object[] opened = request.TryGetValue("opened", out rawOpened) ? rawOpened as object[] : null;
      if (opened == null || opened.Length > 64) throw new UiaFailure("uia_argument_invalid").With("argument", "opened");
      var matches = new List<string>();
      var kinds = new List<string>();
      foreach (object o in opened) {
        Dictionary<string, object> d = o as Dictionary<string, object>;
        object m, k;
        string ms = d != null && d.TryGetValue("match", out m) ? m as string : null;
        string ks = d != null && d.TryGetValue("chatKind", out k) ? k as string : null;
        if ((ms != "exact" && ms != "group_suffix" && ms != "none" && ms != "unknown") || (ks != "one_to_one" && ks != "group" && ks != "unknown")) throw new UiaFailure("uia_argument_invalid").With("argument", "opened");
        matches.Add(ms);
        kinds.Add(ks);
      }
      Dictionary<string, object> decided = Ok();
      int chosen = command == "decide_opened" ? DecideOpened(matches, kinds) : DecideBeforeOpen(matches);
      decided[command == "decide_opened" ? "chosen" : "preexisting"] = chosen >= 0 ? (object)chosen : null;
      return decided;
    }
    if (command != "check_version" && command != "parse_chat_item" && command != "match_title" && command != "chat_kind"
        && command != "decide_send_result" && command != "decide_media_result") throw new UiaFailure("uia_command_unknown");
    RequireWhitelist(whitelist, whitelistError);
    string version = RequireString(request, "version", 64);
    if (command == "decide_media_result") {
      // T6.3：圖片、檔案結果檢查一輪的輸入。另加 alertSeen（看過提示視窗）、watchDone（已觀察滿 alertWatchMs）。
      string media = OptionalMedia(request, true);
      if (media == null) throw new UiaFailure("uia_argument_invalid").With("argument", "media");
      int beforeCount = RequireInt(request, "beforeCount", 0, MaxListIndex);
      List<string> beforeTail = RequireTail(request, "beforeTail", MediaTailSize);
      string value = OptionalText(request, "value");
      object rawAfter;
      int? afterCount = null;
      List<string> afterTail = null;
      if (request.TryGetValue("afterCount", out rawAfter) && rawAfter != null) {
        afterCount = RequireInt(request, "afterCount", 0, MaxListIndex);
        afterTail = RequireTail(request, "afterTail", MediaTailSize + 1);
      }
      bool[] flags = new bool[3];
      string[] flagNames = new string[] { "alertSeen", "watchDone", "timedOut" };
      for (int i = 0; i < 3; i++) {
        object rawFlag;
        if (!request.TryGetValue(flagNames[i], out rawFlag) || !(rawFlag is bool)) throw new UiaFailure("uia_argument_invalid").With("argument", flagNames[i]);
        flags[i] = (bool)rawFlag;
      }
      Profile p = RequireProfile(whitelist, version);
      Dictionary<string, object> r = Ok();
      r["result"] = DecideMediaResult(value, media == "image" ? p.ImageDraftValue : null, beforeCount, beforeTail, afterCount, afterTail,
        flags[0], flags[1], flags[2]);
      return r;
    }
    if (command == "decide_send_result") {
      // 一輪結果檢查的輸入：value（輸入框 Value，讀不到為 null）、afterCount／afterLast（訊息清單，讀不到 afterCount 為 null）。
      string text = RequireText(request);
      int beforeCount = RequireInt(request, "beforeCount", 0, MaxListIndex);
      string beforeLast = OptionalText(request, "beforeLast");
      string value = OptionalText(request, "value");
      object rawAfter;
      int? afterCount = null;
      if (request.TryGetValue("afterCount", out rawAfter) && rawAfter != null) afterCount = RequireInt(request, "afterCount", 0, MaxListIndex);
      string afterPrev = OptionalText(request, "afterPrev");
      string afterLast = OptionalText(request, "afterLast");
      object rawTimedOut;
      if (!request.TryGetValue("timedOut", out rawTimedOut) || !(rawTimedOut is bool)) throw new UiaFailure("uia_argument_invalid").With("argument", "timedOut");
      Profile p = RequireProfile(whitelist, version);
      Dictionary<string, object> r = Ok();
      r["result"] = DecideSendResult(value, text, beforeCount, beforeLast, afterCount, afterPrev, afterLast, (bool)rawTimedOut, p.Format);
      return r;
    }
    if (command == "chat_kind") {
      // name：標題列通話鈕的 Name；沒有通話鈕時傳空字串。
      object rawName;
      string callName = request.TryGetValue("name", out rawName) ? rawName as string : null;
      if (callName == null || callName.Length > MaxNameChars) throw new UiaFailure("uia_argument_invalid").With("argument", "name");
      Profile p = RequireProfile(whitelist, version);
      Dictionary<string, object> r = Ok();
      r["chatKind"] = ChatKindOf(callName, p);
      return r;
    }
    if (command == "parse_chat_item") {
      string name = RequireString(request, "name", MaxNameChars);
      string title = RequireString(request, "title", MaxNameChars);
      Profile p = RequireProfile(whitelist, version);
      ChatItemInfo info = ParseChatItem(name, title, p.Format);
      Dictionary<string, object> r = Ok();
      r["candidate"] = info != null;
      if (info != null) InfoFields(r, info);
      return r;
    }
    if (command == "match_title") {
      string current = RequireString(request, "current", MaxNameChars);
      string expected = RequireString(request, "expected", MaxNameChars);
      Profile p = RequireProfile(whitelist, version);
      Dictionary<string, object> r = Ok();
      r["match"] = MatchTitle(current, expected, p.Format);
      return r;
    }
    RequireProfile(whitelist, version);
    Dictionary<string, object> ok = Ok();
    ok["version"] = version;
    ok["supported"] = true;
    return ok;
  }

  static Dictionary<string, object> RunLine(string command, Dictionary<string, object> request, Whitelist whitelist, string whitelistError) {
    if (command != "version" && command != "find_chat" && command != "open_chat" && command != "current_title" && command != "read_messages"
        && command != "check_state" && command != "set_text" && command != "send_enter" && command != "check_result"
        && command != "paste_image" && command != "send_file") throw new UiaFailure("uia_command_unknown");
    // 先檢查參數，參數不對就不碰 LINE。
    string title = null, itemName = null, text = null, beforeLast = null, media = null, filePath = null;
    List<string> beforeTail = null;
    int index = 0, timeoutMs = 0, pollMs = 0, count = 0, beforeCount = 0, settleMs = 0, alertWatchMs = 0;
    if (command == "check_state" || command == "set_text" || command == "send_enter" || command == "check_result"
        || command == "paste_image" || command == "send_file") {
      title = RequireString(request, "title", MaxNameChars);
    }
    if (command == "send_enter" || command == "check_result") media = OptionalMedia(request, command == "check_result");
    if (command == "set_text" || ((command == "send_enter" || command == "check_result") && media == null)) text = RequireText(request);
    if (command == "paste_image") {
      timeoutMs = OptionalInt(request, "timeoutMs", 500, 10000, 3000);
      pollMs = OptionalInt(request, "pollMs", 25, 1000, 100);
    }
    if (command == "send_file") {
      timeoutMs = OptionalInt(request, "dialogTimeoutMs", 1000, 15000, 5000);
      pollMs = OptionalInt(request, "pollMs", 25, 1000, 50);
    }
    if (command == "check_result" && media != null) alertWatchMs = OptionalInt(request, "alertWatchMs", 0, 20000, media == "file" ? 12000 : 3000);
    if (command == "set_text") {
      timeoutMs = OptionalInt(request, "timeoutMs", 200, 5000, 1500);
      pollMs = OptionalInt(request, "pollMs", 25, 1000, 100);
    }
    if (command == "check_result" && media != null) beforeTail = RequireTail(request, "beforeTail", MediaTailSize);
    if (command == "check_result") {
      beforeCount = RequireInt(request, "beforeCount", 0, MaxListIndex);
      beforeLast = OptionalText(request, "beforeLast");
      timeoutMs = OptionalInt(request, "timeoutMs", 500, 30000, 5000);
      pollMs = OptionalInt(request, "pollMs", 50, 2000, 250);
      settleMs = OptionalInt(request, "settleMs", 500, 10000, 1500);
    }
    if (command == "find_chat" || command == "open_chat") {
      title = RequireString(request, "title", MaxNameChars);
      pollMs = OptionalInt(request, "pollMs", 50, 2000, 250);
    }
    if (command == "read_messages") {
      title = RequireString(request, "title", MaxNameChars);
      count = OptionalInt(request, "count", 1, MaxMessageCount, 30);
    }
    if (command == "open_chat") {
      index = RequireInt(request, "index", 0, MaxListIndex);
      timeoutMs = OptionalInt(request, "timeoutMs", 500, 15000, 5000);
      if (request.ContainsKey("itemName")) itemName = RequireString(request, "itemName", MaxRequestChars);
    }
    // 檔案路徑最後檢查（其他參數不對時先回參數錯誤）；存在與否也在碰 LINE 之前。
    if (command == "paste_image" || command == "send_file") filePath = RequireFilePath(request);
    RequireWhitelist(whitelist, whitelistError);
    LineProcess line = DetectLine(whitelist.ProcessName);
    try {
      Profile profile = RequireProfile(whitelist, line.Version);
      Scene scene = Observe(line, profile);
      List<object> checkpoints = CheckStructure(profile, scene);
      if (command == "version") {
        Dictionary<string, object> r = Ok();
        r["version"] = line.Version;
        r["supported"] = true;
        r["checkpoints"] = checkpoints;
        return r;
      }
      // find_chat、open_chat 都先把篩選切回「全部」，兩次列舉的清單才一致，也不會漏掉同名候選。
      if (command == "find_chat") return FindChat(profile, EnsureAllFilter(profile, scene, line, pollMs), title, line.Version);
      if (command == "open_chat") return OpenChat(profile, EnsureAllFilter(profile, scene, line, pollMs), line, index, title, itemName, timeoutMs, pollMs);
      if (command == "read_messages") return ReadMessages(profile, scene, title, count, line.Version);
      if (command == "check_state") return CheckState(profile, scene, title, line.Version);
      if (command == "set_text") return SetText(profile, scene, title, text, timeoutMs, pollMs, line.Version);
      if (command == "send_enter") return SendEnter(profile, scene, line, title, media == "image" ? profile.ImageDraftValue : text);
      if (command == "check_result" && media != null) {
        return CheckMediaResult(profile, line, title, media, beforeCount, beforeTail, Math.Max(timeoutMs, alertWatchMs + 2 * pollMs), pollMs, settleMs, alertWatchMs);
      }
      if (command == "check_result") return CheckResult(profile, line, title, text, beforeCount, beforeLast, timeoutMs, pollMs, settleMs);
      if (command == "paste_image") return PasteImage(profile, scene, line, title, filePath, timeoutMs, pollMs);
      if (command == "send_file") return SendFile(profile, scene, line, title, filePath, timeoutMs, pollMs);
      return CurrentTitle(profile, scene, line.Version);
    } catch (UiaFailure f) {
      if (!f.Extra.ContainsKey("version")) f.Extra["version"] = line.Version;
      throw;
    } catch (ElementNotAvailableException) {
      throw new UiaFailure("uia_element_unavailable").With("version", line.Version);
    }
  }

  static void RequireWhitelist(Whitelist whitelist, string whitelistError) {
    if (whitelist == null) throw new UiaFailure(whitelistError ?? "uia_whitelist_unreadable");
  }

  static string RequireString(Dictionary<string, object> request, string key, int maxLength) {
    object v;
    string s = request.TryGetValue(key, out v) ? v as string : null;
    if (s == null || s.Trim().Length == 0 || s.Length > maxLength) throw new UiaFailure("uia_argument_invalid").With("argument", key);
    return s;
  }

  static int RequireInt(Dictionary<string, object> request, string key, int min, int max) {
    object v;
    if (!request.TryGetValue(key, out v) || !(v is int) || (int)v < min || (int)v > max) throw new UiaFailure("uia_argument_invalid").With("argument", key);
    return (int)v;
  }

  // 要送出的文字：1～MaxTextChars 字、不是只有空白、不含控制字元（換行、Tab 沒有實測：Enter 在輸入框裡就是送出）。
  static string RequireText(Dictionary<string, object> request) {
    string s = RequireString(request, "text", MaxTextChars);
    foreach (char c in s) if (Char.IsControl(c)) throw new UiaFailure("uia_argument_invalid").With("argument", "text");
    return s;
  }

  // T6.3：media 參數。send_enter 只收 "image"；check_result 收 "image"、"file"。沒有給時是文字。
  static string OptionalMedia(Dictionary<string, object> request, bool allowFile) {
    object v;
    if (!request.TryGetValue("media", out v) || v == null) return null;
    string s = v as string;
    if (s != "image" && !(allowFile && s == "file")) throw new UiaFailure("uia_argument_invalid").With("argument", "media");
    return s;
  }

  // T6.3：要送的檔案。完整的本機絕對路徑（不含控制字元），而且是現存的檔案；大小與副檔名由呼叫者先檢查（F3〈已決定〉）。
  // 回應不帶路徑。
  static string RequireFilePath(Dictionary<string, object> request) {
    string s = RequireString(request, "path", MaxPathChars);
    foreach (char c in s) if (Char.IsControl(c)) throw new UiaFailure("uia_argument_invalid").With("argument", "path");
    bool rooted;
    try { rooted = Path.IsPathRooted(s) && Path.GetFullPath(s) == s; } catch (Exception) { rooted = false; }
    if (!rooted) throw new UiaFailure("uia_argument_invalid").With("argument", "path");
    if (!File.Exists(s)) throw new UiaFailure("uia_file_unreadable");
    return s;
  }

  // T6.3：訊息清單最後幾項的 Name（字串陣列，0～maxCount 項，由舊到新）。
  static List<string> RequireTail(Dictionary<string, object> request, string key, int maxCount) {
    object v;
    object[] items = request.TryGetValue(key, out v) ? v as object[] : null;
    if (items == null || items.Length > maxCount) throw new UiaFailure("uia_argument_invalid").With("argument", key);
    var tail = new List<string>();
    foreach (object item in items) {
      string s = item as string;
      if (s == null || s.Length > MaxRequestChars) throw new UiaFailure("uia_argument_invalid").With("argument", key);
      tail.Add(s);
    }
    return tail;
  }

  // 可以是 null 或字串（例如訊息清單是空的，沒有最後一項）。
  static string OptionalText(Dictionary<string, object> request, string key) {
    object v;
    if (!request.TryGetValue(key, out v) || v == null) return null;
    string s = v as string;
    if (s == null || s.Length > MaxRequestChars) throw new UiaFailure("uia_argument_invalid").With("argument", key);
    return s;
  }

  static int OptionalInt(Dictionary<string, object> request, string key, int min, int max, int fallback) {
    object v;
    if (!request.TryGetValue(key, out v) || v == null) return fallback;
    return RequireInt(request, key, min, max);
  }

  static Dictionary<string, object> Ok() {
    var r = new Dictionary<string, object>();
    r["ok"] = true;
    return r;
  }

  static Dictionary<string, object> Fail(string code) {
    var r = new Dictionary<string, object>();
    r["ok"] = false;
    r["code"] = code;
    return r;
  }

  static Dictionary<string, object> WithId(Dictionary<string, object> result, object id) {
    if (id == null) return result;
    var r = new Dictionary<string, object>();
    r["id"] = id;
    foreach (KeyValuePair<string, object> e in result) r[e.Key] = e.Value;
    return r;
  }

  // ---------------- LINE 程序與版本 ----------------

  const uint ProcessQueryLimitedInformation = 0x1000;
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int processId);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageNameW(IntPtr process, int flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  const uint WmKeyDown = 0x0100;
  const uint WmKeyUp = 0x0101;
  const int VkSpace = 0x20;
  const int SpaceDownLParam = 0x00390001;            // repeat 1、scan code 0x39
  const int SpaceUpLParam = unchecked((int)0xC0390001); // 加上 previous-state 與 transition 位元
  const int VkReturn = 0x0D;
  const int ReturnDownLParam = 0x001C0001;            // repeat 1、scan code 0x1C（研究原型 uia-write-test.ps1 postenter 的值）
  const int ReturnUpLParam = unchecked((int)0xC01C0001);

  sealed class LineProcess {
    public readonly HashSet<int> ProcessIds = new HashSet<int>();
    public string Version;
  }

  static LineProcess DetectLine(string processName) {
    Process[] processes = Process.GetProcessesByName(processName);
    if (processes.Length == 0) throw new UiaFailure("uia_line_not_running");
    var line = new LineProcess();
    var perProcess = new List<string>();
    foreach (Process p in processes) {
      using (p) {
        line.ProcessIds.Add(p.Id);
        perProcess.Add(ReadFileVersion(p.Id));
      }
    }
    line.Version = DecideLineVersion(perProcess);
    return line;
  }

  // 純函式：每個 LINE 程序讀到的版本（讀不到為 null）→ 共同版本。T5.1 審查第 3 項：任何一個程序讀不到版本就拒絕，
  // 不能因為其他程序的版本在白名單內，就操作版本未確認的 PID 的視窗。
  internal static string DecideLineVersion(IList<string> perProcess) {
    if (perProcess.Count == 0) throw new UiaFailure("uia_line_not_running");
    var versions = new SortedSet<string>(StringComparer.Ordinal);
    foreach (string v in perProcess) {
      if (v == null) throw new UiaFailure("uia_line_version_unreadable");
      versions.Add(v);
    }
    if (versions.Count > 1) throw new UiaFailure("uia_line_version_ambiguous").With("versions", new List<string>(versions));
    return versions.Min;
  }

  // LINE.exe 的檔案版本（和 check.ps1 的 VersionInfo.FileVersion 相同，例如 26.6.0.4004）。不回傳路徑（含使用者名稱）。
  static string ReadFileVersion(int processId) {
    IntPtr handle = OpenProcess(ProcessQueryLimitedInformation, false, processId);
    if (handle == IntPtr.Zero) return null;
    try {
      var buffer = new StringBuilder(1024);
      int size = buffer.Capacity;
      if (!QueryFullProcessImageNameW(handle, 0, buffer, ref size)) return null;
      FileVersionInfo info = FileVersionInfo.GetVersionInfo(buffer.ToString(0, size));
      if (info.FileMajorPart == 0 && info.FileMinorPart == 0 && info.FileBuildPart == 0 && info.FilePrivatePart == 0) return null;
      return String.Format("{0}.{1}.{2}.{3}", info.FileMajorPart, info.FileMinorPart, info.FileBuildPart, info.FilePrivatePart);
    } catch (Exception) {
      return null;
    } finally {
      CloseHandle(handle);
    }
  }

  // ---------------- UIA 樹快照 ----------------

  sealed class Node {
    public AutomationElement Element;
    public string ClassName;
    public string ControlType;
    public string Chain;          // ClassName 鏈，空 ClassName 寫成 _
    public string Path;           // ClassName[兄弟 index] 鏈，和 survey dump 的 path 相同
    public int SameClassIndex;
    public bool HasInvoke, HasWindow, HasSelection;
    public readonly List<Node> Children = new List<Node>();
  }

  sealed class WindowTree {
    public string Kind;           // "main" 或 "separate"
    public readonly List<Node> Nodes = new List<Node>();
  }

  sealed class Scene {
    public WindowTree Main;
    public readonly List<WindowTree> ChatWindows = new List<WindowTree>();
  }

  static List<AutomationElement> TopWindows(LineProcess line, string className) {
    var result = new List<AutomationElement>();
    AutomationElementCollection found = AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ClassNameProperty, className));
    foreach (AutomationElement e in found) {
      int pid;
      try { pid = e.Current.ProcessId; } catch (ElementNotAvailableException) { continue; }
      if (line.ProcessIds.Contains(pid)) result.Add(e);
    }
    return result;
  }

  static Scene Observe(LineProcess line, Profile profile) {
    List<AutomationElement> mains = TopWindows(line, profile.MainWindowClass);
    if (mains.Count == 0) throw new UiaFailure("uia_main_window_not_found");
    if (mains.Count > 1) throw new UiaFailure("uia_main_window_ambiguous");
    var scene = new Scene();
    scene.Main = Snapshot(mains[0], "main");
    foreach (AutomationElement w in TopWindows(line, profile.ChatWindowClass)) scene.ChatWindows.Add(Snapshot(w, "separate"));
    return scene;
  }

  // 一次取回整個視窗子樹（Raw view）的 ClassName、ControlType 與三個 pattern 是否可用；不取 Name。
  static WindowTree Snapshot(AutomationElement top, string kind) {
    var request = new CacheRequest();
    request.TreeFilter = Automation.RawViewCondition;
    request.TreeScope = TreeScope.Subtree;
    request.AutomationElementMode = AutomationElementMode.Full;
    request.Add(AutomationElement.ClassNameProperty);
    request.Add(AutomationElement.ControlTypeProperty);
    request.Add(AutomationElement.IsInvokePatternAvailableProperty);
    request.Add(AutomationElement.IsWindowPatternAvailableProperty);
    request.Add(AutomationElement.IsSelectionPatternAvailableProperty);
    AutomationElement cached;
    using (request.Activate()) { cached = top.GetUpdatedCache(request); }
    var tree = new WindowTree();
    tree.Kind = kind;
    Build(cached, null, 0, 0, tree.Nodes);
    return tree;
  }

  static Node Build(AutomationElement e, Node parent, int index, int sameClassIndex, List<Node> all) {
    var n = new Node();
    n.Element = e;
    n.ClassName = e.Cached.ClassName ?? "";
    ControlType type = e.Cached.ControlType;
    n.ControlType = type == null ? "" : type.ProgrammaticName.Replace("ControlType.", "");
    n.HasInvoke = CachedTrue(e, AutomationElement.IsInvokePatternAvailableProperty);
    n.HasWindow = CachedTrue(e, AutomationElement.IsWindowPatternAvailableProperty);
    n.HasSelection = CachedTrue(e, AutomationElement.IsSelectionPatternAvailableProperty);
    string segment = n.ClassName.Length == 0 ? "_" : n.ClassName;
    n.Chain = parent == null ? segment : parent.Chain + "/" + segment;
    n.Path = (parent == null ? "" : parent.Path + "/") + n.ClassName + "[" + index + "]";
    n.SameClassIndex = sameClassIndex;
    all.Add(n);
    AutomationElementCollection children = e.CachedChildren;
    if (children != null) {
      var sameClass = new Dictionary<string, int>(StringComparer.Ordinal);
      int i = 0;
      foreach (AutomationElement child in children) {
        string cls = child.Cached.ClassName ?? "";
        int seen;
        sameClass.TryGetValue(cls, out seen);
        sameClass[cls] = seen + 1;
        n.Children.Add(Build(child, n, i, seen, all));
        i++;
      }
    }
    return n;
  }

  static bool CachedTrue(AutomationElement e, AutomationProperty property) {
    object v = e.GetCachedPropertyValue(property, true);
    return v is bool && (bool)v;
  }

  static string LiveName(Node n) {
    return n.Element.Current.Name ?? "";
  }

  static bool Matches(Selector s, Node n) {
    return s.Chain.IsMatch(n.Chain)
      && (s.ControlType == null || n.ControlType == s.ControlType)
      && (s.SameClassIndex < 0 || n.SameClassIndex == s.SameClassIndex)
      && (s.PathRegex == null || s.PathRegex.IsMatch(n.Path));
  }

  // ---------------- 環境檢查（白名單檢查點） ----------------

  static List<object> CheckStructure(Profile profile, Scene scene) {
    var results = new List<object>();
    var failed = new List<string>();
    foreach (Checkpoint c in profile.Checkpoints) {
      if (c.Window == "main") {
        results.Add(Evaluate(c, scene.Main, failed));
      } else {
        foreach (WindowTree t in scene.ChatWindows) results.Add(Evaluate(c, t, failed));
      }
    }
    if (failed.Count > 0) throw new UiaFailure("uia_structure_mismatch").With("failed", failed).With("checkpoints", results);
    return results;
  }

  static Dictionary<string, object> Evaluate(Checkpoint c, WindowTree tree, List<string> failed) {
    var r = new Dictionary<string, object>();
    r["id"] = c.Id;
    r["window"] = tree.Kind;
    if (c.AppliesIf != null && !tree.Nodes.Exists(delegate (Node n) { return c.AppliesIf.IsMatch(n.Chain); })) {
      r["status"] = "not_applicable";
      return r;
    }
    List<Node> selected = tree.Nodes.FindAll(delegate (Node n) { return Matches(c.Select, n); });
    string reason = null;
    if ((c.Count >= 0 && selected.Count != c.Count) || (c.MinCount >= 0 && selected.Count < c.MinCount)) reason = "count";
    foreach (Node n in selected) {
      if (reason != null) break;
      if (c.ControlType != null && n.ControlType != c.ControlType) { reason = "control_type"; break; }
      foreach (string pattern in c.Patterns) {
        bool has = pattern == "InvokePattern" ? n.HasInvoke : pattern == "WindowPattern" ? n.HasWindow : n.HasSelection;
        if (!has) { reason = "pattern"; break; }
      }
      if (reason == null && c.NameNonEmpty && LiveName(n).Length == 0) reason = "name_empty";
    }
    r["status"] = reason == null ? "pass" : "fail";
    r["matched"] = selected.Count;
    if (reason != null) {
      r["reason"] = reason;
      if (!failed.Contains(c.Id)) failed.Add(c.Id);
    }
    return r;
  }

  // ---------------- 指令 ----------------

  static List<Node> ChatListItems(Profile profile, Scene scene) {
    RequireChatsTab(profile, scene);
    return scene.Main.Nodes.FindAll(delegate (Node n) { return Matches(profile.ChatListItem, n); });
  }

  static void RequireChatsTab(Profile profile, Scene scene) {
    if (!scene.Main.Nodes.Exists(delegate (Node n) { return profile.ChatsTab.IsMatch(n.Chain); })) throw new UiaFailure("uia_chat_tab_not_active");
  }

  // 把聊天清單篩選切回「全部」，回傳切換後重新取得的畫面。
  // 篩選狀態讀不出來（IsSelected 只跟著焦點走）；UIA Invoke、SelectionItem.Select、MSAA DoDefaultAction 都不會切換，
  // PostMessage 滑鼠訊息會被 Qt 忽略（research-filter-group.md A、research-filter-bound.md）。
  // 可行的是對「全部」SetFocus，再用 PostMessage 把空白鍵送到 LINE 主視窗 hwnd：按鍵只進 LINE 主視窗，不經過全域輸入，
  // 不會落到其他程式或個別聊天視窗。剩下的空窗是「確認焦點」到「Qt 處理按鍵」之間 LINE 主視窗內部的焦點改變
  // （例如使用者剛好點了輸入框），所以：送鍵前確認焦點在「全部」；送鍵前後比對主視窗輸入框的 Value（只比對，不輸出、
  // 不寫回），有變化就回 uia_filter_switch_failed + draftChanged；送鍵後焦點不在「全部」也回 uia_filter_switch_failed。
  static Scene EnsureAllFilter(Profile profile, Scene scene, LineProcess line, int settleMs) {
    RequireChatsTab(profile, scene);
    List<Node> buttons = scene.Main.Nodes.FindAll(delegate (Node n) { return Matches(profile.FilterButton, n) && profile.FilterAllName.Contains(LiveName(n)); });
    if (buttons.Count != 1) throw new UiaFailure("uia_filter_not_found").With("matched", buttons.Count);
    AutomationElement all = buttons[0].Element;
    IntPtr window = MainWindowHandle(scene, line);
    List<string> draftsBefore = MainDrafts(profile, scene);
    try {
      all.SetFocus();
    } catch (InvalidOperationException) {
      throw new UiaFailure("uia_filter_switch_failed");
    }
    // LINE 在背景時，SetFocus 立刻返回，但焦點約 87 ms 後才到「全部」（測試電腦實測）：輪詢等焦點，最多 FocusWaitMs。
    Stopwatch focusWatch = Stopwatch.StartNew();
    while (!all.Current.HasKeyboardFocus) {
      if (focusWatch.ElapsedMilliseconds >= FocusWaitMs) throw new UiaFailure("uia_filter_switch_failed");
      Thread.Sleep(FocusPollMs);
    }
    if (!PostMessageW(window, WmKeyDown, (IntPtr)VkSpace, (IntPtr)SpaceDownLParam)) throw new UiaFailure("uia_filter_switch_failed");
    PostMessageW(window, WmKeyUp, (IntPtr)VkSpace, (IntPtr)SpaceUpLParam);
    Thread.Sleep(settleMs);
    Scene after = Observe(line, profile);
    if (!SameDrafts(draftsBefore, MainDrafts(profile, after))) throw new UiaFailure("uia_filter_switch_failed").With("draftChanged", true);
    if (!all.Current.HasKeyboardFocus) throw new UiaFailure("uia_filter_switch_failed");
    CheckStructure(profile, after);
    return after;
  }

  // 主視窗的 hwnd，並確認屬於 LINE 程序（PostMessage 只送到這個視窗）。
  static IntPtr MainWindowHandle(Scene scene, LineProcess line) {
    IntPtr window = new IntPtr(scene.Main.Nodes[0].Element.Current.NativeWindowHandle);
    uint pid;
    if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0 || !line.ProcessIds.Contains((int)pid)) throw new UiaFailure("uia_filter_switch_failed");
    return window;
  }

  // 主視窗裡輸入框（白名單 draftInput）的 Value，只用來比對送鍵前後是否相同；不回傳、不寫回。
  // 主視窗開著聊天室（有標題列）卻找不到輸入框 → 定位失敗，不能保護草稿，拒絕（第 3 輪審查 P2）。
  static List<string> MainDrafts(Profile profile, Scene scene) {
    var drafts = new List<string>();
    List<Node> inputs = scene.Main.Nodes.FindAll(delegate (Node x) { return Matches(profile.DraftInput, x); });
    bool chatOpen = scene.Main.Nodes.Exists(delegate (Node x) { return Matches(profile.ChatTitleBar, x); });
    if (chatOpen && inputs.Count == 0) throw new UiaFailure("uia_filter_switch_failed").With("draftInputFound", false);
    foreach (Node n in inputs) {
      object pattern;
      if (!n.Element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) throw new UiaFailure("uia_filter_switch_failed");
      drafts.Add(((ValuePattern)pattern).Current.Value ?? "");
    }
    return drafts;
  }

  static bool SameDrafts(List<string> before, List<string> after) {
    if (before.Count != after.Count) return false;
    for (int i = 0; i < before.Count; i++) if (!String.Equals(before[i], after[i], StringComparison.Ordinal)) return false;
    return true;
  }

  static Dictionary<string, object> FindChat(Profile profile, Scene scene, string title, string version) {
    List<Node> items = ChatListItems(profile, scene);
    var candidates = new List<object>();
    for (int i = 0; i < items.Count; i++) {
      string itemName = LiveName(items[i]);
      ChatItemInfo info = ParseChatItem(itemName, title, profile.Format);
      if (info == null) continue;
      var c = new Dictionary<string, object>();
      c["index"] = i;
      c["itemName"] = itemName;
      candidates.Add(InfoFields(c, info));
    }
    if (candidates.Count == 0) throw new UiaFailure("uia_chat_not_found").With("itemCount", items.Count);
    Dictionary<string, object> r = Ok();
    r["version"] = version;
    r["itemCount"] = items.Count;
    r["candidates"] = candidates;
    return r;
  }

  static Dictionary<string, object> OpenChat(Profile profile, Scene scene, LineProcess line, int index, string title, string itemName,
      int timeoutMs, int pollMs) {
    // 清單是虛擬化的（uia-capabilities §4、§12.6）：用這次重新列舉的結果核對，不沿用 find_chat 時的元素。
    List<Node> items = ChatListItems(profile, scene);
    if (index >= items.Count) throw new UiaFailure("uia_candidate_changed").With("itemCount", items.Count);
    Node item = items[index];
    RequireOpenableCandidate(LiveName(item), title, itemName, profile, items.Count);
    object pattern;
    if (!item.HasInvoke || !item.Element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) throw new UiaFailure("uia_invoke_unavailable");
    // 開啟前已經有標題相符的聊天室開著（主視窗或個別視窗）：Invoke 後無法分辨相符的是這次開啟的候選，
    // 還是原本就開著的聊天室，所以不 Invoke（第 3 輪審查 P1）。由呼叫者決定（例如 T5.2 只有一個候選時視為已開啟）。
    // 標題讀不到的已開聊天室也不能排除（第 4 輪審查 P1），一併拒絕。
    bool panelBefore;
    List<OpenTitle> before = ReadTitles(profile, scene, out panelBefore);
    int preexisting = DecideBeforeOpen(TitleMatches(before, title, profile));
    if (preexisting >= 0) throw new UiaFailure("uia_open_title_preexisting").With("window", before[preexisting].Window);
    // Invoke 前最後再讀一次 Name 並完整核對：同一列可能已經換成別的聊天室。
    RequireOpenableCandidate(LiveName(item), title, itemName, profile, items.Count);
    try {
      ((InvokePattern)pattern).Invoke();
    } catch (ElementNotAvailableException) {
      throw new UiaFailure("uia_candidate_changed").With("itemCount", items.Count);
    } catch (Exception) {
      throw new UiaFailure("uia_invoke_failed");
    }
    Stopwatch watch = Stopwatch.StartNew();
    while (true) {
      Thread.Sleep(pollMs);
      try {
        bool panelSeen;
        // Invoke 前沒有任何相符或標題未知的已開聊天室，所以現在相符的是 Invoke 後才出現的；仍要求剛好一個，
        // 而且所有已開聊天室的標題都讀得到（DecideOpened）。
        List<OpenTitle> opened = ReadTitles(profile, Observe(line, profile), out panelSeen);
        List<string> matches = TitleMatches(opened, title, profile);
        var kinds = new List<string>();
        foreach (OpenTitle t in opened) kinds.Add(t.Kind);
        int chosen = DecideOpened(matches, kinds);
        if (chosen >= 0) {
          Dictionary<string, object> r = Ok();
          r["version"] = line.Version;
          r["index"] = index;
          r["window"] = opened[chosen].Window;
          r["titleMatch"] = matches[chosen];
          r["chatKind"] = opened[chosen].Kind;
          return r;
        }
      } catch (ElementNotAvailableException) {
        // 畫面正在切換，下一輪再讀。
      }
      if (watch.ElapsedMilliseconds >= timeoutMs) throw new UiaFailure("uia_open_title_mismatch");
    }
  }

  // 候選核對：Name 還是 title 的候選，而且聊天室名稱確定等於 title。名稱邊界不確定（chatName 為 null，例如「N人」欄前面
  // 還有欄位：可能是未命名群組的成員，也可能是含分隔字串的預覽）或名稱比 title 長 → 不 Invoke、不切換畫面。
  // T5.2：有 itemName 時（呼叫者用預覽確認過那一列），Name 必須和它完全相同；同名聊天室換了位置或預覽變了都不 Invoke。
  static void RequireOpenableCandidate(string name, string title, string itemName, Profile profile, int itemCount) {
    if (itemName != null && name != itemName) throw new UiaFailure("uia_candidate_changed").With("itemCount", itemCount);
    ChatItemInfo candidate = ParseChatItem(name, title, profile.Format);
    if (candidate == null) throw new UiaFailure("uia_candidate_changed").With("itemCount", itemCount);
    if (candidate.ChatName != title) throw new UiaFailure("uia_candidate_name_mismatch");
  }

  sealed class OpenTitle {
    public WindowTree Tree;
    public string Window;
    public string Title;  // 標題列沒有 Name 非空的標題按鈕時為 null
    public string Kind;   // one_to_one、group、unknown（ChatKindOf）
  }

  // 每個已開聊天室標題和 title 的比對：exact、group_suffix、none；標題讀不到為 unknown。
  static List<string> TitleMatches(List<OpenTitle> opened, string title, Profile profile) {
    var matches = new List<string>();
    foreach (OpenTitle t in opened) matches.Add(t.Title == null ? "unknown" : MatchTitle(t.Title, title, profile.Format));
    return matches;
  }

  // 目前聊天室標題 = ChatMessagePanel 標題列（第一個 LcWidget）中第一個 Name 非空的 LcButton（F3〈實測〉第 4 項：Keep筆記的第一個按鈕沒有 Name）。
  static List<OpenTitle> ReadTitles(Profile profile, Scene scene, out bool panelSeen) {
    panelSeen = false;
    var titles = new List<OpenTitle>();
    var trees = new List<WindowTree>();
    trees.Add(scene.Main);
    trees.AddRange(scene.ChatWindows);
    foreach (WindowTree tree in trees) {
      foreach (Node bar in tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.ChatTitleBar, n); })) {
        panelSeen = true;
        string title = null;
        string callName = "";
        bool callSeen = false;
        foreach (Node child in bar.Children) {
          if (title == null && child.ClassName == profile.ChatTitleButtonClass) {
            string name = LiveName(child);
            if (name.Length > 0) title = name;
          } else if (!callSeen && child.ClassName == profile.ChatKindClass) {
            callName = LiveName(child);
            callSeen = true;
          }
        }
        // 標題讀不到（Title 為 null）也列出：呼叫者要能區分「沒有聊天室」和「聊天室標題未知」。
        var t = new OpenTitle();
        t.Tree = tree;
        t.Window = tree.Kind;
        t.Title = title;
        t.Kind = ChatKindOf(callName, profile);
        titles.Add(t);
      }
    }
    return titles;
  }

  static Dictionary<string, object> CurrentTitle(Profile profile, Scene scene, string version) {
    bool panelSeen;
    List<OpenTitle> titles = ReadTitles(profile, scene, out panelSeen);
    if (titles.Count == 0) throw new UiaFailure("uia_chat_not_open");
    // 任一個已開聊天室的標題讀不到就不回傳部分結果。
    if (titles.Exists(delegate (OpenTitle t) { return t.Title == null; })) throw new UiaFailure("uia_title_not_found");
    var chats = new List<object>();
    foreach (OpenTitle t in titles) {
      var c = new Dictionary<string, object>();
      c["window"] = t.Window;
      c["title"] = t.Title;
      c["chatKind"] = t.Kind;
      chats.Add(c);
    }
    Dictionary<string, object> r = Ok();
    r["version"] = version;
    r["chats"] = chats;
    return r;
  }

  // T5.2 read_messages：標題相符的已開聊天室（用 DecideOpened 的同一套規則：剛好一個相符、所有已開聊天室標題都讀得到、
  // group_suffix 要 chatKind 是 group）在它所在的視窗裡找訊息清單，回傳最後 count 項的 Name（舊到新）。
  // 一個視窗只有一個 ChatMessagePanel，所以訊息清單要剛好一個，否則不知道是哪個聊天室的。只讀 Name，不 Invoke、不捲動。
  static Dictionary<string, object> ReadMessages(Profile profile, Scene scene, string title, int count, string version) {
    bool panelSeen;
    List<OpenTitle> opened = ReadTitles(profile, scene, out panelSeen);
    if (opened.Count == 0) throw new UiaFailure("uia_chat_not_open");
    var kinds = new List<string>();
    foreach (OpenTitle t in opened) kinds.Add(t.Kind);
    int chosen = DecideOpened(TitleMatches(opened, title, profile), kinds);
    if (chosen < 0) throw new UiaFailure("uia_message_chat_not_found");
    WindowTree tree = opened[chosen].Tree;
    int titleBars = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.ChatTitleBar, n); }).Count;
    List<Node> lists = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.MessageList, n); });
    if (titleBars != 1 || lists.Count != 1) throw new UiaFailure("uia_message_list_not_found").With("matched", lists.Count);
    var items = new List<Node>();
    foreach (Node child in lists[0].Children) if (Matches(profile.MessageItem, child)) items.Add(child);
    var names = new List<string>();
    for (int i = Math.Max(0, items.Count - count); i < items.Count; i++) names.Add(LiveName(items[i]));
    Dictionary<string, object> r = Ok();
    r["version"] = version;
    r["window"] = opened[chosen].Window;
    r["itemCount"] = items.Count;
    r["names"] = names;
    return r;
  }

  // ---------------- T5.3 送文字（F3〈送出流程〉3～5、〈元件拆分〉） ----------------

  sealed class InputTarget {
    public OpenTitle Chat;
    public Node Input;
    public ValuePattern Value;
  }

  // 定位（四個 T5.3 指令共用）：標題相符的已開聊天室（DecideOpened：剛好一個相符、所有已開聊天室標題都讀得到、
  // group_suffix 要 chatKind 是 group）；在主視窗時要在「聊天」分頁；它所在的視窗裡標題列剛好一個、輸入框（白名單 inputBox）
  // 剛好一個而且有 ValuePattern。一個視窗只有一個 ChatMessagePanel，所以輸入框屬於這個聊天室。
  static InputTarget LocateInput(Profile profile, Scene scene, string title) {
    bool panelSeen;
    List<OpenTitle> opened = ReadTitles(profile, scene, out panelSeen);
    var kinds = new List<string>();
    foreach (OpenTitle t in opened) kinds.Add(t.Kind);
    int chosen = opened.Count == 0 ? -1 : DecideOpened(TitleMatches(opened, title, profile), kinds);
    if (chosen < 0) throw new UiaFailure("uia_state_chat_not_found");
    OpenTitle chat = opened[chosen];
    WindowTree tree = chat.Tree;
    if (tree.Kind == "main" && !tree.Nodes.Exists(delegate (Node n) { return profile.ChatsTab.IsMatch(n.Chain); })) {
      throw new UiaFailure("uia_state_not_chat_tab");
    }
    int titleBars = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.ChatTitleBar, n); }).Count;
    List<Node> inputs = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.InputBox, n); });
    if (titleBars != 1 || inputs.Count != 1) throw new UiaFailure("uia_state_input_not_found").With("matched", inputs.Count);
    object pattern;
    if (!inputs[0].Element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) throw new UiaFailure("uia_state_input_not_found").With("matched", 1);
    var target = new InputTarget();
    target.Chat = chat;
    target.Input = inputs[0];
    target.Value = (ValuePattern)pattern;
    return target;
  }

  static string InputValue(InputTarget t) {
    return t.Value.Current.Value ?? "";
  }

  // 該視窗訊息清單的項目數、最後一項與倒數第二項的 Name（沒有時為 null）。訊息清單要剛好一個。
  static int MessageSnapshot(Profile profile, WindowTree tree, out string prev, out string last) {
    List<Node> lists = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.MessageList, n); });
    if (lists.Count != 1) throw new UiaFailure("uia_message_list_not_found").With("matched", lists.Count);
    var items = new List<Node>();
    foreach (Node child in lists[0].Children) if (Matches(profile.MessageItem, child)) items.Add(child);
    last = items.Count == 0 ? null : LiveName(items[items.Count - 1]);
    prev = items.Count < 2 ? null : LiveName(items[items.Count - 2]);
    return items.Count;
  }

  /// <summary>
  /// 訊息清單是否在最後「新增」了一項（純函式）：項目數剛好多一項，而且送鍵前的最後一項現在是倒數第二項（往前移了一格）。
  /// 捲動或虛擬化換掉清單內容時，送鍵前的最後一項不會剛好在倒數第二項，不算新增（第 1 輪審查 P1-3）。
  /// 項目數不變時，「新增一項、最前面一項被移出」和「往下捲一格」無法區分，不算新增（回 unknown；第 2 輪審查 P1-3）。
  /// </summary>
  internal static bool Appended(int beforeCount, string beforeLast, int afterCount, string afterPrev, string afterLast) {
    if (afterLast == null || afterCount != beforeCount + 1) return false;
    return String.Equals(afterPrev, beforeLast, StringComparison.Ordinal);
  }

  /// <summary>
  /// 訊息項目 Name 是不是自己傳的這段文字（純函式）：完整等於「text, 時間」或「text, 時間, 已讀」（F3〈同名聊天室〉第 3 項的自己傳的格式；
  /// 時間欄、已讀欄的格式在白名單 nameFormat）。對方傳的是「寄件者, 內容, 時間」，多一欄，所以不會相符（第 1 輪審查 P1-2）；
  /// 唯一的例外是 text 本身就是「寄件者, 內容」的樣子，F3 已寫明。LINE 去掉頭尾空白時也接受。
  /// </summary>
  internal static bool IsOwnMessage(string name, string text, NameFormat format) {
    foreach (string body in new string[] { text, text.Trim() }) {
      string prefix = body + format.Separator;
      if (body.Length == 0 || !name.StartsWith(prefix, StringComparison.Ordinal)) continue;
      string[] fields = name.Substring(prefix.Length).Split(new string[] { format.Separator }, StringSplitOptions.None);
      if (fields.Length == 1 && format.TimeLabel.IsMatch(fields[0])) return true;
      if (fields.Length == 2 && format.TimeLabel.IsMatch(fields[0]) && format.ReadLabel.IsMatch(fields[1])) return true;
    }
    return false;
  }

  /// <summary>
  /// 結果檢查一輪的判斷（純函式）。value＝輸入框 Value（讀不到為 null）；afterCount／afterPrev／afterLast＝訊息清單（afterCount 讀不到為 null）。
  /// 回傳 sent、failed、unknown；null＝下一輪再讀。
  /// - sent：輸入框是空的，訊息清單在最後新增了一項（Appended），而且那一項是自己傳的這段文字（IsOwnMessage）。
  /// - failed：時限到了，輸入框還是 text。這只是「可能沒送出」：CheckResult 還要清空並觀察一段時間，確認清單沒有變化才回 failed。
  /// - unknown：時限到了，其他情況（輸入框空了但看不出新增的是這則、輸入框是別的文字、讀不到）。不重試。
  /// </summary>
  internal static string DecideSendResult(string value, string text, int beforeCount, string beforeLast, int? afterCount, string afterPrev,
      string afterLast, bool timedOut, NameFormat format) {
    if (value != null && afterCount.HasValue && value.Length == 0
        && Appended(beforeCount, beforeLast, afterCount.Value, afterPrev, afterLast) && IsOwnMessage(afterLast, text, format)) return "sent";
    if (!timedOut) return null;
    return value != null && String.Equals(value, text, StringComparison.Ordinal) ? "failed" : "unknown";
  }

  // 狀態檢查：定位、輸入框是空的。不改變畫面；草稿不讀出、不清除。
  static Dictionary<string, object> CheckState(Profile profile, Scene scene, string title, string version) {
    InputTarget t = LocateInput(profile, scene, title);
    if (InputValue(t).Length != 0) throw new UiaFailure("uia_state_draft_present");
    Dictionary<string, object> r = Ok();
    r["version"] = version;
    r["window"] = t.Chat.Window;
    r["inputFocused"] = t.Input.Element.Current.HasKeyboardFocus;
    return r;
  }

  // 文字輸入：再確認一次輸入框是空的（狀態檢查之後使用者可能又打字），SetValue，等 Value 等於 text。
  // 不相等（或 SetValue 失敗）時，只有輸入框的內容剛好是這次填的 text 才清空（ClearOwnText）；是別的內容（使用者在這期間打的字、
  // 或 LINE 改過的文字）就不動它（第 1 輪審查 P1-1）。這段文字不會被送出：送出動作要求 Value 完全等於 text。
  static Dictionary<string, object> SetText(Profile profile, Scene scene, string title, string text, int timeoutMs, int pollMs, string version) {
    InputTarget t = LocateInput(profile, scene, title);
    if (InputValue(t).Length != 0) throw new UiaFailure("uia_state_draft_present");
    try {
      t.Value.SetValue(text);
    } catch (ElementNotAvailableException) {
      throw;
    } catch (Exception) {
      throw new UiaFailure("uia_text_set_failed").With("cleared", ClearOwnText(t, text));
    }
    Stopwatch watch = Stopwatch.StartNew();
    while (!String.Equals(InputValue(t), text, StringComparison.Ordinal)) {
      if (watch.ElapsedMilliseconds >= timeoutMs) throw new UiaFailure("uia_text_mismatch").With("cleared", ClearOwnText(t, text));
      Thread.Sleep(pollMs);
    }
    Dictionary<string, object> r = Ok();
    r["version"] = version;
    r["window"] = t.Chat.Window;
    return r;
  }

  // 只在輸入框的內容完全等於這次填的 text 時清空，回傳是否清空成功（清空後 Value 是空字串）。內容不是 text 就不動，回 false。
  // UIA 的 ValuePattern 沒有「比對後寫入」：讀到 text 和寫入 "" 之間（同一個程序內連續兩個呼叫）使用者剛好打字的話，那幾個字會被清掉；
  // 這個空窗無法再縮小，F3 已寫明。
  static bool ClearOwnText(InputTarget t, string text) {
    try {
      if (!String.Equals(InputValue(t), text, StringComparison.Ordinal)) return false;
      t.Value.SetValue("");
      return InputValue(t).Length == 0;
    } catch (Exception) {
      return false;
    }
  }

  // 送出動作：輸入框 Value 等於 text、鍵盤焦點在輸入框（〈實測〉第 6 項：搜尋列開著時焦點在搜尋框），才把 Enter 用 PostMessage
  // 送到這個聊天室所在視窗的頂層 hwnd（確認屬於 LINE 程序）。按鍵只進 LINE 的這個視窗，不經過全域輸入。
  // 等焦點的期間使用者可能切換聊天室或焦點（第 1 輪審查 P1-5）：焦點到了之後重新取得畫面、重新定位（標題、分頁、輸入框），
  // 要求還是同一個視窗、同一個輸入框元素（RuntimeId 相同），而且這個輸入框有焦點、Value 等於 text，才立刻送鍵；送鍵前的訊息清單也在這時讀。
  // 剩下的空窗是「最後一次確認」到「LINE 處理 PostMessage 的按鍵」之間（同一個程序內連續的呼叫，毫秒級），F3 已寫明。
  static Dictionary<string, object> SendEnter(Profile profile, Scene scene, LineProcess line, string title, string text) {
    InputTarget t = LocateInput(profile, scene, title);
    if (!String.Equals(InputValue(t), text, StringComparison.Ordinal)) throw new UiaFailure("uia_send_input_mismatch");
    IntPtr window = TopWindowHandle(t, line);
    AutomationElement input = t.Input.Element;
    if (!input.Current.HasKeyboardFocus) {
      try {
        input.SetFocus();
      } catch (InvalidOperationException) {
        throw new UiaFailure("uia_send_focus_failed");
      }
      Stopwatch focusWatch = Stopwatch.StartNew();
      while (!input.Current.HasKeyboardFocus) {
        if (focusWatch.ElapsedMilliseconds >= FocusWaitMs) throw new UiaFailure("uia_send_focus_failed");
        Thread.Sleep(FocusPollMs);
      }
    }
    // 送鍵前重新定位並確認目標沒有變。
    InputTarget now = LocateInput(profile, Observe(line, profile), title);
    if (TopWindowHandle(now, line) != window || !Automation.Compare(now.Input.Element, input)) throw new UiaFailure("uia_send_target_changed");
    if (!now.Input.Element.Current.HasKeyboardFocus) throw new UiaFailure("uia_send_focus_failed");
    if (!String.Equals(InputValue(now), text, StringComparison.Ordinal)) throw new UiaFailure("uia_send_input_mismatch");
    string beforePrev, beforeLast;
    int beforeCount = MessageSnapshot(profile, now.Chat.Tree, out beforePrev, out beforeLast);
    List<string> beforeTail = MessageTail(profile, now.Chat.Tree, MediaTailSize);
    if (!PostMessageW(window, WmKeyDown, (IntPtr)VkReturn, (IntPtr)ReturnDownLParam)) throw new UiaFailure("uia_send_post_failed");
    PostMessageW(window, WmKeyUp, (IntPtr)VkReturn, (IntPtr)ReturnUpLParam);
    Dictionary<string, object> r = Ok();
    r["version"] = line.Version;
    r["window"] = now.Chat.Window;
    r["beforeCount"] = beforeCount;
    r["beforeLast"] = beforeLast;
    r["beforeTail"] = beforeTail;
    return r;
  }

  // 聊天室所在視窗的頂層 hwnd，並確認屬於 LINE 程序。
  static IntPtr TopWindowHandle(InputTarget t, LineProcess line) {
    IntPtr window = new IntPtr(t.Chat.Tree.Nodes[0].Element.Current.NativeWindowHandle);
    uint pid;
    if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0 || !line.ProcessIds.Contains((int)pid)) {
      throw new UiaFailure("uia_send_window_invalid");
    }
    return window;
  }

  // 結果檢查：每 pollMs 重新取得畫面、定位、讀輸入框與訊息清單，交給 DecideSendResult。讀不到（畫面切換、使用者切走聊天室）
  // 就下一輪再讀，時限到了是 unknown。
  // DecideSendResult 回 failed（時限到了輸入框還是 text）時：只在內容還是 text 時清空（不讓這段文字留在輸入框被之後的 Enter 送出），
  // 再等 settleMs，輸入框是空的、訊息清單和送鍵前完全相同，才回 failed；否則是 unknown（Enter 可能在讀取和清空之間生效，
  // 而清單還沒更新，第 1 輪審查 P1-4）。不論 failed 或 unknown，呼叫者都不重送（F4〈送出規則〉）。
  static Dictionary<string, object> CheckResult(Profile profile, LineProcess line, string title, string text, int beforeCount, string beforeLast,
      int timeoutMs, int pollMs, int settleMs) {
    Stopwatch watch = Stopwatch.StartNew();
    string result;
    InputTarget last = null;
    while (true) {
      bool timedOut = watch.ElapsedMilliseconds >= timeoutMs;
      string value = null, afterPrev = null, afterLast = null;
      int? afterCount = null;
      last = null;
      try {
        InputTarget t = LocateInput(profile, Observe(line, profile), title);
        value = InputValue(t);
        afterCount = MessageSnapshot(profile, t.Chat.Tree, out afterPrev, out afterLast);
        last = t;
      } catch (UiaFailure) {
        value = null;
      } catch (ElementNotAvailableException) {
        value = null;
      }
      result = DecideSendResult(value, text, beforeCount, beforeLast, afterCount, afterPrev, afterLast, timedOut, profile.Format);
      if (result != null) break;
      Thread.Sleep(pollMs);
    }
    bool cleared = false;
    if (result == "failed") {
      result = "unknown";
      cleared = last != null && ClearOwnText(last, text);
      if (cleared) {
        Thread.Sleep(settleMs);
        try {
          InputTarget t = LocateInput(profile, Observe(line, profile), title);
          string afterPrev, afterLast;
          int afterCount = MessageSnapshot(profile, t.Chat.Tree, out afterPrev, out afterLast);
          if (InputValue(t).Length == 0 && afterCount == beforeCount && String.Equals(afterLast, beforeLast, StringComparison.Ordinal)) result = "failed";
        } catch (UiaFailure) {
        } catch (ElementNotAvailableException) {
        }
      }
    }
    Dictionary<string, object> r = Ok();
    r["version"] = line.Version;
    r["result"] = result;
    r["cleared"] = cleared;
    return r;
  }

  // ---------------- T6.3 送圖片、送檔案（F3〈送檔案〉） ----------------

  [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr owner);
  [DllImport("user32.dll", SetLastError = true)] static extern bool CloseClipboard();
  [DllImport("user32.dll", SetLastError = true)] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint format);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormatW(string name);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
  [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CopyEnhMetaFileW(IntPtr source, string file);
  [DllImport("gdi32.dll")] static extern bool DeleteEnhMetaFile(IntPtr metafile);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr param);
  delegate bool EnumWindowsProc(IntPtr window, IntPtr param);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string className, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wParam, string lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wParam, StringBuilder lParam);
  [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

  const uint CfBitmap = 2, CfMetafilePict = 3, CfDib = 8, CfPalette = 9, CfEnhMetafile = 14;
  const uint GmemMoveable = 0x0002;
  const uint GwOwner = 4;
  const uint WmSetText = 0x000C, WmGetText = 0x000D, WmGetTextLength = 0x000E, WmClose = 0x0010, BmClick = 0x00F5;
  const uint InputKeyboard = 1, KeyEventFKeyUp = 0x0002;
  const ushort VkControl = 0x11, VkV = 0x56;
  const int ClipboardOpenWaitMs = 1000;

  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint Type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion { [FieldOffset(0)] public MOUSEINPUT Mouse; [FieldOffset(0)] public KEYBDINPUT Keyboard; }
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int Dx, Dy; public uint MouseData, Flags, Time; public IntPtr ExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort Vk, Scan; public uint Flags, Time; public IntPtr ExtraInfo; }

  // 剪貼簿備份：HGLOBAL 的格式複製位元組，EMF 用 CopyEnhMetaFile。CF_BITMAP、CF_METAFILEPICT、CF_PALETTE 由 Windows 從 DIB／EMF 合成，
  // 不另外備份；owner-display、GDI 物件、私有格式無法複製，記在 Dropped（還原後少了這些格式）。
  // Sequence：備份時（持有剪貼簿時取得）的版本；放圖片前核對，不同代表備份已過期，不動剪貼簿。
  sealed class ClipboardBackup {
    public readonly List<KeyValuePair<uint, byte[]>> Data = new List<KeyValuePair<uint, byte[]>>();
    public IntPtr Emf = IntPtr.Zero;
    public int Dropped;
    public uint Sequence;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateWindowExW(uint exStyle, string className, string windowName, uint style, int x, int y, int width, int height,
    IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);
  static readonly IntPtr HwndMessage = new IntPtr(-3);
  const int AlertCloseWaitMs = 2000;
  const int FileDialogSettleMs = 300;   // 選檔視窗切換資料夾後，再等一下才寫入完整路徑

  // 剪貼簿的 owner：自己建立的 message-only 視窗。OpenClipboard(NULL) 後 EmptyClipboard 會讓 owner 變成 NULL，SetClipboardData 依文件會失敗
  // （T6.3 第 1 輪審查 P1）；用自己的 hwnd 當 owner，之後也用「owner 還是這個 hwnd」確認剪貼簿還是自己寫的（別的程式寫入就會換 owner）。
  static IntPtr CreateClipboardOwner() {
    IntPtr window = CreateWindowExW(0, "STATIC", "LineUiaClipboard", 0, 0, 0, 0, 0, HwndMessage, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    if (window == IntPtr.Zero) throw new UiaFailure("uia_clipboard_busy");
    return window;
  }

  static void OpenClipboardWait(IntPtr owner) {
    Stopwatch watch = Stopwatch.StartNew();
    while (!OpenClipboard(owner)) {
      if (watch.ElapsedMilliseconds >= ClipboardOpenWaitMs) throw new UiaFailure("uia_clipboard_busy");
      Thread.Sleep(20);
    }
  }

  static ClipboardBackup BackupClipboard(IntPtr owner) {
    var backup = new ClipboardBackup();
    OpenClipboardWait(owner);
    try {
      backup.Sequence = GetClipboardSequenceNumber();
      uint format = 0;
      while ((format = EnumClipboardFormats(format)) != 0) {
        if (format == CfBitmap || format == CfMetafilePict || format == CfPalette) continue;
        if (format == CfEnhMetafile) {
          IntPtr source = GetClipboardData(format);
          IntPtr copy = source == IntPtr.Zero ? IntPtr.Zero : CopyEnhMetaFileW(source, null);
          if (copy == IntPtr.Zero) backup.Dropped++; else backup.Emf = copy;
          continue;
        }
        if ((format >= 0x0080 && format <= 0x008F) || (format >= 0x0200 && format <= 0x03FF)) { backup.Dropped++; continue; }
        IntPtr handle = GetClipboardData(format);
        byte[] bytes = handle == IntPtr.Zero ? null : CopyGlobal(handle);
        if (bytes == null) backup.Dropped++; else backup.Data.Add(new KeyValuePair<uint, byte[]>(format, bytes));
      }
    } finally {
      CloseClipboard();
    }
    return backup;
  }

  static byte[] CopyGlobal(IntPtr handle) {
    ulong size = GlobalSize(handle).ToUInt64();
    if (size == 0 || size > int.MaxValue) return null;
    IntPtr p = GlobalLock(handle);
    if (p == IntPtr.Zero) return null;
    try {
      var bytes = new byte[(int)size];
      Marshal.Copy(p, bytes, 0, bytes.Length);
      return bytes;
    } finally {
      GlobalUnlock(handle);
    }
  }

  static bool PutGlobal(uint format, byte[] bytes) {
    IntPtr handle = GlobalAlloc(GmemMoveable, new UIntPtr((ulong)Math.Max(1, bytes.Length)));
    if (handle == IntPtr.Zero) return false;
    IntPtr p = GlobalLock(handle);
    if (p == IntPtr.Zero) { GlobalFree(handle); return false; }
    Marshal.Copy(bytes, 0, p, bytes.Length);
    GlobalUnlock(handle);
    if (SetClipboardData(format, handle) == IntPtr.Zero) { GlobalFree(handle); return false; }
    return true;
  }

  // 已經持有剪貼簿、而且剛 EmptyClipboard 之後：把備份放回去。EMF 交給剪貼簿後就不再屬於自己。
  static bool WriteBackup(ClipboardBackup backup) {
    bool ok = true;
    foreach (KeyValuePair<uint, byte[]> e in backup.Data) ok &= PutGlobal(e.Key, e.Value);
    if (backup.Emf != IntPtr.Zero) {
      if (SetClipboardData(CfEnhMetafile, backup.Emf) == IntPtr.Zero) { ok = false; DeleteEnhMetaFile(backup.Emf); }
      backup.Emf = IntPtr.Zero;
    }
    return ok;
  }

  /// <summary>
  /// 只放自己的圖片（CF_DIB 與 PNG），回傳放入後的 sequence number（自己是 owner 時才有意義）。
  /// - 開啟後先核對 sequence 還是備份時的版本；不同（備份後別人寫過）就不動剪貼簿，丟 uia_clipboard_changed，modified 為 false。
  /// - EmptyClipboard 之後放入失敗：在同一次持有中把備份放回去，丟 uia_clipboard_busy；modified 為 true、restoredInline 表示是否放回成功。
  /// </summary>
  static uint PutImage(IntPtr owner, ClipboardBackup backup, byte[] dib, byte[] png, out bool modified, out bool restoredInline) {
    modified = false;
    restoredInline = false;
    OpenClipboardWait(owner);
    try {
      if (GetClipboardSequenceNumber() != backup.Sequence) throw new UiaFailure("uia_clipboard_changed");
      if (!EmptyClipboard()) throw new UiaFailure("uia_clipboard_busy");
      modified = true;
      if (!PutGlobal(CfDib, dib) || !PutGlobal(RegisterClipboardFormatW("PNG"), png)) {
        restoredInline = EmptyClipboard() && WriteBackup(backup);
        throw new UiaFailure("uia_clipboard_busy").With("restored", restoredInline);
      }
    } finally {
      CloseClipboard();
    }
    uint ours = GetClipboardSequenceNumber();
    if (GetClipboardOwner() != owner) throw new UiaFailure("uia_clipboard_changed");
    return ours;
  }

  // 剪貼簿還是自己放的：owner 是自己的視窗，而且 sequence 是放入後的值。
  static bool StillOurs(IntPtr owner, uint ours) {
    return GetClipboardOwner() == owner && GetClipboardSequenceNumber() == ours;
  }

  // 還原：剪貼簿還是自己放的才還原；否則已經是別人的新內容，不動。
  static bool RestoreClipboard(IntPtr owner, ClipboardBackup backup, uint ours) {
    if (!StillOurs(owner, ours)) { ReleaseBackup(backup); return false; }
    try { OpenClipboardWait(owner); } catch (UiaFailure) { ReleaseBackup(backup); return false; }
    try {
      if (!StillOurs(owner, ours) || !EmptyClipboard()) { ReleaseBackup(backup); return false; }
      return WriteBackup(backup);
    } finally {
      CloseClipboard();
    }
  }

  static void ReleaseBackup(ClipboardBackup backup) {
    if (backup.Emf != IntPtr.Zero) { DeleteEnhMetaFile(backup.Emf); backup.Emf = IntPtr.Zero; }
  }

  // 圖片檔 → CF_DIB（BMP 去掉 14 位元組的檔頭）與 PNG（.png 用原檔，其他轉成 PNG）。
  static void EncodeImage(string path, out byte[] dib, out byte[] png) {
    byte[] raw;
    try {
      var info = new FileInfo(path);
      if (!info.Exists || info.Length < 1 || info.Length > MaxImageBytes) throw new UiaFailure("uia_file_unreadable");
      raw = File.ReadAllBytes(path);
    } catch (UiaFailure) { throw; } catch (Exception) { throw new UiaFailure("uia_file_unreadable"); }
    try {
      using (var input = new MemoryStream(raw))
      using (System.Drawing.Image image = System.Drawing.Image.FromStream(input))
      using (var bitmap = new System.Drawing.Bitmap(image)) {
        using (var bmp = new MemoryStream()) {
          bitmap.Save(bmp, System.Drawing.Imaging.ImageFormat.Bmp);
          byte[] file = bmp.ToArray();
          if (file.Length <= 14) throw new UiaFailure("uia_image_unreadable");
          dib = new byte[file.Length - 14];
          Array.Copy(file, 14, dib, 0, dib.Length);
        }
        if (String.Equals(Path.GetExtension(path), ".png", StringComparison.OrdinalIgnoreCase)) {
          png = raw;
        } else {
          using (var pngStream = new MemoryStream()) {
            bitmap.Save(pngStream, System.Drawing.Imaging.ImageFormat.Png);
            png = pngStream.ToArray();
          }
        }
      }
    } catch (UiaFailure) { throw; } catch (Exception) { throw new UiaFailure("uia_image_unreadable"); }
  }

  // 這個聊天室視窗或主視窗底下的 LINE 提示視窗（AlertWindow，owned window）。
  static List<Node> Alerts(Profile profile, Scene scene) {
    var found = new List<Node>();
    found.AddRange(scene.Main.Nodes.FindAll(delegate (Node n) { return Matches(profile.AlertWindow, n); }));
    foreach (WindowTree t in scene.ChatWindows) found.AddRange(t.Nodes.FindAll(delegate (Node n) { return Matches(profile.AlertWindow, n); }));
    return found;
  }

  // 用 WindowPattern.Close 關閉提示視窗，不選任何按鈕（格式不支援的視窗有「傳送」：按了會壓縮後送出）。
  // 關閉後重新觀察，AlertCloseWaitMs 內提示視窗都消失才回 true；沒有消失（沒有 WindowPattern、Close 失敗）回 false，呼叫者要回報（第 1 輪審查 P2）。
  static bool CloseAlerts(Profile profile, LineProcess line, List<Node> alerts) {
    foreach (Node n in alerts) {
      try {
        object pattern;
        if (n.Element.TryGetCurrentPattern(WindowPattern.Pattern, out pattern)) ((WindowPattern)pattern).Close();
      } catch (ElementNotAvailableException) {
      } catch (InvalidOperationException) {
      }
    }
    Stopwatch watch = Stopwatch.StartNew();
    while (true) {
      try {
        if (Alerts(profile, Observe(line, profile)).Count == 0) return true;
      } catch (UiaFailure) {
      } catch (ElementNotAvailableException) {
      }
      if (watch.ElapsedMilliseconds >= AlertCloseWaitMs) return false;
      Thread.Sleep(100);
    }
  }

  static void PressCtrlV() {
    var inputs = new INPUT[4];
    ushort[] keys = new ushort[] { VkControl, VkV, VkV, VkControl };
    for (int i = 0; i < 4; i++) {
      inputs[i].Type = InputKeyboard;
      inputs[i].U.Keyboard.Vk = keys[i];
      inputs[i].U.Keyboard.Flags = i >= 2 ? KeyEventFKeyUp : 0;
    }
    if (SendInput(4, inputs, Marshal.SizeOf(typeof(INPUT))) != 4) throw new UiaFailure("uia_paste_focus_failed");
  }

  // 圖片 (a)：見檔頭。剪貼簿一定在 finally 還原（sequence 沒變才還原）。
  // 送 Ctrl+V 用 SendInput（PostMessage 帶不了 Ctrl 的狀態），所以按之前確認前景視窗就是這個聊天室所在的視窗；
  // 確認和 SendInput 之間的空窗（毫秒級）使用者剛好切走視窗時，Ctrl+V 會貼到別的程式（貼的是這張圖片），F3 寫明。
  static Dictionary<string, object> PasteImage(Profile profile, Scene scene, LineProcess line, string title, string path, int timeoutMs, int pollMs) {
    InputTarget t = LocateInput(profile, scene, title);
    if (InputValue(t).Length != 0) throw new UiaFailure("uia_state_draft_present");
    if (Alerts(profile, scene).Count != 0) throw new UiaFailure("uia_alert_preexisting");
    IntPtr window = TopWindowHandle(t, line);
    byte[] dib, png;
    EncodeImage(path, out dib, out png);
    IntPtr owner = CreateClipboardOwner();
    ClipboardBackup backup = null;
    uint ours = 0;
    bool placed = false;
    bool restored = false;
    try {
      backup = BackupClipboard(owner);
      bool modified, restoredInline;
      try {
        ours = PutImage(owner, backup, dib, png, out modified, out restoredInline);
      } catch (UiaFailure) {
        // 沒有改過剪貼簿，或已在同一次持有中放回備份：不要再認領目前的剪貼簿（第 1 輪審查 P1）。
        ReleaseBackup(backup);
        throw;
      }
      placed = true;
      AutomationElement input = t.Input.Element;
      if (!input.Current.HasKeyboardFocus) {
        try { input.SetFocus(); } catch (InvalidOperationException) { throw new UiaFailure("uia_paste_focus_failed"); }
        Stopwatch focusWatch = Stopwatch.StartNew();
        while (!input.Current.HasKeyboardFocus) {
          if (focusWatch.ElapsedMilliseconds >= FocusWaitMs) throw new UiaFailure("uia_paste_focus_failed");
          Thread.Sleep(FocusPollMs);
        }
      }
      InputTarget now = LocateInput(profile, Observe(line, profile), title);
      if (TopWindowHandle(now, line) != window || !Automation.Compare(now.Input.Element, input)) throw new UiaFailure("uia_send_target_changed");
      if (InputValue(now).Length != 0) throw new UiaFailure("uia_state_draft_present");
      if (!now.Input.Element.Current.HasKeyboardFocus || GetForegroundWindow() != window) throw new UiaFailure("uia_paste_focus_failed");
      if (!StillOurs(owner, ours)) throw new UiaFailure("uia_clipboard_changed");
      PressCtrlV();
      Stopwatch watch = Stopwatch.StartNew();
      while (true) {
        Scene seen = Observe(line, profile);
        List<Node> alerts = Alerts(profile, seen);
        if (alerts.Count > 0) {
          if (!CloseAlerts(profile, line, alerts)) throw new UiaFailure("uia_alert_close_failed");
          throw new UiaFailure("uia_paste_alert").With("cleared", ClearOwnText(LocateInput(profile, Observe(line, profile), title), profile.ImageDraftValue));
        }
        InputTarget current = LocateInput(profile, seen, title);
        string value = InputValue(current);
        if (String.Equals(value, profile.ImageDraftValue, StringComparison.Ordinal)) break;
        if (watch.ElapsedMilliseconds >= timeoutMs) throw new UiaFailure("uia_paste_mismatch").With("cleared", ClearOwnText(current, profile.ImageDraftValue));
        Thread.Sleep(pollMs);
      }
    } finally {
      if (placed) restored = RestoreClipboard(owner, backup, ours);
      DestroyWindow(owner);
    }
    Dictionary<string, object> r = Ok();
    r["version"] = line.Version;
    r["window"] = t.Chat.Window;
    r["restored"] = restored;
    r["droppedFormats"] = backup.Dropped;
    return r;
  }

  static string ClassOf(IntPtr window) {
    var name = new StringBuilder(256);
    return GetClassNameW(window, name, name.Capacity) > 0 ? name.ToString() : "";
  }

  static string TextOf(IntPtr window) {
    int length = (int)SendMessageW(window, WmGetTextLength, IntPtr.Zero, IntPtr.Zero);
    if (length < 0 || length > 32767) return null;
    var text = new StringBuilder(length + 1);
    SendMessageW(window, WmGetText, new IntPtr(text.Capacity), text);
    return text.ToString();
  }

  // 這個視窗擁有的選檔視窗（Win32 class 與白名單相同、owner 是 owner、屬於 LINE 程序）。
  static List<IntPtr> FileDialogs(FileDialogSpec spec, LineProcess line, IntPtr owner) {
    var found = new List<IntPtr>();
    EnumWindows(delegate (IntPtr w, IntPtr param) {
      uint pid;
      if (GetWindow(w, GwOwner) == owner && GetWindowThreadProcessId(w, out pid) != 0 && line.ProcessIds.Contains((int)pid)
          && ClassOf(w) == spec.ClassName) found.Add(w);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // 選檔視窗跳出的訊息框（例如「找不到檔案」）：LINE 程序、owner 是選檔視窗、class 與選檔視窗相同（#32770）、可見。
  // 選檔視窗平常就擁有隱藏的視窗（IME 等），不能全部算進來（T6.3 實機 r3 A2）。
  static List<IntPtr> OwnedPopups(FileDialogSpec spec, LineProcess line, IntPtr owner) {
    var found = new List<IntPtr>();
    EnumWindows(delegate (IntPtr w, IntPtr param) {
      uint pid;
      if (GetWindow(w, GwOwner) == owner && GetWindowThreadProcessId(w, out pid) != 0 && line.ProcessIds.Contains((int)pid)
          && IsWindowVisible(w) && ClassOf(w) == spec.ClassName) found.Add(w);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // 關閉選檔視窗跳出的訊息框與選檔視窗本身（都用 WM_CLOSE，不按任何鈕）。
  // 先關訊息框（等它消失），再關選檔視窗，都要確認消失。afterOpen：已經按過最後一次「開啟」，關不掉時不確定有沒有送出，回 stuck。
  static UiaFailure ClosePopupsAndDialog(FileDialogSpec spec, LineProcess line, IntPtr dialog, string code, bool afterOpen) {
    bool closed = WaitClosed(OwnedPopups(spec, line, dialog)) && WaitClosed(new List<IntPtr> { dialog });
    if (closed) return new UiaFailure(code);
    if (afterOpen) return code == "uia_file_dialog_stuck" ? new UiaFailure(code) : new UiaFailure("uia_file_dialog_stuck").With("cause", code);
    return new UiaFailure("uia_file_dialog_close_failed").With("cause", code);
  }

  // 寫入檔名欄並讀回核對。
  static bool SetEditText(IntPtr edit, string text) {
    SendMessageW(edit, WmSetText, IntPtr.Zero, text);
    return String.Equals(TextOf(edit), text, StringComparison.Ordinal);
  }

  // 選檔視窗的直接子層按鈕：GetDlgItem 拿到的 hwnd 的父視窗是對話框、class 是 Button、ctrlId 相同、文字完全相等。
  // 不用 UIA 的 AutomationId（檔案清單項目的 AutomationId 也是 1、2…，T6.1 誤送事故）。
  static IntPtr DialogButton(IntPtr dialog, int id, string text) {
    IntPtr button = GetDlgItem(dialog, id);
    if (button == IntPtr.Zero || GetParent(button) != dialog || ClassOf(button) != "Button" || GetDlgCtrlID(button) != id) return IntPtr.Zero;
    return String.Equals(TextOf(button), text, StringComparison.Ordinal) ? button : IntPtr.Zero;
  }

  // 檔名欄：ComboBoxEx32 → ComboBox → Edit，ctrlId 都是 fileNameId，每一層的父視窗都是上一層（測試電腦實測）。
  static IntPtr FileNameEdit(IntPtr dialog, int id) {
    IntPtr ex = GetDlgItem(dialog, id);
    if (ex == IntPtr.Zero || GetParent(ex) != dialog || ClassOf(ex) != "ComboBoxEx32") return IntPtr.Zero;
    IntPtr combo = FindWindowExW(ex, IntPtr.Zero, "ComboBox", null);
    if (combo == IntPtr.Zero || GetDlgCtrlID(combo) != id || FindWindowExW(ex, combo, "ComboBox", null) != IntPtr.Zero) return IntPtr.Zero;
    IntPtr edit = FindWindowExW(combo, IntPtr.Zero, "Edit", null);
    if (edit == IntPtr.Zero || GetDlgCtrlID(edit) != id || FindWindowExW(combo, edit, "Edit", null) != IntPtr.Zero) return IntPtr.Zero;
    return edit;
  }

  // 對選檔視窗送 WM_CLOSE，等 AlertCloseWaitMs 確認它消失。關不掉時回 uia_file_dialog_close_failed（選檔視窗還開著，要使用者處理；
  // 原本的代碼放在 cause，TS 端串成「代碼:下層代碼」）。最後一次按「開啟」之後的失敗不走這裡，關不掉時是 stuck（ClosePopupsAndDialog 的 afterOpen）。
  static UiaFailure CloseDialog(IntPtr dialog, string code) {
    return WaitClosed(new List<IntPtr> { dialog }) ? new UiaFailure(code) : new UiaFailure("uia_file_dialog_close_failed").With("cause", code);
  }

  static bool WaitClosed(List<IntPtr> windows) {
    foreach (IntPtr w in windows) if (IsWindow(w)) PostMessageW(w, WmClose, IntPtr.Zero, IntPtr.Zero);
    Stopwatch watch = Stopwatch.StartNew();
    while (true) {
      if (windows.TrueForAll(delegate (IntPtr w) { return !IsWindow(w); })) return true;
      if (watch.ElapsedMilliseconds >= AlertCloseWaitMs) return false;
      Thread.Sleep(50);
    }
  }

  // 檔案 (b)：見檔頭。只操作 #32770 的直接子層 HWND；任何一項核對失敗就 WM_CLOSE（等同取消），不猜、不碰檔案清單。
  // 按「開啟」就會送出（P5），所以所有核對都在 BM_CLICK 之前完成。回傳 Invoke 前的訊息清單，給結果檢查用。
  static Dictionary<string, object> SendFile(Profile profile, Scene scene, LineProcess line, string title, string path, int dialogTimeoutMs, int pollMs) {
    FileDialogSpec spec = profile.FileDialog;
    InputTarget t = LocateInput(profile, scene, title);
    if (InputValue(t).Length != 0) throw new UiaFailure("uia_state_draft_present");
    if (Alerts(profile, scene).Count != 0) throw new UiaFailure("uia_alert_preexisting");
    IntPtr window = TopWindowHandle(t, line);
    if (FileDialogs(spec, line, window).Count != 0) throw new UiaFailure("uia_file_dialog_preexisting");
    List<Node> buttons = t.Chat.Tree.Nodes.FindAll(delegate (Node n) {
      return Matches(profile.SendFileButton, n) && profile.SendFileName.Contains(LiveName(n));
    });
    object invokePattern;
    if (buttons.Count != 1 || !buttons[0].Element.TryGetCurrentPattern(InvokePattern.Pattern, out invokePattern)) {
      throw new UiaFailure("uia_file_button_not_found").With("matched", buttons.Count);
    }
    string beforePrev, beforeLast;
    int beforeCount = MessageSnapshot(profile, t.Chat.Tree, out beforePrev, out beforeLast);
    List<string> beforeTail = MessageTail(profile, t.Chat.Tree, MediaTailSize);
    try {
      ((InvokePattern)invokePattern).Invoke();
    } catch (ElementNotAvailableException) {
      throw;
    } catch (Exception) {
      throw new UiaFailure("uia_invoke_failed");
    }
    Stopwatch watch = Stopwatch.StartNew();
    List<IntPtr> dialogs;
    while ((dialogs = FileDialogs(spec, line, window)).Count == 0) {
      if (watch.ElapsedMilliseconds >= dialogTimeoutMs) throw new UiaFailure("uia_file_dialog_not_found");
      Thread.Sleep(pollMs);
    }
    if (dialogs.Count != 1) {
      if (!WaitClosed(dialogs)) throw new UiaFailure("uia_file_dialog_close_failed").With("cause", "uia_file_dialog_ambiguous");
      throw new UiaFailure("uia_file_dialog_ambiguous");
    }
    IntPtr dialog = dialogs[0];
    if (!String.Equals(TextOf(dialog), spec.Title, StringComparison.Ordinal)) throw CloseDialog(dialog, "uia_file_dialog_mismatch");
    IntPtr open = DialogButton(dialog, spec.OpenId, spec.OpenText);
    IntPtr cancel = DialogButton(dialog, spec.CancelId, spec.CancelText);
    if (open == IntPtr.Zero || cancel == IntPtr.Zero) throw CloseDialog(dialog, "uia_file_dialog_button_mismatch");
    IntPtr edit = FileNameEdit(dialog, spec.FileNameId);
    if (edit == IntPtr.Zero) throw CloseDialog(dialog, "uia_file_dialog_edit_not_found");
    // 第 1 段：先切到檔案所在的資料夾。選檔視窗收到完整路徑時，會在切換資料夾完成前就在原本的資料夾找檔名，
    // 跳出「找不到檔案」（T6.3 實機 A2）。資料夾路徑（結尾是 \）按「開啟」只會切換資料夾，不會送出。
    string folder = Path.GetDirectoryName(path);
    if (String.IsNullOrEmpty(folder)) throw CloseDialog(dialog, "uia_file_dialog_text_mismatch");
    string folderText = folder.EndsWith("\\", StringComparison.Ordinal) ? folder : folder + "\\";
    if (!SetEditText(edit, folderText)) throw CloseDialog(dialog, "uia_file_dialog_text_mismatch");
    if (!PostMessageW(open, BmClick, IntPtr.Zero, IntPtr.Zero)) throw CloseDialog(dialog, "uia_file_dialog_button_mismatch");
    Stopwatch navigateWatch = Stopwatch.StartNew();
    while (true) {
      // 資料夾路徑不應該讓選檔視窗關閉；關了代表狀態不明（沒有選檔案，但不猜），當成 stuck。
      if (!IsWindow(dialog)) throw new UiaFailure("uia_file_dialog_stuck");
      if (OwnedPopups(spec, line, dialog).Count != 0) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_navigate_failed", false);
      IntPtr current = FileNameEdit(dialog, spec.FileNameId);
      if (current != IntPtr.Zero && !String.Equals(TextOf(current), folderText, StringComparison.Ordinal)) break;
      if (navigateWatch.ElapsedMilliseconds >= dialogTimeoutMs) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_navigate_failed", false);
      Thread.Sleep(pollMs);
    }
    Thread.Sleep(FileDialogSettleMs);
    // 第 2 段：重新核對按鈕與檔名欄，寫入完整路徑並讀回。
    open = DialogButton(dialog, spec.OpenId, spec.OpenText);
    edit = FileNameEdit(dialog, spec.FileNameId);
    if (open == IntPtr.Zero || DialogButton(dialog, spec.CancelId, spec.CancelText) == IntPtr.Zero) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_button_mismatch", false);
    if (edit == IntPtr.Zero) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_edit_not_found", false);
    if (!SetEditText(edit, path)) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_text_mismatch", false);
    // 按下前最後一次確認：還是同一個對話框、同一顆開啟鈕、檔名欄還是這個路徑、沒有跳出的訊息框。
    if (!IsWindow(dialog) || OwnedPopups(spec, line, dialog).Count != 0 || DialogButton(dialog, spec.OpenId, spec.OpenText) != open
        || FileNameEdit(dialog, spec.FileNameId) != edit || !String.Equals(TextOf(edit), path, StringComparison.Ordinal)) {
      throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_text_mismatch", false);
    }
    if (!PostMessageW(open, BmClick, IntPtr.Zero, IntPtr.Zero)) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_button_mismatch", false);
    Stopwatch closeWatch = Stopwatch.StartNew();
    while (IsWindow(dialog)) {
      // 選檔視窗跳出訊息框（例如找不到檔案）：選檔視窗還開著，代表沒有送出。關閉兩者，回失敗。
      if (OwnedPopups(spec, line, dialog).Count != 0) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_open_failed", true);
      if (closeWatch.ElapsedMilliseconds >= dialogTimeoutMs) throw ClosePopupsAndDialog(spec, line, dialog, "uia_file_dialog_stuck", true);
      Thread.Sleep(pollMs);
    }
    Dictionary<string, object> r = Ok();
    r["version"] = line.Version;
    r["window"] = t.Chat.Window;
    r["beforeCount"] = beforeCount;
    r["beforeLast"] = beforeLast;
    r["beforeTail"] = beforeTail;
    return r;
  }

  // 圖片、檔案的結果檢查比對訊息清單最後幾項（MediaTailSize）。送失敗的檔案項目會固定在清單最後（T6.3 實測），新訊息插在它前面。
  const int MediaTailSize = 8;

  // 訊息清單最後 size 項的 Name（由舊到新；不足 size 項時是全部）。
  static List<string> MessageTail(Profile profile, WindowTree tree, int size) {
    List<Node> lists = tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.MessageList, n); });
    if (lists.Count != 1) throw new UiaFailure("uia_message_list_not_found").With("matched", lists.Count);
    var items = new List<Node>();
    foreach (Node child in lists[0].Children) if (Matches(profile.MessageItem, child)) items.Add(child);
    var tail = new List<string>();
    for (int i = Math.Max(0, items.Count - size); i < items.Count; i++) tail.Add(LiveName(items[i]));
    return tail;
  }

  /// <summary>
  /// 訊息清單是否剛好插入了一項（純函式，圖片、檔案用）：項目數剛好多一項，送出前的最後幾項（beforeTail）在送出後的最後幾項（afterTail，
  /// 要多一項）裡面，去掉某一個位置的一項後完全相同。新項目通常在最後；清單尾端有固定的送失敗項目時，新項目插在它們前面（T6.3 實測）。
  /// 捲動或虛擬化換掉內容時尾端不會吻合，不算插入。插在尾端最前面的位置不算（和載入一則舊訊息相同）；
  /// 尾端有重複的 Name 時，載入舊訊息仍可能剛好吻合，F3 寫明。
  /// </summary>
  internal static bool InsertedOne(int beforeCount, List<string> beforeTail, int afterCount, List<string> afterTail) {
    if (beforeTail == null || afterTail == null || afterCount != beforeCount + 1 || afterTail.Count != beforeTail.Count + 1) return false;
    // 快照要完整：尾端長度必須是 min(項目數, MediaTailSize)（第 2 輪審查 P2）。
    if (beforeTail.Count != Math.Min(beforeCount, MediaTailSize)) return false;
    // 插在最前面（skip = 0）和「往上捲動載入一則舊訊息」無法區分，不算（第 2 輪審查 P1）；清單原本是空的才允許。
    int lowest = beforeTail.Count == 0 ? 0 : 1;
    for (int skip = afterTail.Count - 1; skip >= lowest; skip--) {
      bool same = true;
      for (int i = 0, j = 0; i < afterTail.Count; i++) {
        if (i == skip) continue;
        if (!String.Equals(afterTail[i], beforeTail[j], StringComparison.Ordinal)) { same = false; break; }
        j++;
      }
      if (same) return true;
    }
    return false;
  }

  /// <summary>
  /// 圖片、檔案的結果檢查一輪的判斷（純函式）。draftValue＝圖片草稿（檔案為 null）。afterTail＝送出後最後 MediaTailSize + 1 項。
  /// - failed：出現過 AlertWindow（已關閉）。超過上限時清單會多一個 UIA 和成功相同的失敗項目，所以提示視窗優先（T6.2）。
  /// - sent：輸入框是空的、訊息清單剛好插入一項（InsertedOne），而且已經觀察滿 alertWatchMs（watchDone）沒有提示視窗。
  ///   圖片、檔案的訊息項目 Name 格式沒有實測，不比對內容；同一瞬間對方傳來一則時可能誤判，F3 寫明。
  /// - 時限到了：圖片草稿還在輸入框是 failed（CheckMediaResult 還要清空並觀察），其他是 unknown。
  /// </summary>
  internal static string DecideMediaResult(string value, string draftValue, int beforeCount, List<string> beforeTail, int? afterCount,
      List<string> afterTail, bool alertSeen, bool watchDone, bool timedOut) {
    if (alertSeen) return "failed";
    if (value != null && value.Length == 0 && afterCount.HasValue && InsertedOne(beforeCount, beforeTail, afterCount.Value, afterTail)) {
      return watchDone ? "sent" : null;
    }
    if (!timedOut) return null;
    return draftValue != null && value != null && String.Equals(value, draftValue, StringComparison.Ordinal) ? "failed" : "unknown";
  }

  static bool SameTail(List<string> a, List<string> b) {
    if (a == null || b == null || a.Count != b.Count) return false;
    for (int i = 0; i < a.Count; i++) if (!String.Equals(a[i], b[i], StringComparison.Ordinal)) return false;
    return true;
  }

  static Dictionary<string, object> CheckMediaResult(Profile profile, LineProcess line, string title, string media, int beforeCount, List<string> beforeTail,
      int timeoutMs, int pollMs, int settleMs, int alertWatchMs) {
    string draftValue = media == "image" ? profile.ImageDraftValue : null;
    Stopwatch watch = Stopwatch.StartNew();
    string result = null;
    bool alertSeen = false, alertOpen = false;
    InputTarget last = null;
    while (true) {
      long elapsed = watch.ElapsedMilliseconds;
      string value = null, afterPrev, afterLast;
      int? afterCount = null;
      List<string> afterTail = null;
      last = null;
      try {
        Scene scene = Observe(line, profile);
        List<Node> alerts = Alerts(profile, scene);
        if (alerts.Count > 0) {
          alertSeen = true;
          // 關不掉：提示視窗還開著（可能有「傳送」鈕），結果不明，不再觀察（第 1 輪審查 P2）。
          if (!CloseAlerts(profile, line, alerts)) { alertOpen = true; result = "unknown"; break; }
        }
        InputTarget t = LocateInput(profile, scene, title);
        value = InputValue(t);
        afterCount = MessageSnapshot(profile, t.Chat.Tree, out afterPrev, out afterLast);
        afterTail = MessageTail(profile, t.Chat.Tree, beforeTail.Count + 1);
        last = t;
      } catch (UiaFailure) {
        value = null;
      } catch (ElementNotAvailableException) {
        value = null;
      }
      result = DecideMediaResult(value, draftValue, beforeCount, beforeTail, afterCount, afterTail, alertSeen,
        elapsed >= alertWatchMs, elapsed >= timeoutMs);
      if (result != null) break;
      Thread.Sleep(pollMs);
    }
    bool cleared = false;
    if (result == "failed" && !alertSeen) {
      result = "unknown";
      cleared = last != null && ClearOwnText(last, draftValue);
      if (cleared) {
        Thread.Sleep(settleMs);
        try {
          InputTarget t = LocateInput(profile, Observe(line, profile), title);
          string afterPrev, afterLast;
          int afterCount = MessageSnapshot(profile, t.Chat.Tree, out afterPrev, out afterLast);
          if (InputValue(t).Length == 0 && afterCount == beforeCount && SameTail(MessageTail(profile, t.Chat.Tree, beforeTail.Count), beforeTail)) {
            result = "failed";
          }
        } catch (UiaFailure) {
        } catch (ElementNotAvailableException) {
        }
      }
    }
    if (alertSeen && !alertOpen && last != null && draftValue != null) cleared = ClearOwnText(last, draftValue);
    Dictionary<string, object> r = Ok();
    r["version"] = line.Version;
    r["result"] = result;
    r["cleared"] = cleared;
    r["alert"] = alertSeen;
    r["alertOpen"] = alertOpen;
    return r;
  }
}
