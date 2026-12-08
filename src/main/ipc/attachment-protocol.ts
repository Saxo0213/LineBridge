// F8〈安全〉（T7.2）：lb-attachment://<attachment_id> 提供圖片附件給 renderer；開啟、在資料夾中顯示也只接受 attachment_id。
// 來源：
// - scheme 權限：D:\LINEJS\apps\desktop\src\main\main.ts privilegedScheme（約第 80–91 行），照搬。
// - 請求處理：D:\LINEJS\apps\desktop\src\main\main.ts 的 line-media protocol.handle（約第 464–473 行）與
//   facade\facade-reads\index.ts handleLineMedia 的 attachment 路由（約第 89–95 行）：解析失敗、找不到、不是 image、
//   例外都回 404 加 `cache-control: no-store`。
// - 路徑與完整性：src/main/attachment-file.ts（resolveReadyPath、readVerifiedFile）。
// 改寫：
// - URL 只有 attachment_id（LINEJS 另帶 accountId、chatType、chatId，再和 DB 比對；LineBridge 一台機器一個帳號，
//   F8 指定 lb-attachment://<attachment_id>）。
// - LINEJS 的 LineMediaService（快取、預覽檔、大小上限）沒有搬：LineBridge 的附件只從官方快取複製到存放目錄（T2.4），
//   直接回應存放的檔案；檔案先通過 resolveReadyPath 與大小、SHA-256 檢查（和 read_message_attachment 相同）。
// LineBridge 新增：Content-Type 只用 DB 記錄的 image/* 類型（SVG 除外；其他一律 application/octet-stream），加 `x-content-type-options: nosniff`。
import { ATTACHMENT_SCHEME } from '../../shared/ipc-contract.js';
import { readVerifiedFile, resolveReadyPath } from '../attachment-file.js';
import type { AttachmentStore } from '../db/index.js';

/** LINEJS privilegedScheme。 */
export const ATTACHMENT_SCHEME_PRIVILEGES = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
  stream: true,
  bypassCSP: false,
  allowServiceWorkers: false,
  allowExtensions: false,
} as const;

/** attachment_id 的形狀（external-monitor 用 randomUUID() 產生）。 */
const ATTACHMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * 判斷的是 handler 收到的 request.url，也就是 URL 正規化之後的值：standard scheme 會把 host 轉小寫、補上結尾的 `/`，
 * 並先移除 `.`、`..`（含 `%2e%2e`）路徑段。所以 `lb-attachment://<id>/..` 和 `lb-attachment://<id>/` 是同一個 URL。
 * 檔案只用 host 的 attachment_id 查 DB 找出，URL 的路徑完全不參與檔案位置，正規化後還留下任何路徑、查詢字串、fragment 一律不接受。
 */
const ATTACHMENT_URL_PATTERN = new RegExp(`^${ATTACHMENT_SCHEME}://([^/?#]+)/?$`);

/** lb-attachment://<attachment_id> → attachment_id；格式不對時回 null。 */
export function parseAttachmentUrl(url: string): string | null {
  if (typeof url !== 'string') return null;
  const match = ATTACHMENT_URL_PATTERN.exec(url);
  const id = match?.[1]?.toLowerCase();
  return id !== undefined && ATTACHMENT_ID_PATTERN.test(id) ? id : null;
}

export function isAttachmentId(value: string): boolean {
  return ATTACHMENT_ID_PATTERN.test(value);
}

export interface AttachmentFileDeps {
  attachments: Pick<AttachmentStore, 'getAttachment'>;
  /** 附件存放目錄（paths.attachmentsDir），由 src/main/index.ts 傳入。 */
  attachmentsRoot: string;
}

/** attachment_id → 存放目錄內的實際路徑；不存在、不是 ready、路徑不合規則或跑出存放目錄時回 null。 */
export async function resolveAttachmentPath(deps: AttachmentFileDeps, attachmentId: string): Promise<string | null> {
  if (!isAttachmentId(attachmentId)) return null;
  const record = deps.attachments.getAttachment(attachmentId);
  if (!record) return null;
  return resolveReadyPath(deps.attachmentsRoot, record).catch(() => null);
}

/** image/* 類型；SVG 可以帶指令碼，不當圖片回應（LINE 的圖片附件是點陣圖）。 */
const IMAGE_MIME_PATTERN = /^image\/(?!svg)[a-z0-9][a-z0-9.+-]*$/i;
const NOT_FOUND_HEADERS = { 'cache-control': 'no-store' } as const;
const notFound = (): Response => new Response(null, { status: 404, headers: NOT_FOUND_HEADERS });

/** protocol.handle 的 handler。只接受 GET；任何失敗都回 404（不區分原因，renderer 顯示「無法取得」）。 */
export function createAttachmentProtocolHandler(deps: AttachmentFileDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      if (request.method !== 'GET') return notFound();
      const attachmentId = parseAttachmentUrl(request.url);
      if (!attachmentId) return notFound();
      const record = deps.attachments.getAttachment(attachmentId);
      if (!record || record.kind !== 'image') return notFound();
      const path = await resolveReadyPath(deps.attachmentsRoot, record).catch(() => null);
      if (!path) return notFound();
      const bytes = await readVerifiedFile(path, record);
      if (!bytes) return notFound();
      const mimeType = record.mimeType && IMAGE_MIME_PATTERN.test(record.mimeType) ? record.mimeType.toLowerCase() : 'application/octet-stream';
      return new Response(new Uint8Array(bytes), { status: 200, headers: {
        'content-type': mimeType, 'content-length': String(bytes.byteLength), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      } });
    } catch {
      return notFound();
    }
  };
}
