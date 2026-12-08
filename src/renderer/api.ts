// renderer 取得 preload 暴露的白名單 API（T4.1）。
import type { LineBridgeApi } from '../shared/ipc-contract.js';

declare global {
  interface Window {
    lineBridge: LineBridgeApi;
  }
}

export const lineBridge = (): LineBridgeApi => window.lineBridge;
