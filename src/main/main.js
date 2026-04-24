const path = require('node:path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  ipcMain,
  Notification,
} = require('electron');

const { readSettings, writeSettings } = require('./store');
const {
  createEmptyCurrentNetwork,
  evaluateNetworkState,
  setCurrentNetworkProxyState,
  setCurrentNetworkProxyStates,
  syncWifiWithEthernet,
} = require('./network');

const APP_META = {
  displayName: 'MyMac',
  tagline: 'MyMac 小管家',
  byline: 'by zxw | gpt5.4',
  versionNotes: [
    '定位为 MyMac 小管家，持续承载更多 Mac 小功能',
    '已支持当前网络与网络联动 Wi‑Fi 两个网络页签',
    '支持登录启动与模块化设置界面',
    '0.2.0：新增「当前网络」页签，支持查看 TCP/IP、DNS，并一键开关 HTTP / HTTPS / SOCKS 代理',
    '0.2.0：新增「切换网络时自动关闭全部代理」联动开关，配合网络联动 Wi‑Fi 使用',
  ],
};

const MODULES = [
  { id: 'current-network', label: '当前网络' },
  { id: 'wifi-link', label: '网络联动 Wi‑Fi' },
  { id: 'general', label: '通用设置' },
  { id: 'about', label: '关于 MyMac' },
];

const FEATURE_MODULE_IDS = ['current-network', 'wifi-link'];
const GENERAL_MODULE_IDS = ['general', 'about'];
const NETWORK_TABS = ['overview', 'tcpip', 'dns', 'proxy'];

let tray = null;
let trayIcon = null;
let windowIcon = null;
let mainWindow = null;
let settings = null;
let activeModule = 'current-network';
let currentStatus = {
  ethernetConnected: false,
  wifiPower: null,
  wifiDevice: null,
  currentNetwork: createEmptyCurrentNetwork(),
  lastUpdatedAt: null,
  message: '初始化中',
  error: null,
};
let monitorTimer = null;
let isQuitting = false;

function buildNetworkSignature(status) {
  const currentNetwork = status?.currentNetwork;

  return [
    currentNetwork?.serviceName ?? '',
    currentNetwork?.device ?? '',
    currentNetwork?.tcpip?.ipAddress ?? '',
    currentNetwork?.gateway ?? currentNetwork?.tcpip?.router ?? '',
    status?.ethernetConnected ? 'wired' : 'not-wired',
  ].join('|');
}

function hasKnownNetwork(status) {
  return Boolean(status?.currentNetwork?.serviceName || status?.currentNetwork?.device);
}

function didNetworkSwitch(previousStatus, nextStatus) {
  if (!hasKnownNetwork(previousStatus) || !hasKnownNetwork(nextStatus)) {
    return false;
  }

  return buildNetworkSignature(previousStatus) !== buildNetworkSignature(nextStatus);
}

function normalizeModule(moduleId) {
  return MODULES.some((module) => module.id === moduleId) ? moduleId : 'current-network';
}

function getModuleLabel(moduleId) {
  return MODULES.find((module) => module.id === moduleId)?.label ?? moduleId;
}

function normalizeNetworkTab(tabId) {
  return NETWORK_TABS.includes(tabId) ? tabId : 'overview';
}

function canManageLoginItem() {
  return process.platform === 'darwin' && app.isPackaged;
}

function getLaunchAtLoginEnabled() {
  if (!canManageLoginItem()) {
    return Boolean(settings?.launchAtLogin);
  }

  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return Boolean(settings?.launchAtLogin);
  }
}

function getAssetPath(fileName) {
  return path.join(__dirname, '..', 'assets', fileName);
}

function createAppIconDataUrl() {
  const svg = `
    <svg width="256" height="256" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="32" y1="24" x2="224" y2="232" gradientUnits="userSpaceOnUse">
          <stop stop-color="#4F8CFF"/>
          <stop offset="1" stop-color="#235BFF"/>
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="224" height="224" rx="56" fill="url(#bg)"/>
      <rect x="52" y="64" width="152" height="98" rx="18" fill="#FFFFFF" fill-opacity="0.96"/>
      <rect x="66" y="78" width="124" height="70" rx="10" fill="#DCE8FF"/>
      <rect x="108" y="168" width="40" height="12" rx="6" fill="#FFFFFF"/>
      <rect x="92" y="184" width="72" height="10" rx="5" fill="#CFE0FF"/>
      <circle cx="184" cy="186" r="26" fill="#34C759"/>
      <path d="M172 186l8 8 16-18" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    </svg>
  `;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createWindowIcon() {
  return nativeImage.createFromDataURL(createAppIconDataUrl());
}

function getTrayIconFileName(status) {
  if (status.error) {
    return 'tray-errorTemplate.png';
  }

  if (status.ethernetConnected) {
    return 'tray-wiredTemplate.png';
  }

  if (status.wifiPower) {
    return 'tray-wifiTemplate.png';
  }

  return 'tray-idleTemplate.png';
}

function createTrayIconFromState(status) {
  const iconPath = getAssetPath(getTrayIconFileName(status));
  return nativeImage.createFromPath(iconPath);
}

function getSettingsPayload() {
  return {
    ...settings,
    launchAtLogin: getLaunchAtLoginEnabled(),
  };
}

function buildState() {
  return {
    settings: getSettingsPayload(),
    status: currentStatus,
    capabilities: {
      loginItemSupported: canManageLoginItem(),
    },
    ui: {
      activeModule,
      modules: MODULES,
    },
    appInfo: {
      name: APP_META.displayName,
      tagline: APP_META.tagline,
      version: app.getVersion(),
      byline: APP_META.byline,
      versionNotes: APP_META.versionNotes,
      iconPath: getAssetPath('app-icon.svg'),
    },
  };
}

function sendState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('state-updated', buildState());
  }
}

