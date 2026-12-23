// F9 通話的對外介面（M11，ARCHITECTURE〈模組化介面〉）。
export { NO_CALL, type CallPhase, type CallState } from './call-types.js';

/** 錯誤代碼清單（ARCHITECTURE〈錯誤代碼〉）。 */
export const CALL_ERROR_CODES = [
  'call_not_found', 'call_not_ringing', 'call_not_active', 'call_action_failed', 'call_action_unavailable', 'call_watch_unavailable', 'call_language_unsupported',
  'stream_hello_invalid', 'stream_hello_timeout', 'stream_token_invalid', 'stream_unavailable',
  'media_device_unavailable', 'media_unavailable', 'media_frame_invalid', 'media_failed', 'media_device_not_set',
] as const;
export type CallErrorCode = (typeof CALL_ERROR_CODES)[number];

export { resamplePcm16, splitFrames } from './audio-resample.js';
export { CallWatcher, nextCallState, pickCallChat, suppressLeftCall, type CallStatePort, type CallWatcherDeps, type ObservedCall, type ResolvedChat } from './call-watcher.js';
export {
  AUDIO_SAMPLE_RATES, audioFrameBytes, DEFAULT_SAMPLE_RATE, DEFAULT_VIDEO_FPS, encodeAudioFrame, encodeControl, encodeVideoFrame, FRAME_KIND,
  MAX_JPEG_BYTES, parseHello, type AudioSampleRate, type StreamControl, type StreamHello,
} from './stream-frame.js';
export { StreamTokens } from './stream-token.js';
export {
  createMediaClient, MAX_MEDIA_FRAME_BYTES, parseDeviceList, parseLevel, parseMediaFrames, type AudioDevice, type MediaClient, type MediaFrame,
  type MediaStream, type MediaStreamOptions,
} from './media-client.js';
export { acceptUpgrade, CALL_STREAM_HOST, CALL_STREAM_PATH, CallStreamServer, type CallStreamLog, type CallStreamServerOptions } from './stream-server.js';
