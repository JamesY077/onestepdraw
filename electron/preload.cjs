/**
 * 预加载脚本：暴露工作区选择和本机作品的专用接口。
 * 渲染进程仍然运行在 sandbox + contextIsolation 下，拿不到 Node。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('stepframeDesktop', {
  saveHistory: (record) => ipcRenderer.invoke('stepframe:history-save', record),
  listHistory: () => ipcRenderer.invoke('stepframe:history-list'),
  openHistoryFolder: (target) => ipcRenderer.invoke('stepframe:history-folder', target),
  historyRoot: () => ipcRenderer.invoke('stepframe:history-root'),
  /** 打开系统目录选择面板；取消时返回 null。 */
  chooseDirectory: (options) => ipcRenderer.invoke('stepframe:choose-directory', options || {}),
})
