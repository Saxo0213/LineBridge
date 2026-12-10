// F3〈刪除訊息〉：社群訊息從所有成員端刪除（delete_message）；LineUia 的 partial class。LineBridge 新寫。
// 實測依據：docs/reference/uia-group-actions.md §3.1（右鍵選單）、§3.3（刪除流程）、§3.3.1（捲動）。
// 不切前景：右鍵與捲動用 PostMessage，選單、對話框、確認框用 UIA Invoke。訊息 Name 只用來比對，不回傳。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;

internal static partial class LineUia {
  // 白名單 messageDelete：介面固定文字（各語言，符合任一個即可）與視窗 ClassName。
  internal sealed class DeleteSpec {
    public string MenuClass;           // 訊息右鍵選單（頂層）
    public string MenuItemClass;
    public HashSet<string> DeleteName;
    public HashSet<string> UnsendName;
    public HashSet<string> ReportName;
    public string DialogClass;         // 刪除範圍對話框（頂層）
    public string ButtonClass;
    public HashSet<string> AllMembersName;
    public string AlertTextClass;
    public HashSet<string> AlertTextContains;
    public HashSet<string> ConfirmName;
  }

  const int MaxDeleteNames = 4;
  const int DefaultMaxScroll = 60;
  const int WheelDelta = 120;
  const uint WmMouseWheel = 0x020A;
  const int ScrollSettleMs = 150;
  const int VisibleMarginPx = 10;
  // 自己的泡泡右緣離項目右緣約 58 px（開發電腦實測），75 px 落在最短的泡泡內。
  const int OwnClickInsetX = 75, OtherClickInsetX = 110;
  const int DeleteDialogWaitMs = 2000, DeleteResultWaitMs = 3000, DeletePollMs = 50;

  // 純函式：訊息項目 Name 去掉結尾的已讀欄（「, 已讀」「, 已讀 3」）。沒有已讀欄時原樣回傳。
  internal static string StripReadLabel(string name, NameFormat f) {
    int cut = name.LastIndexOf(f.Separator, StringComparison.Ordinal);
    if (cut < 0) return name;
    return f.ReadLabel.IsMatch(name.Substring(cut + f.Separator.Length)) ? name.Substring(0, cut) : name;
  }

  // 純函式：清單項目中（去掉已讀欄後）Name 在 names 裡的項目。回傳符合的 index；沒有回 -1，超過一個回 -2。
  internal static int DecideDeleteMatch(IList<string> itemNames, ICollection<string> names, NameFormat f) {
    int found = -1;
    for (int i = 0; i < itemNames.Count; i++) {
      if (!names.Contains(StripReadLabel(itemNames[i], f))) continue;
      if (found >= 0) return -2;
      found = i;
    }
    return found;
  }

  // 純函式：選單項目 Name → 是否符合自己或別人的訊息，以及「刪除」是否剛好一個。
  internal static bool DecideDeleteMenu(IList<string> items, bool own, DeleteSpec spec) {
    int delete = 0;
    bool unsend = false, report = false;
    foreach (string name in items) {
      if (spec.DeleteName.Contains(name)) delete++;
      if (spec.UnsendName.Contains(name)) unsend = true;
      if (spec.ReportName.Contains(name)) report = true;
    }
    return delete == 1 && (own ? unsend && !report : report && !unsend);
  }

  // 純函式：是不是訊息的右鍵選單（有刪除、收回或檢舉任一項）；聊天室背景選單（全選、背景設定）不是。
  internal static bool IsMessageMenu(IList<string> items, DeleteSpec spec) {
    foreach (string name in items) {
      if (spec.DeleteName.Contains(name) || spec.UnsendName.Contains(name) || spec.ReportName.Contains(name)) return true;
    }
    return false;
  }

  // 右鍵的高度（螢幕座標），依序試：上緣往下 12、30 px（自己的單行泡泡只佔項目最上面約 22 px，開發電腦實測），
  // 再來中線、下緣往上 20 px。超出項目的高度不用。
  static double[] DeleteClickHeights(System.Windows.Rect r) {
    var ys = new List<double>();
    foreach (double y in new double[] { r.Y + 12, r.Y + 30, r.Y + r.Height / 2, r.Bottom - 20 }) {
      if (y > r.Y && y < r.Bottom && !ys.Exists(delegate (double v) { return Math.Abs(v - y) < 6; })) ys.Add(y);
    }
    return ys.ToArray();
  }

  static List<string> RequireDeleteNames(Dictionary<string, object> request) {
    object v;
    object[] items = request.TryGetValue("names", out v) ? v as object[] : null;
    if (items == null || items.Length == 0 || items.Length > MaxDeleteNames) throw new UiaFailure("uia_argument_invalid").With("argument", "names");
    var names = new List<string>();
    foreach (object item in items) {
      string s = item as string;
      if (String.IsNullOrEmpty(s) || s.Length > MaxTextChars + MaxNameChars) throw new UiaFailure("uia_argument_invalid").With("argument", "names");
      names.Add(s);
    }
    return names;
  }

