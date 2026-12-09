// F9 通話的對外介面（M11，ARCHITECTURE〈模組化介面〉）。
import type { ChatType } from '../../shared/contracts/account.js';

export type CallPhase = 'none' | 'ringing' | 'active';

/** get_call_state 的結果。phase 是 none 時其他欄位都是 null。 */
export interface CallState {
  phase: CallPhase;
  callId: string | null;
  chatId: string | null;
  title: string | null;
  chatType: ChatType | null;
  media: 'voice' | 'video' | null;
  camera: boolean | null;
}

export const NO_CALL: CallState = { phase: 'none', callId: null, chatId: null, title: null, chatType: null, media: null, camera: null };

/** 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）。 */
export const CALL_ERROR_CODES = [
  'call_not_found', 'call_not_ringing', 'call_not_active', 'call_action_failed', 'call_watch_unavailable',
  'stream_hello_invalid', 'stream_hello_timeout', 'stream_token_invalid', 'stream_unavailable',
] as const;
export type CallErrorCode = (typeof CALL_ERROR_CODES)[number];

export { resamplePcm16, splitFrames } from './audio-resample.js';
export {
  AUDIO_SAMPLE_RATES, audioFrameBytes, DEFAULT_SAMPLE_RATE, DEFAULT_VIDEO_FPS, encodeAudioFrame, encodeControl, encodeVideoFrame, FRAME_KIND,
  MAX_JPEG_BYTES, parseHello, type AudioSampleRate, type StreamControl, type StreamHello,
} from './stream-frame.js';
export { StreamTokens } from './stream-token.js';
export { acceptUpgrade, CALL_STREAM_HOST, CALL_STREAM_PATH, CallStreamServer, type CallStreamLog, type CallStreamServerOptions } from './stream-server.js';
