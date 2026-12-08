// T6.3 送檔案前的檢查（F3〈已決定〉）：給定 realpath 後的路徑與 stat 結果（假資料），斷言判斷結果。不讀檔案系統。
import { describe, expect, it } from 'vitest';
import { decideSendFile, isLocalAbsolutePath } from '../../src/main/system/index.ts';

const MB = 1024 * 1024;
const file = (size: number) => ({ isFile: true, size });

describe('send file check', () => {
  it('sends .jpg .jpeg .png .gif (any case) as images up to 20 MB, and other files up to 100 MB', () => {
    expect(decideSendFile('C:\\Fake\\a.PNG', file(20 * MB))).toEqual({ ok: true, media: 'image', path: 'C:\\Fake\\a.PNG', sizeBytes: 20 * MB });
    expect(decideSendFile('C:\\Fake\\a.jpeg', file(1))).toMatchObject({ ok: true, media: 'image' });
    expect(decideSendFile('C:\\Fake\\a.Gif', file(1))).toMatchObject({ ok: true, media: 'image' });
    expect(decideSendFile('C:\\Fake\\a.webp', file(30 * MB))).toMatchObject({ ok: true, media: 'file' });
    expect(decideSendFile('C:\\Fake\\report.pdf', file(100 * MB))).toMatchObject({ ok: true, media: 'file' });
    expect(decideSendFile('C:\\Fake\\no extension', file(5))).toMatchObject({ ok: true, media: 'file' });
  });

  it('refuses a file over its limit', () => {
    expect(decideSendFile('C:\\Fake\\a.jpg', file(20 * MB + 1))).toEqual({ ok: false, code: 'send_file_too_large' });
    expect(decideSendFile('C:\\Fake\\a.zip', file(100 * MB + 1))).toEqual({ ok: false, code: 'send_file_too_large' });
  });

  it('refuses program files by extension, whatever the size', () => {
    for (const name of ['a.exe', 'a.BAT', 'a.cmd', 'a.com', 'a.msi', 'a.scr', 'a.ps1', 'a.vbs', 'a.js', 'a.jse', 'a.wsf', 'a.wsh', 'a.cpl',
      'a.hta', 'a.pif', 'a.lnk', 'a.reg', 'a.jar']) {
      expect(decideSendFile(`C:\\Fake\\${name}`, file(10))).toEqual({ ok: false, code: 'send_file_blocked' });
    }
  });

  it('refuses a folder, an empty file, an unreadable path and a path that is not a local absolute path', () => {
    expect(decideSendFile('C:\\Fake\\folder', { isFile: false, size: 0 })).toEqual({ ok: false, code: 'send_file_invalid' });
    expect(decideSendFile('C:\\Fake\\empty.txt', file(0))).toEqual({ ok: false, code: 'send_file_invalid' });
    expect(decideSendFile('C:\\Fake\\gone.txt', null)).toEqual({ ok: false, code: 'send_file_invalid' });
    expect(decideSendFile('\\\\server\\share\\a.txt', file(1))).toEqual({ ok: false, code: 'send_file_invalid' });
  });

  it('accepts only drive-letter paths that are already normalized', () => {
    expect(['C:\\Fake\\a.txt', 'd:\\x y\\中文.pdf'].map(isLocalAbsolutePath)).toEqual([true, true]);
    expect(['a.txt', 'C:a.txt', 'C:/Fake/a.txt', 'C:\\Fake\\..\\a.txt', 'C:\\Fake\\.\\a.txt', '\\\\server\\share\\a.txt', 'C:\\Fake\\']
      .map(isLocalAbsolutePath)).toEqual([false, false, false, false, false, false, false]);
  });
});
