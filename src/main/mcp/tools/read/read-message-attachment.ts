// read_message_attachment（F4〈工具〉：用 attachmentId 取得附件的本機路徑）。
// 來源：
// - 定義：D:\LINEJS\apps\desktop\src\main\services\mcp\definitions\attachment.ts READ_MESSAGE_ATTACHMENT_TOOL_DEFINITION。
// - 能不能讀：D:\LINEJS\apps\desktop\src\main\services\mcp-service.ts callReadMessageAttachment（getReadableMessageAttachment；
//   不存在與看不到回同一個錯誤）。
// - 結果：D:\LINEJS\apps\desktop\src\main\services\mcp-attachment-read.ts readMessageAttachmentForJob 的 unavailable／ready 形狀與狀態判斷。
// - 存放路徑與檔案驗證：src/main/attachment-file.ts（resolveReadyPath、readVerifiedFile；LINEJS 來源寫在那裡）。
// 刪除（LineBridge 沒有）：
// - job、job workspace、fileRead 授權、複製到 `.agent-attachments/<jobId>/`、已存在複本的重用：F4 只要求回傳本機路徑，
//   直接回傳附件存放目錄中的檔案路徑；copyReadyFile 對複本做的檢查改成對存放的檔案本身做。
// - copyReadyFile 的檔名處理（sanitize、補副檔名、rename）與失敗時刪除複本：沒有複本。
// - recoverFromLocalDownloads、downloadById、registerDownloadWait：LineBridge 只從官方快取複製附件（T2.4），沒有下載。
// - AGENT_ATTACHMENT_LIMITS.maxFileBytes：那是複製到 job workspace 的上限。
// LineBridge：
// - 注入的 isVisible 回 false 的聊天室（系統用來拿掉 F5 的 hidden）的附件，和不存在的附件一樣回 `read_attachment_unavailable`。
// - `reason` 是錯誤代碼（LINEJS 是英文短句）；`relativePath` 是附件存放目錄底下的路徑。
import { readVerifiedFile, resolveReadyPath } from '../../../attachment-file.js';
import type { AttachmentStore } from '../../../db/index.js';
import { McpReadMessageAttachmentInputSchema, type McpReadMessageAttachmentOutput } from '../../../../shared/mcp-schemas.js';
import { McpDomainError, type McpTool } from '../../contracts.js';
import { parseArguments, type ReadToolErrorCode, type ReadToolQueryDeps } from './shared.js';

export const READ_MESSAGE_ATTACHMENT_DEFINITION = {
  name: 'read_message_attachment',
  description:
    'Gives the local path of one message attachment (image, video, audio or file). When the user asks about a file or an attachment: find the message with a message query to get the `attachmentId`. The result has `available`, `absolutePath`, `relativePath` and `reason`. When `available` is true: open `absolutePath` with your file reading tools. When `available` is false: ask the user to send the file again. `reason` gives the cause.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: { attachmentId: { type: 'string', minLength: 1, maxLength: 128, description: '`attachmentId` of an attachment in a message record.' } },
    required: ['attachmentId'],
  },
};

export interface ReadMessageAttachmentDeps extends ReadToolQueryDeps {
  attachments: Pick<AttachmentStore, 'getAttachment'>;
  /** 附件存放目錄（paths.attachmentsDir），由 src/main/index.ts 傳入。 */
  attachmentsRoot: string;
}

const STATUS_REASONS: Record<Exclude<McpReadMessageAttachmentOutput['status'], 'ready'>, ReadToolErrorCode> = {
  queued: 'read_attachment_queued',
  downloading: 'read_attachment_downloading',
  failed: 'read_attachment_failed',
  expired: 'read_attachment_expired',
};

export function createReadMessageAttachmentTool(deps: ReadMessageAttachmentDeps): McpTool {
  return {
    definition: READ_MESSAGE_ATTACHMENT_DEFINITION,
    call: async (args, signal) => {
      const input = parseArguments(McpReadMessageAttachmentInputSchema, args);
      const found = deps.queries.getReadableMessageAttachment(input.attachmentId);
      if (!found || !deps.isVisible(found.chatType, found.chatId)) {
        throw new McpDomainError('SCOPE_DENIED', 'read_attachment_unavailable' satisfies ReadToolErrorCode);
      }
      const known = deps.attachments.getAttachment(found.attachmentId);
      if (!known) throw new Error('The attachment disappeared after the access check.');
      signal.throwIfAborted();
      const unavailable = (reason: ReadToolErrorCode): McpReadMessageAttachmentOutput => ({
        attachmentId: known.attachmentId, name: found.name, kind: known.kind, mimeType: known.mimeType,
        sizeBytes: known.sizeBytes, status: known.status, available: false, relativePath: null, absolutePath: null, reason,
      });
      if (known.status !== 'ready') return unavailable(STATUS_REASONS[known.status]);
      const absolutePath = await resolveReadyPath(deps.attachmentsRoot, known).catch(() => null);
      if (!absolutePath || !known.relativePath) return unavailable('read_attachment_missing');
      if (!await readVerifiedFile(absolutePath, known)) return unavailable('read_attachment_integrity_failed');
      signal.throwIfAborted();
      const output: McpReadMessageAttachmentOutput = {
        attachmentId: known.attachmentId, name: found.name, kind: known.kind, mimeType: known.mimeType, sizeBytes: known.sizeBytes,
        status: known.status, available: true, relativePath: known.relativePath, absolutePath, reason: null,
      };
      return output;
    },
  };
}