  static List<string> RequireStringList(Dictionary<string, object> request, string key, int maxCount) {
    object v;
    object[] items = request.TryGetValue(key, out v) ? v as object[] : null;
    if (items == null || items.Length > maxCount) throw new UiaFailure("uia_argument_invalid").With("argument", key);
    var list = new List<string>();
    foreach (object item in items) {
      string s = item as string;
      if (s == null || s.Length > MaxRequestChars) throw new UiaFailure("uia_argument_invalid").With("argument", key);
      list.Add(s);
    }
    return list;
  }

  // --pure：decide_delete_match {version, items, names}、decide_delete_menu {version, items, own}。
  static Dictionary<string, object> RunDeletePure(string command, Dictionary<string, object> request, Profile p) {
    Dictionary<string, object> r = Ok();
    if (command == "decide_delete_match") {
      List<string> items = RequireStringList(request, "items", MaxMessageCount);
      var names = new HashSet<string>(RequireDeleteNames(request), StringComparer.Ordinal);
      int chosen = DecideDeleteMatch(items, names, p.Format);
      r["index"] = chosen >= 0 ? (object)chosen : null;
      r["ambiguous"] = chosen == -2;
      return r;
    }
    if (p.MessageDelete == null) throw new UiaFailure("uia_delete_unsupported");
    r["menuOk"] =DecideDeleteMenu(RequireStringList(request, "items", 64), RequireBool(request, "own"), p.MessageDelete);
    return r;
  }

  sealed class DeleteTarget {
    public InputTarget Chat;
    public IntPtr Window;
    public Node List;
    public Node Item;
  }

  // 訊息定位：已開聊天室（T5.3 定位）訊息清單中符合的項目。沒有回 Item = null；超過一個丟 ambiguous。
  static DeleteTarget LocateDeleteTarget(Profile profile, Scene scene, LineProcess line, string title, HashSet<string> names) {
    InputTarget chat = LocateInput(profile, scene, title, true);  // 只刪社群訊息（呼叫者已拒絕其他 chatType）
    List<Node> lists = chat.Chat.Tree.Nodes.FindAll(delegate (Node n) { return Matches(profile.MessageList, n); });
    if (lists.Count != 1) throw new UiaFailure("uia_message_list_not_found").With("matched", lists.Count);
    var items = new List<Node>();
    foreach (Node child in lists[0].Children) if (Matches(profile.MessageItem, child)) items.Add(child);
    var itemNames = new List<string>();
    foreach (Node n in items) itemNames.Add(LiveName(n));
    int chosen = DecideDeleteMatch(itemNames, names, profile.Format);
    if (chosen == -2) throw new UiaFailure("uia_delete_message_ambiguous");
    var t = new DeleteTarget();
    t.Chat = chat;
    t.Window = TopWindowHandle(chat, line);
    t.List = lists[0];
    t.Item = chosen >= 0 ? items[chosen] : null;
    return t;
  }

  static System.Windows.Rect RectOf(Node n) {
    try { return n.Element.Current.BoundingRectangle; } catch (Exception) { return System.Windows.Rect.Empty; }
  }

  static bool UsableRect(System.Windows.Rect r) {
    return !r.IsEmpty && !Double.IsInfinity(r.X) && !Double.IsInfinity(r.Y) && r.Width > 0 && r.Height > 0;
  }

  // 對頂層視窗送一格滾輪（lParam 是螢幕座標）。delta > 0 往上（較舊的訊息）。
  static bool PostWheel(IntPtr window, System.Windows.Rect list, int delta) {
    int x = (int)(list.X + list.Width / 2), y = (int)(list.Y + list.Height / 2);
    IntPtr wParam = (IntPtr)(delta << 16);
    IntPtr lParam = (IntPtr)((y << 16) | (x & 0xFFFF));
    bool ok = PostMessageW(window, WmMouseWheel, wParam, lParam);
    Thread.Sleep(ScrollSettleMs);
    return ok;
  }

