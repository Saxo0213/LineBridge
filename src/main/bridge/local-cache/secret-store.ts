// 來源：D:\LINEJS\apps\desktop\src\main\services\secret-store.ts 的 SecretBackend、runDpapi、DpapiUserSecretBackend
//   （照搬；刪除：SecretStore 與 worker 登入 secret 檔案的部分，屬於 LINEJS 系統登入路徑，LineBridge 沒有）
import { spawn } from 'node:child_process';

export interface SecretBackend {
  protect(plain: Uint8Array): Promise<Uint8Array>;
  unprotect(cipher: Uint8Array): Promise<Uint8Array>;
}

async function runDpapi(operation: 'Protect' | 'Unprotect', data: Uint8Array): Promise<Uint8Array> {
  if (process.platform !== 'win32') throw new Error('DPAPI secret backend is Windows-only');
  const script = `Add-Type -AssemblyName System.Security; $inputValue=[Console]::In.ReadToEnd(); $bytes=[Convert]::FromBase64String($inputValue); $output=[System.Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($output))`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const output: Buffer[] = []; const errors: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) { reject(new Error(`DPAPI operation failed: ${Buffer.concat(errors).toString('utf8').slice(0, 200)}`)); return; }
      try { resolve(Buffer.from(Buffer.concat(output).toString('utf8').trim(), 'base64')); }
      catch (error) { reject(error); }
    });
    child.stdin.end(Buffer.from(data).toString('base64'));
  });
}

export class DpapiUserSecretBackend implements SecretBackend {
  protect(plain: Uint8Array): Promise<Uint8Array> { return runDpapi('Protect', plain); }
  unprotect(cipher: Uint8Array): Promise<Uint8Array> { return runDpapi('Unprotect', cipher); }
}
