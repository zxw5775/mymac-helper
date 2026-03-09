const { contextBridge, ipcRenderer } = require('electron');

// preload 是主进程与渲染层之间的安全桥。
// 这里只暴露最小必要接口，避免在渲染层直接开放完整 Node/Electron 能力。
contextBridge.exposeInMainWorld('myMacApi', {
  // 读取主进程当前维护的完整状态快照。
  getState: () => ipcRenderer.invoke('get-state'),

  // 切换“根据网线自动控制 Wi‑Fi”的主功能开关。
  setAutoWifiByEthernet: (enabled) => ipcRenderer.invoke('set-auto-wifi-by-ethernet', enabled),

  // 切换开机自启动。
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('set-launch-at-login', enabled),

  // 修改当前设置窗口展示的模块。
  setActiveModule: (moduleId) => ipcRenderer.invoke('set-active-module', moduleId),

  // 触发一次手动检测。
  runDetectNow: () => ipcRenderer.invoke('run-detect-now'),

  // 订阅主进程主动推送的状态变化事件。
  onStateUpdated: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state-updated', listener);

    // 返回一个取消订阅函数，便于页面后续如果扩展销毁逻辑时复用。
    return () => {
      ipcRenderer.removeListener('state-updated', listener);
    };
  },
});
