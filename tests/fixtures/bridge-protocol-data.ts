// bridge-protocol 測試的假資料：假的 protocol frame、切片位置、假的長度標頭與預期的錯誤代碼。不含任何真實使用者資料。

export const FRAME_TOO_LARGE = 'frame_too_large';
export const READER_FRAME_QUEUE_FULL = 'reader_frame_queue_full';
export const READER_TRAILING_FRAME = 'reader_trailing_frame';
export const READER_TRAILING_BYTES = 'reader_trailing_bytes';

/** FrameStream 測試用的 encode 上限與等待時間（ms）。 */
export const FAKE_STREAM_ENCODE_LIMIT = 4096;
export const FAKE_STREAM_WAIT_MS = 1_000;

/** hello frame 與它被切成三段的位置。 */
export const FAKE_HELLO_FRAME = { version: 1, requestId: 'a'.repeat(32), sequence: 1, type: 'hello', bridgeVersion: '1.0.0' };
export const FAKE_HELLO_SPLITS = [2, 7] as const;
export const FAKE_HELLO_ENVELOPE_OPTIONS = { requestId: FAKE_HELLO_FRAME.requestId, expectedSequence: 1, allowedKeys: ['bridgeVersion'] };
export const FAKE_HELLO_WITH_EXTRA = { ...FAKE_HELLO_FRAME, unexpected: true };
/** 前兩段還不構成完整 frame：decoder 回空清單。 */
export const EXPECTED_NO_FRAMES: readonly unknown[] = [];

/** 長度前綴：4 bytes big-endian，從第 0 byte 開始。 */
export const FRAME_LENGTH_OFFSET = 0;
export const FRAME_HEADER_BYTES = 4;
/** sequence 案例：除了 envelope 欄位，不允許其他欄位。 */
export const FAKE_NO_ALLOWED_KEYS: string[] = [];

/** 含中文的 frame（UTF-8 編碼）。 */
export const FAKE_UTF8_FRAME = { version: 1, requestId: 'a'.repeat(32), sequence: 1, type: 'hello', text: '測試' };

/** body 超過 control 上限的 init frame。 */
export const fakeOversizedInitFrame = (controlBytes: number) =>
  ({ version: 1, requestId: 'a'.repeat(32), sequence: 1, type: 'init', body: 'x'.repeat(controlBytes) });

/** 只有 4-byte big-endian 長度標頭、宣告的長度比上限多 1 byte（沒有 body）。 */
export const fakeOverLimitHeader = (limitBytes: number): Buffer => {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(limitBytes + 1);
  return header;
};

/** 超過 1 MiB 的初次匯入 page。 */
export const FAKE_LARGE_IMPORT_PAGE = { version: 1, requestId: 'f'.repeat(32), sequence: 1, type: 'page', body: 'x'.repeat(1200 * 1024) };

/** sequence 驗證：[frame, 預期 sequence, 是否通過]。 */
export const FAKE_SEQUENCE_REQUEST_ID = 'a'.repeat(32);
export const FAKE_SEQUENCE_FRAME = { version: 1, requestId: FAKE_SEQUENCE_REQUEST_ID, sequence: 3, type: 'inventory' };
export const FAKE_SEQUENCE_CASES: readonly (readonly [Record<string, unknown>, number, boolean])[] = [
  [FAKE_SEQUENCE_FRAME, 3, true],
  [FAKE_SEQUENCE_FRAME, 2, false],
  [FAKE_SEQUENCE_FRAME, 4, false],
  [{ ...FAKE_SEQUENCE_FRAME, requestId: 'b'.repeat(32) }, 3, false],
  [{ ...FAKE_SEQUENCE_FRAME, sequence: 0 }, 0, false],
];

/** 先排隊的兩個 frame，再來一個超過上限的長度標頭。 */
export const FAKE_QUEUED_FIRST = { version: 1, requestId: 'a'.repeat(32), sequence: 1, type: 'hello' };
export const FAKE_QUEUED_SECOND = { ...FAKE_QUEUED_FIRST, sequence: 2, type: 'inventory' };
export const FAKE_OVERSIZED_HEADER_BYTES = [0, 0, 32, 1];

/** 超過 control frame 佇列上限的突發 frame。 */
export const FAKE_BURST_FRAMES = Array.from({ length: 4 }, (_, index) =>
  ({ version: 1, requestId: 'b'.repeat(32), sequence: index + 1, type: 'hello' }));

/** 三個 frame 的 inventory 回應與它的佇列上限倍數、分段大小。 */
export const FAKE_INVENTORY_RESPONSE = [
  { version: 1, requestId: 'e'.repeat(32), sequence: 1, type: 'inventory' },
  { version: 1, requestId: 'e'.repeat(32), sequence: 2, type: 'result' },
  { version: 1, requestId: 'e'.repeat(32), sequence: 3, type: 'closed' },
];
export const FAKE_INVENTORY_QUEUE_FRAMES = 3;
export const FAKE_FRAGMENT_BYTES = 3;
export const COALESCED_MODE = 'coalesced';
export const FRAGMENTED_MODE = 'fragmented';
export const FAKE_INVENTORY_MODES = [COALESCED_MODE, FRAGMENTED_MODE] as const;

/** closed 之後還有 frame。 */
export const FAKE_CLOSED_WITH_TRAILING = [
  { version: 1, requestId: 'c'.repeat(32), sequence: 1, type: 'closed', sourceAccessed: false },
  { version: 1, requestId: 'c'.repeat(32), sequence: 2, type: 'inventory' },
] as const;

/** closed 之後只有不完整的位元組。 */
export const FAKE_CLOSED_FRAME = { version: 1, requestId: 'd'.repeat(32), sequence: 1, type: 'closed', sourceAccessed: false };
export const FAKE_TRAILING_PARTIAL_BYTES = [0, 0];
/** validateFrameEnvelope：完整的 hello 通過；多了協定外欄位的不通過。 */
export const EXPECTED_HELLO_ENVELOPE_VALID = true;
export const EXPECTED_EXTRA_ENVELOPE_VALID = false;
