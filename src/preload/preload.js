const { contextBridge, ipcRenderer } = require('electron');

// preload 是主进程与渲染层之间的安全桥。
// 这里只暴露最小必要接口，避免在渲染层直接开放完整 Node/Electron 能力。
contextBridge.exposeInMainWorld('myMacApi', {
  // 读取主进程当前维护的完整状态快照。
  getState: () => ipcRenderer.invoke('get-state'),

  // 切换“根据网线自动控制 Wi‑Fi”的主功能开关。
  setAutoWifiByEthernet: (enabled) => ipcRenderer.invoke('set-auto-wifi-by-ethernet', enabled),

  // 切换“网络切换时自动关闭全部代理”的选项。
  setAutoDisableProxiesOnNetworkSwitch: (enabled) => ipcRenderer.invoke('set-auto-disable-proxies-on-network-switch', enabled),

  // 切换开机自启动。
  setLaunchAtLogin: (enabled) => ipcRenderer.invoke('set-launch-at-login', enabled),

  // 修改当前设置窗口展示的模块。
  setActiveModule: (moduleId) => ipcRenderer.invoke('set-active-module', moduleId),

  // 修改“当前网络”卡片内的 tab。
  setNetworkTab: (tabId) => ipcRenderer.invoke('set-network-tab', tabId),

  // 触发一次手动检测。
  runDetectNow: () => ipcRenderer.invoke('run-detect-now'),

  // 开关当前网络的单项代理。
  setCurrentNetworkProxyState: (protocol, enabled) => ipcRenderer.invoke('set-current-network-proxy-state', protocol, enabled),

  // 批量开关当前网络的代理。
  setCurrentNetworkProxiesEnabled: (enabled) => ipcRenderer.invoke('set-current-network-proxies-enabled', enabled),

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
