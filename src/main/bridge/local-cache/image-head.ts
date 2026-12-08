// 來源：D:\LINEJS\apps\desktop\src\main\services\official-download-bridge\bridge-verification.ts 的 isSupportedImageHead
//   （照搬；刪除：同檔其餘部分，只給 download bridge 用）

/** First bytes of a photo: JPEG, PNG, GIF, WEBP or HEIF/HEIC. */
export function isSupportedImageHead(bytes: Uint8Array): boolean {
  const at = (index: number): number => bytes[index] ?? -1;
  const text = (start: number, value: string): boolean => [...value].every((char, offset) => at(start + offset) === char.charCodeAt(0));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return true;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return true;
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return true;
  if (text(0, 'RIFF') && text(8, 'WEBP')) return true;
  return text(4, 'ftyp');
}
