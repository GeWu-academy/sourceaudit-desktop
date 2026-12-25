'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sourceauditDesktop', {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  setTheme: theme => ipcRenderer.invoke('ui:setTheme', theme),

  authorizeDialog: mode => ipcRenderer.invoke('workspace:authorizeDialog', { mode }),
  authorizeDroppedFiles: fileList => {
    const paths = [];
    for (const file of fileList || []) {
      try {
        const p = webUtils.getPathForFile(file);
        if (p) paths.push(p);
      } catch {}
    }
    return ipcRenderer.invoke('workspace:authorizeDropped', { paths });
  },
  revokeWorkspace: workspaceId => ipcRenderer.invoke('workspace:revoke', workspaceId),
  updateWorkspaceOptions: (workspaceId, patch) => ipcRenderer.invoke('workspace:updateOptions', { workspaceId, patch }),
  pickRuleFile: () => ipcRenderer.invoke('workspace:pickRuleFile'),

  startScan: payload => ipcRenderer.invoke('scan:start', payload),
  cancelScan: () => ipcRenderer.invoke('scan:cancel'),
  getCachedReport: workspaceId => ipcRenderer.invoke('scan:getCached', workspaceId),
  onScanProgress: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('scan:progress', listener);
    return () => ipcRenderer.removeListener('scan:progress', listener);
  },

  toggleIgnore: (workspaceId, fingerprint) => ipcRenderer.invoke('finding:toggleIgnore', { workspaceId, fingerprint }),
  readExcerpt: payload => ipcRenderer.invoke('file:readExcerpt', payload),
  revealInFinder: (workspaceId, targetPath) => ipcRenderer.invoke('file:reveal', { workspaceId, targetPath }),
  openInEditor: (workspaceId, targetPath, line) => ipcRenderer.invoke('file:openInEditor', { workspaceId, targetPath, line }),
  exportReport: payload => ipcRenderer.invoke('report:export', payload)
});
