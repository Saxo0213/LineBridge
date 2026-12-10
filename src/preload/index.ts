import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, type DashboardEvent, type LineBridgeApi } from '../shared/ipc-contract.js';

// renderer 只能用這裡列出的白名單 API（T4.1、F8〈安全〉）；不暴露 ipcRenderer 本身，也不把 IpcRendererEvent 傳給 renderer。
const api: LineBridgeApi = {
  viewer: {
    listConversations: () => ipcRenderer.invoke(IPC_CHANNELS.viewerListConversations),
    listMessages: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerListMessages, input),
    search: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerSearch, input),
    openAttachment: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerOpenAttachment, input),
    revealAttachment: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerRevealAttachment, input),
    retryAttachment: (input) => ipcRenderer.invoke(IPC_CHANNELS.viewerRetryAttachment, input),
  },
  dashboard: {
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: DashboardEvent): void => listener(payload);
      ipcRenderer.on(IPC_CHANNELS.dashboardEvent, handler);
      return () => { ipcRenderer.removeListener(IPC_CHANNELS.dashboardEvent, handler); };
    },
    listChats: () => ipcRenderer.invoke(IPC_CHANNELS.dashboardListChats),
    listPending: () => ipcRenderer.invoke(IPC_CHANNELS.dashboardListPending),
    previewPermission: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardPreviewPermission, input),
    applyPermission: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardApplyPermission, input),
    getDefaultPermission: () => ipcRenderer.invoke(IPC_CHANNELS.dashboardGetDefaultPermission),
    previewDefaultPermission: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardPreviewDefaultPermission, input),
    applyDefaultPermission: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardApplyDefaultPermission, input),
    getSyncSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.dashboardGetSyncSnapshot),
    listSendLog: (filter) => ipcRenderer.invoke(IPC_CHANNELS.dashboardListSendLog, filter),
    getSendStopped: () => ipcRenderer.invoke(IPC_CHANNELS.dashboardGetSendStopped),
    setSendStopped: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardSetSendStopped, input),
    approvePending: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardApprovePending, input),
    rejectPending: (input) => ipcRenderer.invoke(IPC_CHANNELS.dashboardRejectPending, input),
  },
  data: {
    openFolder: () => ipcRenderer.invoke(IPC_CHANNELS.dataOpenFolder),
    previewClear: () => ipcRenderer.invoke(IPC_CHANNELS.dataPreviewClear),
    applyClear: (input) => ipcRenderer.invoke(IPC_CHANNELS.dataApplyClear, input),
  },
  mcpClient: {
    preview: (client) => ipcRenderer.invoke(IPC_CHANNELS.mcpClientPreview, client),
    apply: (plan) => ipcRenderer.invoke(IPC_CHANNELS.mcpClientApply, plan),
    commands: () => ipcRenderer.invoke(IPC_CHANNELS.mcpClientCommands),
  },
  settings: {
    setLocale: (input) => ipcRenderer.invoke(IPC_CHANNELS.settingsSetLocale, input),
  },
  update: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.updateGetStatus),
    openDownload: () => ipcRenderer.invoke(IPC_CHANNELS.updateOpenDownload),
  },
  agent: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.agentGetStatus),
    previewConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentPreviewConfig, input),
    applyConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentApplyConfig, input),
    test: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentTest, input),
    listQuestions: () => ipcRenderer.invoke(IPC_CHANNELS.agentListQuestions),
    decideQuestion: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentDecideQuestion, input),
    listRegistrations: () => ipcRenderer.invoke(IPC_CHANNELS.agentListRegistrations),
    previewRegister: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentPreviewRegister, input),
    applyRegister: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentApplyRegister, input),
    previewRevoke: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentPreviewRevoke, input),
    applyRevoke: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentApplyRevoke, input),
    listCallAnswer: () => ipcRenderer.invoke(IPC_CHANNELS.callListAnswer),
    previewCallAnswer: (input) => ipcRenderer.invoke(IPC_CHANNELS.callPreviewAnswer, input),
    applyCallAnswer: (input) => ipcRenderer.invoke(IPC_CHANNELS.callApplyAnswer, input),
    previewDefaultCallAnswer: (input) => ipcRenderer.invoke(IPC_CHANNELS.callPreviewDefaultAnswer, input),
    applyDefaultCallAnswer: (input) => ipcRenderer.invoke(IPC_CHANNELS.callApplyDefaultAnswer, input),
    listCaptureDevices: () => ipcRenderer.invoke(IPC_CHANNELS.callListCaptureDevices),
    applyCaptureDevice: (input) => ipcRenderer.invoke(IPC_CHANNELS.callApplyCaptureDevice, input),
    testCaptureDevice: (input) => ipcRenderer.invoke(IPC_CHANNELS.callTestCaptureDevice, input),
  },
};

contextBridge.exposeInMainWorld('lineBridge', api);
