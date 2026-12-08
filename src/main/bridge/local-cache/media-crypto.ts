// 來源：D:\LINEJS\packages\line-chrome\src\e2ee\media-crypto.ts 的 decodeEncKm、FileKeys、deriveFileKeys、counterBlock、decryptBlob，
//   以及 D:\LINEJS\packages\line-chrome\src\e2ee\framing.ts 的 B64_ALPHABET、pythonBase64Decode
//   （照搬，黑箱；刪除：generateEncKm、encryptBlob 與 framing.ts 其餘部分，official-cache-collector.ts 不使用）

import { createDecipheriv, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

const FILE_ENCRYPTION_INFO = Buffer.from('FileEncryption', 'utf8');
const BLOB_TAG_BYTES = 32;

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Python `base64.b64decode(s)` with `validate=False` (`binascii.a2b_base64(s, strict_mode=False)`).
 * It ignores characters outside the alphabet. It throws on a non-ASCII character, on bad padding
 * and on a dangling sextet. It discards the bits left over after the last full byte.
 */
export function pythonBase64Decode(text: string): Buffer {
  const fail = (): never => {
    throw new RangeError('E2EE chunk is not valid base64');
  };
  const out: number[] = [];
  let quadPos = 0;
  let pads = 0;
  let acc = 0;
  // Python `str.encode('ascii')` runs before `a2b_base64`: a non-ASCII character anywhere throws, also after the padding stop (P3 rule 1).
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x7f) fail();
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '=') {
      if (quadPos >= 2) {
        pads += 1;
        if (quadPos + pads >= 4) return Buffer.from(out);
      }
      continue;
    }
    const v = B64_ALPHABET.indexOf(ch as string);
    if (v < 0) continue;
    pads = 0;
    if (quadPos === 0) {
      acc = v;
      quadPos = 1;
    } else if (quadPos === 1) {
      out.push(((acc << 2) | (v >> 4)) & 0xff);
      acc = v & 0x0f;
      quadPos = 2;
    } else if (quadPos === 2) {
      out.push(((acc << 4) | (v >> 2)) & 0xff);
      acc = v & 0x03;
      quadPos = 3;
    } else {
      out.push(((acc << 6) | v) & 0xff);
      acc = 0;
      quadPos = 0;
    }
  }
  if (quadPos !== 0) fail();
  return Buffer.from(out);
}

/** OkLine e2ee.py:394 `base64.b64decode(enc_km + "=" * (-len(enc_km) % 4))`: pad to a multiple of 4, then Python base64 (P3, L1). */
export function decodeEncKm(encKm: string): Buffer {
  return pythonBase64Decode(encKm + '='.repeat((4 - (encKm.length % 4)) % 4));
}

export interface FileKeys {
  encKey: Buffer;
  macKey: Buffer;
  nonce: Buffer;
}

/** `_L`: HKDF-SHA256 over the key material. A zero-length salt equals the all-zero HashLen salt (RFC 5869). */
export function deriveFileKeys(keyMaterial: Uint8Array): FileKeys {
  const okm = Buffer.from(hkdfSync('sha256', keyMaterial, Buffer.alloc(0), FILE_ENCRYPTION_INFO, 76));
  return { encKey: okm.subarray(0, 32), macKey: okm.subarray(32, 64), nonce: okm.subarray(64, 76) };
}

function counterBlock(nonce: Buffer): Buffer {
  return Buffer.concat([nonce, Buffer.alloc(4)]);
}

/** Inverts `encryptBlob`; verifies the trailing HMAC tag first. */
export function decryptBlob(keyMaterial: Uint8Array, blob: Uint8Array): Buffer {
  if (blob.length < BLOB_TAG_BYTES) throw new RangeError('blob too short to carry an HMAC tag');
  const b = Buffer.from(blob);
  const ciphertext = b.subarray(0, b.length - BLOB_TAG_BYTES);
  const tag = b.subarray(b.length - BLOB_TAG_BYTES);
  const { encKey, macKey, nonce } = deriveFileKeys(keyMaterial);
  const expected = createHmac('sha256', macKey).update(ciphertext).digest();
  if (!timingSafeEqual(expected, tag)) throw new Error('sealed-media blob HMAC verification failed');
  const decipher = createDecipheriv('aes-256-ctr', encKey, counterBlock(nonce));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
