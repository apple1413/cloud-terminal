// 预加载：把受限的安全 API 暴露给渲染进程
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ct', {
  listSessions: () => ipcRenderer.invoke('session-list'),
  createSession: (opts) => ipcRenderer.invoke('session-create', opts),
  killSession: (id) => ipcRenderer.send('session-kill', { id }),
  input: (id, data) => ipcRenderer.send('session-input', { id, data }),
  resize: (id, cols, rows) => ipcRenderer.send('session-resize', { id, cols, rows }),
  cloudInfo: () => ipcRenderer.invoke('cloud-info'),
  listTunnels: () => ipcRenderer.invoke('tunnel-list'),
  onOutput: (cb) => ipcRenderer.on('output', (_e, m) => cb(m)),
  onSessions: (cb) => ipcRenderer.on('sessions', (_e, list) => cb(list)),
  onExit: (cb) => ipcRenderer.on('exit', (_e, m) => cb(m)),
  onTunnels: (cb) => ipcRenderer.on('tunnels', (_e, list) => cb(list)),
});
