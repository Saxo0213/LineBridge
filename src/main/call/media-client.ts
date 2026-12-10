// F9〈媒體裝置〉：和 LineMedia.exe 之間收聲音與影像（LineBridge 新寫）。
// - devices／level：一次性指令，stdout 一行 JSON。
// - stream：常駐子程序，stdout 是「種類 1 byte＋長度 4 byte LE＋資料」的 frame；關閉 stdin 結束。
// 聲音、影像只經過記憶體，不存檔、不寫 log。子程序不經 shell 啟動。
import { spawn } from 'node:child_process';

export interface AudioDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

export type MediaFrame =
  | { kind: 'audio'; sampleRate: number; pcm: Buffer }
  | { kind: 'video'; jpeg: Buffer }
  | { kind: 'error'; code: string };

const KIND_AUDIO = 0x01;
const KIND_VIDEO = 0x02;
const KIND_ERROR = 0x7f;
const HEADER_BYTES = 5;
/** 一個 frame 的上限（192 kHz 單聲道的一個封包、1 MB JPEG 都遠低於此）。超過就當成資料損壞。 */
export const MAX_MEDIA_FRAME_BYTES = 4 * 1024 * 1024;
const ERROR_CODE = /^[a-z0-9_]{1,64}$/;

/** 純函式：從累積的 stdout 切出完整的 frame；剩下不完整的部分留到下次。資料損壞時 invalid 為 true。 */
export function parseMediaFrames(buffer: Buffer): { frames: MediaFrame[]; rest: Buffer; invalid: boolean } {
  const frames: MediaFrame[] = [];
  let offset = 0;
  while (buffer.length - offset >= HEADER_BYTES) {
    const kind = buffer[offset];
    const length = buffer.readUInt32LE(offset + 1);
    if (length > MAX_MEDIA_FRAME_BYTES) return { frames, rest: Buffer.alloc(0), invalid: true };
    if (buffer.length - offset - HEADER_BYTES < length) break;
    const payload = buffer.subarray(offset + HEADER_BYTES, offset + HEADER_BYTES + length);
    offset += HEADER_BYTES + length;
    if (kind === KIND_AUDIO) {
      if (length < 4 || (length - 4) % 2 !== 0) return { frames, rest: Buffer.alloc(0), invalid: true };
      frames.push({ kind: 'audio', sampleRate: payload.readUInt32LE(0), pcm: Buffer.from(payload.subarray(4)) });
    } else if (kind === KIND_VIDEO) {
      frames.push({ kind: 'video', jpeg: Buffer.from(payload) });
    } else if (kind === KIND_ERROR) {
      const code = payload.toString('utf8');
      frames.push({ kind: 'error', code: ERROR_CODE.test(code) ? code : 'media_failed' });
    } else {
      return { frames, rest: Buffer.alloc(0), invalid: true };
    }
  }
  return { frames, rest: Buffer.from(buffer.subarray(offset)), invalid: false };
}

/** 純函式：devices 指令的輸出 → 裝置清單；格式不對回 null。 */
export function parseDeviceList(text: string): AudioDevice[] | null {
  const body = parseLine(text);
  if (!body || body.ok !== true || !Array.isArray(body.devices)) return null;
  const devices: AudioDevice[] = [];
  for (const item of body.devices as unknown[]) {
    if (!item || typeof item !== 'object') return null;
    const { id, name, isDefault } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || typeof name !== 'string' || typeof isDefault !== 'boolean') return null;
    devices.push({ id, name, isDefault });
  }
  return devices;
}

/** 純函式：level 指令的輸出 → 峰值（0～1）或錯誤代碼。 */
export function parseLevel(text: string): { ok: true; peak: number } | { ok: false; code: string } {
  const body = parseLine(text);
  if (!body) return { ok: false, code: 'media_failed' };
  if (body.ok === true && typeof body.peak === 'number' && body.peak >= 0 && body.peak <= 1) return { ok: true, peak: body.peak };
  return { ok: false, code: typeof body.code === 'string' && ERROR_CODE.test(body.code) ? body.code : 'media_failed' };
}

function parseLine(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text.trim());
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export interface MediaStreamOptions {
  /** 裝置 A 的 id；null 不錄音。 */
  deviceId: string | null;
  /** 影像張數／秒；0 不擷取影像。 */
  fps: number;
  processName: string;
  windowClasses: readonly string[];
  onFrame(frame: MediaFrame): void;
}

export interface MediaStream {
  stop(): void;
}

export interface MediaClient {
  listDevices(): Promise<AudioDevice[] | null>;
  level(deviceId: string, ms: number): Promise<{ ok: true; peak: number } | { ok: false; code: string }>;
  startStream(options: MediaStreamOptions): MediaStream;
}

const ONE_SHOT_TIMEOUT_MS = 15_000;

export function createMediaClient(exePath: string): MediaClient {
  const runOnce = (args: string[]): Promise<string> => new Promise((resolve) => {
    const child = spawn(exePath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => child.kill(), ONE_SHOT_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { if (out.length < 1024 * 1024) out += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', () => { clearTimeout(timer); resolve(out); });
  });
  return {
    listDevices: async () => parseDeviceList(await runOnce(['devices'])),
    level: async (deviceId, ms) => parseLevel(await runOnce(['level', deviceId, String(ms)])),
    startStream: (options) => {
      const child = spawn(exePath, ['stream', options.deviceId ?? '-', String(options.fps), options.processName, options.windowClasses.join(',')],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      let pending: Buffer = Buffer.alloc(0);
      let stopped = false;
      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        child.stdin.end();
        setTimeout(() => { if (child.exitCode === null) child.kill(); }, 2_000).unref();
      };
      child.stdin.on('error', () => undefined);
      child.on('error', () => { if (!stopped) options.onFrame({ kind: 'error', code: 'media_unavailable' }); stopped = true; });
      child.stdout.on('data', (chunk: Buffer) => {
        if (stopped) return;
        const parsed = parseMediaFrames(pending.length === 0 ? chunk : Buffer.concat([pending, chunk]));
        pending = parsed.rest;
        for (const frame of parsed.frames) options.onFrame(frame);
        if (parsed.invalid) { options.onFrame({ kind: 'error', code: 'media_frame_invalid' }); stop(); }
      });
      return { stop };
    },
  };
}
