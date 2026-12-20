import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppUpdate, Progress, ViceApi } from '../shared/types';

function subscribe<T>(channel: string, cb: (v: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, v: T): void => cb(v);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: ViceApi = {
  appInfo: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  pickFolder: (title) => ipcRenderer.invoke('dialog:folder', title),
  ports: () => ipcRenderer.invoke('ports:list'),
  czechInfo: (force) => ipcRenderer.invoke('czech:info', force),
  czechStates: () => ipcRenderer.invoke('czech:states'),
  installCzech: (port, taskId) => ipcRenderer.invoke('czech:install', port, taskId),
  disableCzech: (port) => ipcRenderer.invoke('czech:disable', port),
  saveFolders: () => ipcRenderer.invoke('saves:folders'),
  transferSaves: (from, to) => ipcRenderer.invoke('saves:transfer', from, to),
  backupSaves: (dir) => ipcRenderer.invoke('saves:backup', dir),
  listBackups: () => ipcRenderer.invoke('saves:backups'),
  restoreBackup: (id, dir) => ipcRenderer.invoke('saves:restore', id, dir),
  deleteBackup: (id) => ipcRenderer.invoke('saves:deleteBackup', id),
  savePacks: (refresh) => ipcRenderer.invoke('saves:packs', refresh),
  installSavePack: (name, dirs) => ipcRenderer.invoke('saves:installPack', name, dirs),
  appUpdate: () => ipcRenderer.invoke('update:get'),
  checkAppUpdate: () => ipcRenderer.invoke('update:check'),
  installAppUpdate: () => ipcRenderer.invoke('update:install'),
  openFolder: (dir) => ipcRenderer.invoke('shell:folder', dir),
  openUrl: (url) => ipcRenderer.invoke('shell:url', url),
  onProgress: (cb) => subscribe<Progress>('progress', cb),
  onNotice: (cb) => subscribe<string>('notice', cb),
  onAppUpdate: (cb) => subscribe<AppUpdate>('app-update', cb),
  onChanged: (cb) => subscribe<null>('changed', () => cb()),
};

contextBridge.exposeInMainWorld('api', api);
