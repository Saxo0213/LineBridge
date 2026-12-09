// 照搬 D:\LINEJS\packages\agent-bridge\src\child-environment.ts 的 buildChildEnvironment（M11，ACP client 的依賴）。
// 只取 client.ts 用到的部分；gitBashPath、accountEnvironment 等 LINEJS 帳號功能不搬。
const ALLOWED = new Set([
  'PATH', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT',
  'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'APPDATA', 'LOCALAPPDATA',
  'CODEX_HOME',
  'TEMP', 'TMP', 'USERNAME', 'USERDOMAIN', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'PROGRAMDATA', 'COMMONPROGRAMFILES', 'OS', 'PROCESSOR_ARCHITECTURE',
]);
const OVERRIDE = /^(?:OPENAI|ANTHROPIC|CODEX|CLAUDE|AZURE_OPENAI|AWS|GOOGLE|GEMINI|VERTEX|BEDROCK)(?:_|$)/i;

export function buildChildEnvironment(source: NodeJS.ProcessEnv) {
  const env: NodeJS.ProcessEnv = {};
  const isolatedOverrideNames: string[] = [];
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (ALLOWED.has(name.toUpperCase())) env[name.toUpperCase()] = value;
    else if (OVERRIDE.test(name)) isolatedOverrideNames.push(name);
  }
  return { env, isolatedOverrideNames: isolatedOverrideNames.sort() };
}