function getStatusLine() {
  const ethernetText = currentStatus.ethernetConnected ? '网线已连接' : '网线未连接';
  const wifiText = currentStatus.wifiPower === null ? 'Wi‑Fi 未知' : currentStatus.wifiPower ? 'Wi‑Fi 已开启' : 'Wi‑Fi 已关闭';
  return `${ethernetText} / ${wifiText}`;
}

function updateTrayDisplay() {
  if (!tray) {
    return;
  }

  trayIcon = createTrayIconFromState(currentStatus);
  tray.setToolTip(`${APP_META.tagline} · ${getStatusLine()}`);
  if (process.platform === 'darwin') {
    tray.setTitle('');
  }
  if (trayIcon && !trayIcon.isEmpty()) {
    tray.setImage(trayIcon);
    if (typeof tray.setPressedImage === 'function') {
      tray.setPressedImage(trayIcon);
    }
  }
}

function persistSettings(nextSettings) {
  settings = writeSettings(nextSettings);
  return settings;
}

function selectModule(moduleId, options = {}) {
  const { persist = false } = options;
  activeModule = normalizeModule(moduleId);

  if (persist && settings.selectedModule !== activeModule) {
    persistSettings({ ...settings, selectedModule: activeModule });
  }
}

function showWindow(moduleId = activeModule) {
  if (!mainWindow) {
    return;
  }

  selectModule(moduleId, { persist: true });
  sendState();

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

function applyLoginItemSettings(enabled) {
  if (!canManageLoginItem()) {
    return false;
  }

  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    openAsHidden: true,
  });

  return true;
}

function buildPlainModuleMenuGroup(moduleIds) {
  return moduleIds.map((moduleId) => ({
    label: getModuleLabel(moduleId),
    click: () => {
      showWindow(moduleId);
    },
  }));
}

function buildFeatureMenuGroup(moduleIds) {
  return moduleIds.map((moduleId) => ({
    label: getModuleLabel(moduleId),
    submenu: [
      {
        label: '打开功能设置',
        click: () => {
          showWindow(moduleId);
        },
      },
      {
        label: '立即检测一次',
        click: async () => {
          await refreshState({ forceSync: settings.autoWifiByEthernet, notify: true });
        },
      },
    ],
  }));
}

function buildTrayTemplate() {
  return [
    {
      label: `当前状态：${getStatusLine()}`,
      enabled: false,
    },
    { type: 'separator' },
    ...buildFeatureMenuGroup(FEATURE_MODULE_IDS),
    { type: 'separator' },
    ...buildPlainModuleMenuGroup(GENERAL_MODULE_IDS),
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
}

function rebuildTrayMenu() {
  if (!tray) {
    return;
  }

  updateTrayDisplay();
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayTemplate()));
}

