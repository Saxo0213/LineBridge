import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type LineBridgeApi } from '../shared/ipc-contract.js';

// renderer 只能用這裡列出的白名單 API（T4.1、F8〈安全〉）；不暴露 ipcRenderer 本身。
const api: LineBridgeApi = {
  viewer: {
    listConversations: () => ipcRenderer.invoke(IPC_CHANNELS.viewerListConversations),
    listMessages: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerListMessages, input),
  },
};

contextBridge.exposeInMainWorld('lineBridge', api);
