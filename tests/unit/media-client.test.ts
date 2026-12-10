// F9 media-client：LineMedia.exe 輸出的解析（純函式，假資料）。
import { describe, expect, it } from 'vitest';
import { parseDeviceList, parseLevel, parseMediaFrames, type MediaFrame } from '../../src/main/call/index.ts';
import { DEVICE_LIST_CASES, LEVEL_CASES, PARSE_FRAME_CASES } from '../fixtures/media-client-data.ts';

const plain = (frame: MediaFrame) => frame.kind === 'audio' ? { kind: frame.kind, sampleRate: frame.sampleRate, pcm: [...frame.pcm] }
  : frame.kind === 'video' ? { kind: frame.kind, jpeg: [...frame.jpeg] } : frame;

describe('parseMediaFrames', () => {
  it.each(PARSE_FRAME_CASES)('$name', ({ input, expected }) => {
    const result = parseMediaFrames(Buffer.from(input));
    expect({ frames: result.frames.map(plain), rest: [...result.rest], invalid: result.invalid }).toEqual(expected);
  });
});

describe('parseDeviceList', () => {
  it.each(DEVICE_LIST_CASES)('$name', ({ text, expected }) => {
    expect(parseDeviceList(text)).toEqual(expected);
  });
});

describe('parseLevel', () => {
  it.each(LEVEL_CASES)('$name', ({ text, expected }) => {
    expect(parseLevel(text)).toEqual(expected);
  });
});
