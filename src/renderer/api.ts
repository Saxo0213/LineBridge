// renderer 取得 preload 暴露的白名單 API（T4.1）。
import type { LineBridgeApi, ViewerConversation, ViewerIpcErrorCode, ViewerIpcResult, ViewerListMessagesInput,
  ViewerMessagePage } from '../shared/ipc-contract.js';

declare global {
  interface Window {
    lineBridge: LineBridgeApi;
  }
}

export const lineBridge = (): LineBridgeApi => window.lineBridge;

/** IPC 回傳失敗代碼時丟出，畫面只依代碼顯示固定文字。 */
export class ViewerIpcError extends Error {
  constructor(readonly code: ViewerIpcErrorCode) {
    super(code);
  }
}

async function unwrap<T>(result: Promise<ViewerIpcResult<T>>): Promise<T> {
  const settled = await result;
  if (!settled.ok) throw new ViewerIpcError(settled.code);
  return settled.value;
}

export interface ViewerClient {
  listConversations(): Promise<ViewerConversation[]>;
  listMessages(input: ViewerListMessagesInput): Promise<ViewerMessagePage>;
}

export function viewerClient(): ViewerClient {
  const viewer = lineBridge().viewer;
  return {
    listConversations: () => unwrap(viewer.listConversations()),
    listMessages: (input) => unwrap(viewer.listMessages(input)),
  };
}