  // 捲動 + 訊息定位：目標整則在清單可見範圍內才回傳。找不到時往上捲，最多 maxScroll 格。
  static DeleteTarget ScrollToTarget(Profile profile, LineProcess line, string title, HashSet<string> names, int maxScroll) {
    for (int step = 0; ; step++) {
      DeleteTarget t = LocateDeleteTarget(profile, Observe(line, profile), line, title, names);
      System.Windows.Rect list = RectOf(t.List);
      if (!UsableRect(list)) throw new UiaFailure("uia_delete_not_visible");
      int delta;
      if (t.Item == null) {
        delta = WheelDelta;
      } else {
        System.Windows.Rect r = RectOf(t.Item);
        if (!UsableRect(r)) throw new UiaFailure("uia_delete_not_visible");
        if (r.Top >= list.Top + VisibleMarginPx && r.Bottom <= list.Bottom - VisibleMarginPx) return t;
        // 比清單還高的訊息無法整則顯示。
        if (r.Height > list.Height - 2 * VisibleMarginPx) throw new UiaFailure("uia_delete_not_visible");
        delta = r.Top < list.Top + VisibleMarginPx ? WheelDelta : -WheelDelta;
      }
      if (step >= maxScroll) throw new UiaFailure(t.Item == null ? "uia_delete_message_not_found" : "uia_delete_not_visible");
      if (!PostWheel(t.Window, list, delta)) throw new UiaFailure("uia_delete_click_failed");
    }
  }

