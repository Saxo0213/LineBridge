// 來源：D:\LINEJS\apps\desktop\src\main\services\js-external-reader\protocol.test.ts（照搬；新增：encode 端超過上限、sequence 不連續的 envelope 驗證；刪除：delayed 計時案例、取消等待案例，依 ASTRA_REVIEW §2.5 只留資料輸入輸出測試）
// 假資料移到 tests/fixtures/bridge-protocol-data.ts。
import { Buffer } from 'node:buffer';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { FRAME_LIMITS, encodeFrame, FrameDecoder, validateFrameEnvelope } from '../../src/main/bridge/protocol.ts';
import { FrameStream } from '../../src/main/bridge/controller.ts';
import {
  FAKE_BURST_FRAMES, FAKE_CLOSED_FRAME, FAKE_CLOSED_WITH_TRAILING, FAKE_FRAGMENT_BYTES, FAKE_HELLO_ENVELOPE_OPTIONS, FAKE_HELLO_FRAME,
  FAKE_HELLO_SPLITS, FAKE_HELLO_WITH_EXTRA, FAKE_INVENTORY_MODES, FAKE_INVENTORY_QUEUE_FRAMES, FAKE_INVENTORY_RESPONSE,
  FAKE_LARGE_IMPORT_PAGE, FAKE_OVERSIZED_HEADER_BYTES, FAKE_QUEUED_FIRST, FAKE_QUEUED_SECOND, FAKE_SEQUENCE_CASES, FAKE_SEQUENCE_REQUEST_ID,
  FAKE_STREAM_ENCODE_LIMIT, FAKE_STREAM_WAIT_MS, FAKE_TRAILING_PARTIAL_BYTES, FAKE_UTF8_FRAME, FRAME_TOO_LARGE, READER_FRAME_QUEUE_FULL,
  READER_TRAILING_BYTES, READER_TRAILING_FRAME, fakeOverLimitHeader, fakeOversizedInitFrame, COALESCED_MODE, EXPECTED_NO_FRAMES,
  FAKE_NO_ALLOWED_KEYS, FRAGMENTED_MODE, FRAME_HEADER_BYTES, FRAME_LENGTH_OFFSET, EXPECTED_EXTRA_ENVELOPE_VALID,
  EXPECTED_HELLO_ENVELOPE_VALID,
} from '../fixtures/bridge-protocol-data.ts';

const deadline = () => Date.now() + FAKE_STREAM_WAIT_MS;

