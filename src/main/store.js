const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

// 应用的默认设置。
// 新增配置项时，优先补在这里，便于首次启动和旧配置升级时自动补齐默认值。
const defaultSettings = {
  autoWifiByEthernet: true,
  autoDisableProxiesOnNetworkSwitch: false,
  launchAtLogin: false,
  selectedModule: 'current-network',
  selectedNetworkTab: 'overview',
};

// Electron 会为每个应用分配独立的 userData 目录，适合保存轻量本地配置。
function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// 写文件前确保目录存在，避免首次启动时因为目录不存在而报错。
function ensureDirectory(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

// 读取本地设置。
// 如果设置文件不存在或内容损坏，则回退到默认配置，并重新写入一份干净的配置文件。
function readSettings() {
  const settingsPath = getSettingsPath();

  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    ensureDirectory(settingsPath);
    fs.writeFileSync(settingsPath, JSON.stringify(defaultSettings, null, 2), 'utf8');
    return { ...defaultSettings };
  }
}

// 写入设置时始终与默认值合并，确保旧版本配置文件也能自动补齐新字段。
function writeSettings(nextSettings) {
  const settingsPath = getSettingsPath();
  const settings = { ...defaultSettings, ...nextSettings };

  ensureDirectory(settingsPath);
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');

  return settings;
}

module.exports = {
  defaultSettings,
  readSettings,
  writeSettings,
};
