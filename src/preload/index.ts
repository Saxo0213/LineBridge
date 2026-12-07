import { contextBridge } from 'electron';

// 白名單 API 在 T4.1 補上，目前不開放任何功能。
contextBridge.exposeInMainWorld('lineBridge', {});