describe('JS external reader private protocol', () => {
  it('decodes fragmented length-prefixed frames without accepting protocol extras', () => {
    const bytes = encodeFrame(FAKE_HELLO_FRAME, FRAME_LIMITS.controlBytes);
    const decoder = new FrameDecoder(FRAME_LIMITS.controlBytes);
    const [first, second] = FAKE_HELLO_SPLITS;
    expect(decoder.push(bytes.subarray(0, first))).toEqual(EXPECTED_NO_FRAMES);
    expect(decoder.push(bytes.subarray(first, second))).toEqual(EXPECTED_NO_FRAMES);
    const decoded = decoder.push(bytes.subarray(second));
    expect(decoded).toEqual([FAKE_HELLO_FRAME]);
    expect(validateFrameEnvelope(decoded[0], FAKE_HELLO_ENVELOPE_OPTIONS)).toBe(EXPECTED_HELLO_ENVELOPE_VALID);
    expect(validateFrameEnvelope(FAKE_HELLO_WITH_EXTRA, FAKE_HELLO_ENVELOPE_OPTIONS)).toBe(EXPECTED_EXTRA_ENVELOPE_VALID);
  });

  it('encodes a 4-byte big-endian length prefix followed by UTF-8 JSON', () => {
    const bytes = encodeFrame(FAKE_UTF8_FRAME, FRAME_LIMITS.controlBytes);
    const body = Buffer.from(JSON.stringify(FAKE_UTF8_FRAME), 'utf8');
    expect(bytes.readUInt32BE(FRAME_LENGTH_OFFSET)).toBe(body.byteLength);
    expect(bytes.subarray(FRAME_HEADER_BYTES)).toEqual(body);
  });

  it('refuses to encode a frame over its size limit', () => {
    const frame = fakeOversizedInitFrame(FRAME_LIMITS.controlBytes);
    expect(() => encodeFrame(frame, FRAME_LIMITS.controlBytes)).toThrow(FRAME_TOO_LARGE);
    expect(encodeFrame(frame, FRAME_LIMITS.initBytes).byteLength).toBeGreaterThan(FRAME_LIMITS.controlBytes);
  });

  it('rejects an advertised frame larger than its allocation ceiling before buffering the body', () => {
    const decoder = new FrameDecoder(FRAME_LIMITS.controlBytes);
    expect(() => decoder.push(fakeOverLimitHeader(FRAME_LIMITS.controlBytes))).toThrow(FRAME_TOO_LARGE);
  });

  it('accepts an initial-import page above 1 MiB but rejects it on the ordinary page decoder', () => {
    const oversized = encodeFrame(FAKE_LARGE_IMPORT_PAGE, FRAME_LIMITS.initialImportPageBytes);
    expect(new FrameDecoder(FRAME_LIMITS.initialImportPageBytes).push(oversized)).toEqual([FAKE_LARGE_IMPORT_PAGE]);
    expect(() => new FrameDecoder(FRAME_LIMITS.pageBytes).push(oversized.subarray(0, FRAME_HEADER_BYTES))).toThrow(FRAME_TOO_LARGE);
    const excessiveHeader = fakeOverLimitHeader(FRAME_LIMITS.initialImportPageBytes);
    expect(() => new FrameDecoder(FRAME_LIMITS.initialImportPageBytes).push(excessiveHeader)).toThrow(FRAME_TOO_LARGE);
  });

  it('rejects a frame whose sequence is not the next expected one', () => {
    for (const [frame, expectedSequence, valid] of FAKE_SEQUENCE_CASES) {
      expect(validateFrameEnvelope(frame, { requestId: FAKE_SEQUENCE_REQUEST_ID, expectedSequence, allowedKeys: FAKE_NO_ALLOWED_KEYS })).toBe(valid);
    }
  });

  it('surfaces a terminal parse failure ahead of already queued frames', async () => {
    const stream = new PassThrough();
    const frames = new FrameStream(stream, FRAME_LIMITS.controlBytes);
    stream.write(Buffer.concat([encodeFrame(FAKE_QUEUED_FIRST, FAKE_STREAM_ENCODE_LIMIT), encodeFrame(FAKE_QUEUED_SECOND, FAKE_STREAM_ENCODE_LIMIT)]));
    expect(await frames.next(deadline())).toEqual(FAKE_QUEUED_FIRST);
    stream.write(Buffer.from(FAKE_OVERSIZED_HEADER_BYTES));
    await expect(frames.next(deadline())).rejects.toThrow(FRAME_TOO_LARGE);
    frames.close();
  });

  it('rejects a burst that exceeds its bounded control-frame queue', async () => {
    const stream = new PassThrough();
    const frames = new FrameStream(stream, FRAME_LIMITS.controlBytes);
    stream.write(Buffer.concat(FAKE_BURST_FRAMES.map((frame) => encodeFrame(frame, FAKE_STREAM_ENCODE_LIMIT))));
    await expect(frames.next(deadline())).rejects.toThrow(READER_FRAME_QUEUE_FULL);
    frames.close();
  });

  it.each(FAKE_INVENTORY_MODES)('accepts the bounded three-frame inventory response when %s', async (mode) => {
    const stream = new PassThrough();
    const frames = new FrameStream(stream, FRAME_LIMITS.controlBytes,
      { maxQueuedFrames: FAKE_INVENTORY_QUEUE_FRAMES, maxQueuedBytes: FRAME_LIMITS.controlBytes * FAKE_INVENTORY_QUEUE_FRAMES });
    const all = Buffer.concat(FAKE_INVENTORY_RESPONSE.map((frame) => encodeFrame(frame, FRAME_LIMITS.controlBytes)));
    if (mode === COALESCED_MODE) stream.write(all);
    if (mode === FRAGMENTED_MODE) {
      for (let offset = 0; offset < all.length; offset += FAKE_FRAGMENT_BYTES) stream.write(all.subarray(offset, offset + FAKE_FRAGMENT_BYTES));
    }
    for (const expected of FAKE_INVENTORY_RESPONSE) expect(await frames.next(deadline())).toEqual(expected);
    frames.close();
  });

  it('requires clean EOF after the closed frame and rejects queued trailing frames', async () => {
    const stream = new PassThrough();
    const frames = new FrameStream(stream, FRAME_LIMITS.controlBytes);
    const [closed, trailing] = FAKE_CLOSED_WITH_TRAILING;
    stream.write(Buffer.concat([encodeFrame(closed, FAKE_STREAM_ENCODE_LIMIT), encodeFrame(trailing, FAKE_STREAM_ENCODE_LIMIT)]));
    expect(await frames.next(deadline())).toEqual(closed);
    stream.end();
    await expect(frames.expectCleanEnd(deadline())).rejects.toThrow(READER_TRAILING_FRAME);
    frames.close();
  });

  it('rejects bytes after a terminal frame even when they form only a partial frame', async () => {
    const stream = new PassThrough();
    const frames = new FrameStream(stream, FRAME_LIMITS.controlBytes);
    stream.write(encodeFrame(FAKE_CLOSED_FRAME, FAKE_STREAM_ENCODE_LIMIT));
    expect(await frames.next(deadline())).toEqual(FAKE_CLOSED_FRAME);
    stream.write(Buffer.from(FAKE_TRAILING_PARTIAL_BYTES));
    stream.end();
    await expect(frames.expectCleanEnd(deadline())).rejects.toThrow(READER_TRAILING_BYTES);
    frames.close();
  });
});
