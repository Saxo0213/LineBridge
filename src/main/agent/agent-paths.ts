// 照搬 D:\LINEJS\apps\desktop\src\main\services\acp-bot\paths.ts 的 checkAcpBotPaths（M11）。
// ACP_BOT_PATH_PROBLEM_TEXT 不搬：LineBridge 的文案放在 shared/i18n（F7）。
import { stat } from 'node:fs/promises';

export type AcpBotPathProblem = 'COMMAND_NOT_FOUND' | 'CWD_NOT_FOUND';

/** The command must be a file and the working folder must be a folder. The schema checks the form; this check reads the disk. */
export async function checkAcpBotPaths(input: { command: string; cwd: string }): Promise<AcpBotPathProblem | null> {
  const command = await stat(input.command).catch(() => null);
  if (!command?.isFile()) return 'COMMAND_NOT_FOUND';
  const cwd = await stat(input.cwd).catch(() => null);
  if (!cwd?.isDirectory()) return 'CWD_NOT_FOUND';
  return null;
}