  static List<IntPtr> LineTopWindowsOfClass(LineProcess line, string cls) {
    var found = new List<IntPtr>();
    EnumWindows(delegate (IntPtr w, IntPtr param) {
      if (!IsWindowVisible(w)) return true;
      uint pid;
      if (GetWindowThreadProcessId(w, out pid) == 0 || !line.ProcessIds.Contains((int)pid)) return true;
      try {
        if (String.Equals(AutomationElement.FromHandle(w).Current.ClassName, cls, StringComparison.Ordinal)) found.Add(w);
      } catch (Exception) {
        // 視窗剛關掉。
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static IntPtr WaitNewTopWindow(LineProcess line, string cls, HashSet<IntPtr> before, int waitMs) {
    Stopwatch watch = Stopwatch.StartNew();
    while (watch.ElapsedMilliseconds < waitMs) {
      foreach (IntPtr w in LineTopWindowsOfClass(line, cls)) if (!before.Contains(w)) return w;
      Thread.Sleep(DeletePollMs);
    }
    return IntPtr.Zero;
  }

  static List<AutomationElement> NamedDescendants(AutomationElement root, string cls, HashSet<string> names) {
    var found = new List<AutomationElement>();
    try {
      foreach (AutomationElement e in root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, cls))) {
        if (names.Contains(SafeName(e))) found.Add(e);
      }
    } catch (Exception) {
      // 視窗剛關掉。
    }
    return found;
  }

  static bool TryInvoke(AutomationElement e) {
    try {
      object pattern;
      if (!e.Current.IsEnabled || !e.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
      ((InvokePattern)pattern).Invoke();
      return true;
    } catch (Exception) {
      return false;
    }
  }

  static void CloseByPattern(AutomationElement e) {
    try {
      object pattern;
      if (e.TryGetCurrentPattern(WindowPattern.Pattern, out pattern)) ((WindowPattern)pattern).Close();
    } catch (Exception) {
      // 已經關了。
    }
  }

  // 主視窗與個別視窗底下、文字含 AlertTextContains 的確認框。
  static AutomationElement FindDeleteAlert(Profile profile, LineProcess line, DeleteSpec spec) {
    Scene scene = Observe(line, profile);
    foreach (Node alert in Alerts(profile, scene)) {
      try {
        foreach (AutomationElement text in alert.Element.FindAll(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.ClassNameProperty, spec.AlertTextClass))) {
          string name = SafeName(text);
          foreach (string part in spec.AlertTextContains) if (name.Contains(part)) return alert.Element;
        }
      } catch (Exception) {
        // 視窗剛關掉。
      }
    }
    return null;
  }

  static Dictionary<string, object> DeleteMessage(Profile profile, LineProcess line, string title, List<string> nameList, bool own, int maxScroll) {
    DeleteSpec spec = profile.MessageDelete;
    if (spec == null) throw new UiaFailure("uia_delete_unsupported");
    var names = new HashSet<string>(nameList, StringComparer.Ordinal);
    // 1～2 訊息定位與捲動。
    DeleteTarget t = ScrollToTarget(profile, line, title, names, maxScroll);
    // 3 右鍵：點擊前一刻重讀 rect。項目比泡泡高（自己的單行訊息上方有空白），依序試項目內的幾個高度；
    // 點到空白會開出聊天室背景選單（沒有刪除、收回、檢舉），關掉後換下一個高度。點擊都在目標項目的 rect 內。
    System.Windows.Rect r = RectOf(t.Item);
    if (!UsableRect(r)) throw new UiaFailure("uia_delete_not_visible");
    double x = own ? r.Right - OwnClickInsetX : r.Left + OtherClickInsetX;
    double[] ys = DeleteClickHeights(r);
    HashSet<IntPtr> dialogsBefore = new HashSet<IntPtr>(LineTopWindowsOfClass(line, spec.DialogClass));
    IntPtr menu = IntPtr.Zero;
    AutomationElement deleteItem = null;
    var itemNames = new List<string>();
    for (int attempt = 0; attempt < ys.Length; attempt++) {
      POINT p;
      if (!ToClient(t.Window, x, ys[attempt], out p)) throw new UiaFailure("uia_delete_click_failed");
      HashSet<IntPtr> menusBefore = new HashSet<IntPtr>(LineTopWindowsOfClass(line, spec.MenuClass));
      IntPtr lParam = (IntPtr)((p.Y << 16) | (p.X & 0xFFFF));
      PostMessageW(t.Window, WmMouseMove, IntPtr.Zero, lParam);
      if (!PostMessageW(t.Window, WmRButtonDown, (IntPtr)MkRButton, lParam)) throw new UiaFailure("uia_delete_click_failed");
      Thread.Sleep(BackgroundClickMs);
      PostMessageW(t.Window, WmRButtonUp, IntPtr.Zero, lParam);
      menu = WaitNewTopWindow(line, spec.MenuClass, menusBefore, MenuWaitMs);
      if (menu == IntPtr.Zero) throw new UiaFailure("uia_delete_menu_not_shown");
      // 4 選單判斷 → Invoke「刪除」。
      deleteItem = null;
      itemNames = new List<string>();
      try {
        AutomationElement root = AutomationElement.FromHandle(menu);
        foreach (AutomationElement item in root.FindAll(TreeScope.Descendants,
            new PropertyCondition(AutomationElement.ClassNameProperty, spec.MenuItemClass))) {
          string name = SafeName(item);
          itemNames.Add(name);
          if (spec.DeleteName.Contains(name)) deleteItem = item;
        }
      } catch (Exception) {
        deleteItem = null;
      }
      if (IsMessageMenu(itemNames, spec) || attempt == ys.Length - 1) break;
      CloseMenu(menu);
      Thread.Sleep(BackgroundClickMs);
    }
    if (!DecideDeleteMenu(itemNames, own, spec)) deleteItem = null;
    if (deleteItem == null || !TryInvoke(deleteItem)) {
      CloseMenu(menu);
      // 選單項目是 LINE 介面固定文字（不含訊息內容），回給呼叫者方便對照白名單。
      throw new UiaFailure("uia_delete_menu_mismatch").With("menuItems", itemNames.ToArray());
    }
    // 5 刪除範圍對話框 → Invoke「全員的訊息記錄」。
    IntPtr dialog = WaitNewTopWindow(line, spec.DialogClass, dialogsBefore, DeleteDialogWaitMs);
    if (dialog == IntPtr.Zero) {
      CloseMenu(menu);
      throw new UiaFailure("uia_delete_dialog_mismatch");
    }
    AutomationElement dialogRoot = AutomationElement.FromHandle(dialog);
    List<AutomationElement> all = NamedDescendants(dialogRoot, spec.ButtonClass, spec.AllMembersName);
    if (all.Count != 1 || !TryInvoke(all[0])) {
      CloseByPattern(dialogRoot);
      throw new UiaFailure("uia_delete_dialog_mismatch");
    }
    // 6 確認框（主視窗的 owned AlertWindow）→ Invoke「確定」。之後的失敗結果不明。
    AutomationElement alertRoot = null;
    Stopwatch watch = Stopwatch.StartNew();
    while (alertRoot == null && watch.ElapsedMilliseconds < DeleteDialogWaitMs) {
      alertRoot = FindDeleteAlert(profile, line, spec);
      if (alertRoot == null) Thread.Sleep(DeletePollMs);
    }
    if (alertRoot == null) throw new UiaFailure("uia_delete_confirm_mismatch");
    List<AutomationElement> confirm = NamedDescendants(alertRoot, spec.ButtonClass, spec.ConfirmName);
    if (confirm.Count != 1) {
      CloseByPattern(alertRoot);
      throw new UiaFailure("uia_delete_confirm_mismatch");
    }
    if (!TryInvoke(confirm[0])) throw new UiaFailure("uia_delete_result_unknown");
    // 7 結果檢查：目標項目從清單消失。
    watch = Stopwatch.StartNew();
    while (watch.ElapsedMilliseconds < DeleteResultWaitMs) {
      Thread.Sleep(DeletePollMs * 4);
      DeleteTarget now;
      try { now = LocateDeleteTarget(profile, Observe(line, profile), line, title, names); }
      catch (UiaFailure) { continue; }
      catch (ElementNotAvailableException) { continue; }
      if (now.Item == null) {
        Dictionary<string, object> ok = Ok();
        ok["version"] = line.Version;
        ok["window"] = t.Chat.Chat.Window;
        ok["result"] = "deleted";
        return ok;
      }
    }
    throw new UiaFailure("uia_delete_result_unknown");
  }
}
