// F9〈媒體裝置〉〈通話串流接口〉：LineMedia.exe（LineBridge 新寫）。
// 指令：
//   devices                         → stdout 一行 JSON：播放裝置清單（id、name、isDefault）
//   level <deviceId|default> <ms>   → stdout 一行 JSON：從裝置 loopback 錄 ms 毫秒的峰值（0～1）
//   stream <deviceId|default|-> <fps> <process> <class,class,…>
//                                   → stdout 連續送 frame，stdin 關閉時結束
// stream 的 frame：種類 1 byte＋長度 4 byte（LE）＋資料。
//   0x01 聲音：取樣率 4 byte（LE）＋PCM16LE 單聲道（裝置混音的原始取樣率，轉換由 LineBridge 做）
//   0x02 影像：一張 JPEG（PrintWindow 擷取通話視窗；視窗最小化或找不到時不送）
//   0x7F 錯誤：UTF-8 錯誤代碼（例如 media_device_unavailable）
// 聲音、影像只經過記憶體，不存檔、不寫 log。沒有聲音時補靜音，讓接收端連續收到 20 ms frame。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class LineMedia {
  const byte KindAudio = 0x01;
  const byte KindVideo = 0x02;
  const byte KindError = 0x7F;
  const int MaxJpegBytes = 1024 * 1024;

  static readonly object StdoutLock = new object();
  static Stream stdout;
  static volatile bool stopping;

  static int Main(string[] args) {
    SetProcessDPIAware();
    stdout = Console.OpenStandardOutput();
    try {
      if (args.Length == 1 && args[0] == "devices") return WriteJson(ListDevices());
      if (args.Length == 3 && args[0] == "level") return WriteJson(Level(args[1], ParseInt(args[2], 100, 10000)));
      if (args.Length == 5 && args[0] == "stream") return Stream(args[1], ParseInt(args[2], 0, 15), args[3], args[4].Split(','));
      return WriteJson(Fail("media_invalid_command"));
    } catch (Exception) {
      return WriteJson(Fail("media_failed"));
    }
  }

  static int ParseInt(string text, int min, int max) {
    int value;
    if (!int.TryParse(text, out value) || value < min || value > max) throw new ArgumentException("range");
    return value;
  }

  static Dictionary<string, object> Fail(string code) {
    return new Dictionary<string, object> { { "ok", false }, { "code", code } };
  }

  static int WriteJson(Dictionary<string, object> value) {
    byte[] bytes = new UTF8Encoding(false).GetBytes(new JavaScriptSerializer().Serialize(value) + "\n");
    stdout.Write(bytes, 0, bytes.Length);
    stdout.Flush();
    return value.ContainsKey("ok") && (bool)value["ok"] ? 0 : 1;
  }

  // ---- 裝置 ----

  static Dictionary<string, object> ListDevices() {
    IMMDeviceEnumerator enumerator = NewEnumerator();
    string defaultId = null;
    try {
      IMMDevice def;
      enumerator.GetDefaultAudioEndpoint(0, 0, out def);
      def.GetId(out defaultId);
    } catch (COMException) { }
    IMMDeviceCollection collection;
    enumerator.EnumAudioEndpoints(0, 1, out collection);
    uint count;
    collection.GetCount(out count);
    var devices = new List<object>();
    for (uint i = 0; i < count; i++) {
      IMMDevice device;
      collection.Item(i, out device);
      string id;
      device.GetId(out id);
      devices.Add(new Dictionary<string, object> { { "id", id }, { "name", FriendlyName(device) }, { "isDefault", id == defaultId } });
    }
    return new Dictionary<string, object> { { "ok", true }, { "devices", devices } };
  }

  static string FriendlyName(IMMDevice device) {
    IPropertyStore store;
    device.OpenPropertyStore(0, out store);
    PropertyKey key = new PropertyKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    PropVariant value;
    store.GetValue(ref key, out value);
    try {
      return value.vt == 31 && value.p != IntPtr.Zero ? Marshal.PtrToStringUni(value.p) : "";
    } finally {
      PropVariantClear(ref value);
    }
  }

  static IMMDeviceEnumerator NewEnumerator() {
    return (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
  }

  // ---- 錄音（WASAPI loopback）----

  sealed class Loopback {
    public IAudioClient Client;
    public IAudioCaptureClient Capture;
    public int Rate;
    public int Channels;
    public int BlockAlign;
    public bool IsFloat;
    public int Bits;
  }

  static Loopback OpenLoopback(string deviceId) {
    IMMDeviceEnumerator enumerator = NewEnumerator();
    IMMDevice device;
    // "default"：系統預設播放裝置（開始錄音時的那一個）。
    if (deviceId == "default") enumerator.GetDefaultAudioEndpoint(0, 0, out device);
    else enumerator.GetDevice(deviceId, out device);
    Guid iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    object clientObject;
    device.Activate(ref iidClient, 1 /* CLSCTX_INPROC_SERVER */, IntPtr.Zero, out clientObject);
    IAudioClient client = (IAudioClient)clientObject;
    IntPtr format;
    client.GetMixFormat(out format);
    var loop = new Loopback { Client = client };
    try {
      ushort tag = (ushort)Marshal.ReadInt16(format, 0);
      loop.Channels = Marshal.ReadInt16(format, 2);
      loop.Rate = Marshal.ReadInt32(format, 4);
      loop.BlockAlign = Marshal.ReadInt16(format, 12);
      loop.Bits = Marshal.ReadInt16(format, 14);
      if (tag == 0xFFFE) {
        byte[] sub = new byte[16];
        Marshal.Copy(IntPtr.Add(format, 24), sub, 0, 16);
        loop.IsFloat = new Guid(sub) == new Guid("00000003-0000-0010-8000-00aa00389b71");
      } else {
        loop.IsFloat = tag == 3;
      }
      // 共享模式、loopback、100 ms 緩衝。
      client.Initialize(0, 0x00020000, 1000000, 0, format, IntPtr.Zero);
    } finally {
      Marshal.FreeCoTaskMem(format);
    }
    if (!(loop.IsFloat && loop.Bits == 32) && !(!loop.IsFloat && loop.Bits == 16)) throw new NotSupportedException("format");
    Guid iidCapture = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    object captureObject;
    client.GetService(ref iidCapture, out captureObject);
    loop.Capture = (IAudioCaptureClient)captureObject;
    return loop;
  }

  /** 讀出目前所有的封包，轉成單聲道 float 交給 sink。回傳讀到的取樣數。 */
  static int Drain(Loopback loop, Action<float[], int> sink) {
    int total = 0;
    uint packet;
    loop.Capture.GetNextPacketSize(out packet);
    while (packet > 0) {
      IntPtr data;
      uint frames, flags;
      ulong devicePosition, qpcPosition;
      loop.Capture.GetBuffer(out data, out frames, out flags, out devicePosition, out qpcPosition);
      float[] mono = new float[frames];
      if ((flags & 0x2 /* AUDCLNT_BUFFERFLAGS_SILENT */) == 0 && frames > 0) {
        byte[] raw = new byte[frames * loop.BlockAlign];
        Marshal.Copy(data, raw, 0, raw.Length);
        for (int f = 0; f < frames; f++) {
          float sum = 0;
          for (int c = 0; c < loop.Channels; c++) {
            int offset = f * loop.BlockAlign + c * (loop.Bits / 8);
            sum += loop.IsFloat ? BitConverter.ToSingle(raw, offset) : BitConverter.ToInt16(raw, offset) / 32768f;
          }
          mono[f] = sum / loop.Channels;
        }
      }
      loop.Capture.ReleaseBuffer(frames);
      sink(mono, (int)frames);
      total += (int)frames;
      loop.Capture.GetNextPacketSize(out packet);
    }
    return total;
  }

  static Dictionary<string, object> Level(string deviceId, int ms) {
    Loopback loop;
    try { loop = OpenLoopback(deviceId); } catch (Exception) { return Fail("media_device_unavailable"); }
    float peak = 0;
    loop.Client.Start();
    var watch = Stopwatch.StartNew();
    while (watch.ElapsedMilliseconds < ms) {
      Thread.Sleep(10);
      Drain(loop, (mono, count) => { for (int i = 0; i < count; i++) peak = Math.Max(peak, Math.Abs(mono[i])); });
    }
    loop.Client.Stop();
    return new Dictionary<string, object> { { "ok", true }, { "peak", Math.Round(Math.Min(1.0, peak), 3) }, { "sampleRate", loop.Rate } };
  }

  // ---- 串流 ----

  static int Stream(string deviceId, int fps, string processName, string[] classes) {
    var stdinWatcher = new Thread(() => {
      try { Console.OpenStandardInput().CopyTo(System.IO.Stream.Null); } catch (Exception) { }
      stopping = true;
    }) { IsBackground = true };
    stdinWatcher.Start();
    Thread video = null;
    if (fps > 0) {
      video = new Thread(() => VideoLoop(fps, processName, new HashSet<string>(classes))) { IsBackground = true };
      video.Start();
    }
    if (deviceId != "-") AudioLoop(deviceId);
    while (!stopping) Thread.Sleep(100);
    return 0;
  }

  static void AudioLoop(string deviceId) {
    Loopback loop;
    try { loop = OpenLoopback(deviceId); } catch (Exception) { WriteFrame(KindError, Encoding.UTF8.GetBytes("media_device_unavailable")); return; }
    loop.Client.Start();
    var watch = Stopwatch.StartNew();
    long produced = 0;
    int lag = loop.Rate * 60 / 1000;
    try {
      while (!stopping) {
        Thread.Sleep(10);
        produced += Drain(loop, (mono, count) => WriteAudio(loop.Rate, mono, count));
        // loopback 在沒有播放時不給資料：落後超過 60 ms 就補靜音。
        long expected = watch.ElapsedMilliseconds * loop.Rate / 1000;
        if (produced < expected - lag) {
          int missing = (int)(expected - produced);
          WriteAudio(loop.Rate, new float[missing], missing);
          produced += missing;
        }
      }
    } catch (Exception) {
      WriteFrame(KindError, Encoding.UTF8.GetBytes("media_device_unavailable"));
    } finally {
      try { loop.Client.Stop(); } catch (Exception) { }
    }
  }

  static void WriteAudio(int rate, float[] mono, int count) {
    if (count <= 0) return;
    byte[] payload = new byte[4 + count * 2];
    BitConverter.GetBytes(rate).CopyTo(payload, 0);
    for (int i = 0; i < count; i++) {
      float s = Math.Max(-1f, Math.Min(1f, mono[i]));
      short v = (short)Math.Round(s * 32767f);
      payload[4 + i * 2] = (byte)(v & 0xFF);
      payload[5 + i * 2] = (byte)((v >> 8) & 0xFF);
    }
    WriteFrame(KindAudio, payload);
  }

  static void VideoLoop(int fps, string processName, HashSet<string> classes) {
    int interval = 1000 / fps;
    while (!stopping) {
      var watch = Stopwatch.StartNew();
      try {
        IntPtr window = FindCallWindow(processName, classes);
        if (window != IntPtr.Zero && !IsIconic(window)) {
          byte[] jpeg = Capture(window);
          if (jpeg != null) WriteFrame(KindVideo, jpeg);
        }
      } catch (Exception) { }
      int rest = interval - (int)watch.ElapsedMilliseconds;
      if (rest > 0) Thread.Sleep(rest);
    }
  }

  static IntPtr FindCallWindow(string processName, HashSet<string> classes) {
    var pids = new HashSet<uint>();
    foreach (Process p in Process.GetProcessesByName(processName)) using (p) pids.Add((uint)p.Id);
    if (pids.Count == 0) return IntPtr.Zero;
    IntPtr found = IntPtr.Zero;
    var name = new StringBuilder(256);
    EnumWindows((hwnd, _) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (!pids.Contains(pid) || !IsWindowVisible(hwnd)) return true;
      name.Length = 0;
      GetClassName(hwnd, name, name.Capacity);
      if (!classes.Contains(name.ToString())) return true;
      found = hwnd;
      return false;
    }, IntPtr.Zero);
    return found;
  }

  static byte[] Capture(IntPtr window) {
    Rect rect;
    if (!GetWindowRect(window, out rect)) return null;
    int width = rect.Right - rect.Left, height = rect.Bottom - rect.Top;
    if (width <= 0 || height <= 0 || width > 8192 || height > 8192) return null;
    using (var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(bitmap)) {
        IntPtr hdc = g.GetHdc();
        bool ok;
        try { ok = PrintWindow(window, hdc, 2 /* PW_RENDERFULLCONTENT */); } finally { g.ReleaseHdc(hdc); }
        if (!ok) return null;
      }
      byte[] jpeg = Jpeg(bitmap, 70);
      if (jpeg.Length <= MaxJpegBytes) return jpeg;
      using (var half = new Bitmap(bitmap, Math.Max(1, width / 2), Math.Max(1, height / 2))) {
        jpeg = Jpeg(half, 60);
        return jpeg.Length <= MaxJpegBytes ? jpeg : null;
      }
    }
  }

  static byte[] Jpeg(Bitmap bitmap, long quality) {
    ImageCodecInfo codec = null;
    foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) if (c.FormatID == ImageFormat.Jpeg.Guid) codec = c;
    using (var parameters = new EncoderParameters(1))
    using (var memory = new MemoryStream()) {
      parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
      bitmap.Save(memory, codec, parameters);
      return memory.ToArray();
    }
  }

  static void WriteFrame(byte kind, byte[] payload) {
    byte[] header = new byte[5];
    header[0] = kind;
    BitConverter.GetBytes(payload.Length).CopyTo(header, 1);
    lock (StdoutLock) {
      try {
        stdout.Write(header, 0, 5);
        stdout.Write(payload, 0, payload.Length);
        stdout.Flush();
      } catch (IOException) {
        stopping = true;
      }
    }
  }

  // ---- Win32 ----

  delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc proc, IntPtr lParam);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant value);

  // ---- Core Audio COM ----

  [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Sequential)] struct PropVariant { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    void EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    void GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
  }

  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    void GetCount(out uint count);
    void Item(uint index, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    void OpenPropertyStore(int access, out IPropertyStore store);
    void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }

  [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
  }

  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    void Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint padding);
    void IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    void GetMixFormat(out IntPtr format);
    void GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
    void Start();
    void Stop();
    void Reset();
    void SetEventHandle(IntPtr handle);
    void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }

  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient {
    void GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
    void ReleaseBuffer(uint frames);
    void GetNextPacketSize(out uint frames);
  }
}