function createWindow() {
  windowIcon = createWindowIcon();

  mainWindow = new BrowserWindow({
    width: 920,
    height: 620,
    minWidth: 860,
    minHeight: 560,
    show: false,
    title: `${APP_META.displayName} 设置`,
    backgroundColor: '#f5f5f7',
    icon: windowIcon,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  trayIcon = createTrayIconFromState(currentStatus);
  tray = new Tray(trayIcon);
  tray.setIgnoreDoubleClickEvents(true);
  tray.on('click', () => {
    tray.popUpContextMenu();
  });
  tray.on('right-click', () => {
    tray.popUpContextMenu();
  });
  updateTrayDisplay();
  rebuildTrayMenu();
}

function maybeNotify(title, body) {
  if (!Notification.isSupported()) {
    return;
  }

  new Notification({ title, body }).show();
}

function buildStatusMessage(result, options = {}) {
  const { proxiesDisabled = false } = options;

  let message;
  if (!settings.autoWifiByEthernet) {
    message = '自动控制已关闭，仅展示当前网络状态';
  } else if (result.changed && result.ethernetConnected) {
    message = '检测到网线，已自动关闭 Wi‑Fi';
  } else if (result.changed && !result.ethernetConnected) {
    message = '未检测到网线，已自动开启 Wi‑Fi';
  } else {
    message = result.ethernetConnected ? '检测到网线，Wi‑Fi 已保持关闭' : '未检测到网线，Wi‑Fi 已保持开启';
  }

  if (proxiesDisabled) {
    return `${message}，并已自动关闭全部代理`;
  }

  return message;
}

function applyNetworkStateResult(result, message) {
  currentStatus = {
    ethernetConnected: result.ethernetConnected,
    wifiPower: result.wifiPower,
    wifiDevice: result.wifiDevice,
    currentNetwork: result.currentNetwork ?? createEmptyCurrentNetwork(),
    lastUpdatedAt: new Date().toISOString(),
    message,
    error: null,
  };
}

async function refreshState(options = {}) {
  const { forceSync = false, notify = false } = options;

  try {
    const previousStatus = currentStatus;
    let result = forceSync && settings.autoWifiByEthernet
      ? await syncWifiWithEthernet()
      : await evaluateNetworkState();
    const networkSwitched = didNetworkSwitch(previousStatus, result);
    let proxiesDisabled = false;

    if (settings.autoDisableProxiesOnNetworkSwitch && networkSwitched) {
      result = await setCurrentNetworkProxyStates(false, { allowNoConfigured: true });
      proxiesDisabled = true;
    }

    applyNetworkStateResult(result, buildStatusMessage(result, { proxiesDisabled }));

    rebuildTrayMenu();
    sendState();

    if (notify && forceSync && settings.autoWifiByEthernet) {
      const notificationBody = proxiesDisabled
        ? `${getStatusLine()}，并已自动关闭全部代理`
        : getStatusLine();
      maybeNotify(`${APP_META.displayName} 网络状态已同步`, notificationBody);
    }
  } catch (error) {
    currentStatus = {
      ...currentStatus,
      lastUpdatedAt: new Date().toISOString(),
      message: error.message,
      error: error.message,
    };
    rebuildTrayMenu();
    sendState();
    if (notify) {
      maybeNotify(`${APP_META.displayName} 执行失败`, error.message);
    }
  }
}

function startMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }

  refreshState({ forceSync: settings.autoWifiByEthernet });
  monitorTimer = setInterval(() => {
    refreshState({ forceSync: settings.autoWifiByEthernet });
  }, 5000);
}

function registerIpc() {
  ipcMain.handle('get-state', async () => buildState());

  ipcMain.handle('set-auto-wifi-by-ethernet', async (_event, enabled) => {
    persistSettings({ ...settings, autoWifiByEthernet: Boolean(enabled) });
    await refreshState({ forceSync: Boolean(enabled), notify: true });
    return buildState();
  });

  ipcMain.handle('set-auto-disable-proxies-on-network-switch', async (_event, enabled) => {
    persistSettings({ ...settings, autoDisableProxiesOnNetworkSwitch: Boolean(enabled) });
    sendState();
    return buildState();
  });

  ipcMain.handle('set-launch-at-login', async (_event, enabled) => {
    persistSettings({ ...settings, launchAtLogin: Boolean(enabled) });
    applyLoginItemSettings(enabled);
    sendState();
    return buildState();
  });

  ipcMain.handle('set-active-module', async (_event, moduleId) => {
    selectModule(moduleId, { persist: true });
    sendState();
    return buildState();
  });

  ipcMain.handle('set-network-tab', async (_event, tabId) => {
    persistSettings({ ...settings, selectedNetworkTab: normalizeNetworkTab(tabId) });
    sendState();
    return buildState();
  });

  ipcMain.handle('run-detect-now', async () => {
    await refreshState({ forceSync: settings.autoWifiByEthernet, notify: true });
    return buildState();
  });

  ipcMain.handle('set-current-network-proxy-state', async (_event, protocol, enabled) => {
    const result = await setCurrentNetworkProxyState(protocol, enabled);
    const label = protocol === 'http' ? 'HTTP' : protocol === 'https' ? 'HTTPS' : 'SOCKS';
    applyNetworkStateResult(result, `${label} 代理已${enabled ? '开启' : '关闭'}`);
    rebuildTrayMenu();
    sendState();
    maybeNotify(`${APP_META.displayName} 网络代理已更新`, `${label} 代理已${enabled ? '开启' : '关闭'}`);
    return buildState();
  });

  ipcMain.handle('set-current-network-proxies-enabled', async (_event, enabled) => {
    const result = await setCurrentNetworkProxyStates(enabled);
    applyNetworkStateResult(result, `当前网络代理已全部${enabled ? '开启' : '关闭'}`);
    rebuildTrayMenu();
    sendState();
    maybeNotify(`${APP_META.displayName} 网络代理已更新`, `当前网络代理已全部${enabled ? '开启' : '关闭'}`);
    return buildState();
  });
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && typeof app.setActivationPolicy === 'function') {
    app.setActivationPolicy('accessory');
  }

  const persistedSettings = readSettings();
  settings = {
    ...persistedSettings,
    selectedNetworkTab: normalizeNetworkTab(persistedSettings.selectedNetworkTab),
  };
  activeModule = normalizeModule(settings.selectedModule);

  if (canManageLoginItem()) {
    applyLoginItemSettings(settings.launchAtLogin);
  }

  createWindow();
  createTray();
  registerIpc();
  startMonitor();

  if (app.dock) {
    app.dock.setIcon(createWindowIcon());
    app.dock.hide();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }
});

app.on('activate', () => {
  showWindow(activeModule);
});

app.on('window-all-closed', (event) => {
  event.preventDefault();
});
