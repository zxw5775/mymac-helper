const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

// 这些端口名称大概率不是“有线网口”，因此在兜底识别时需要排除。
const EXCLUDED_PORT_PATTERNS = [
  /wi-?fi/i,
  /bluetooth/i,
  /bridge/i,
  /thunderbolt bridge/i,
  /iphone/i,
  /ipad/i,
  /firewire/i,
  /vlan/i,
  /vpn/i,
];

// 这些名称通常就是有线网络适配器，优先按名称直接识别。
const PREFERRED_WIRED_PATTERNS = [
  /ethernet/i,
  /\blan\b/i,
  /thunderbolt.*ethernet/i,
  /usb.*ethernet/i,
  /usb.*lan/i,
  /rj-?45/i,
  /10\/100/i,
  /10g/i,
  /gbe/i,
];

// 一个统一的命令执行入口，方便后面封装 macOS 网络查询命令。
async function run(command, args) {
  const { stdout } = await execFileAsync(command, args);
  return stdout.trim();
}

// 解析 `networksetup -listallhardwareports` 输出，提取硬件端口名称和设备名。
function parseHardwarePorts(output) {
  return output
    .split(/\n\s*\n/)
    .map((block) => {
      const hardwarePort = block.match(/Hardware Port: (.+)/)?.[1]?.trim();
      const device = block.match(/Device: (.+)/)?.[1]?.trim();

      if (!hardwarePort || !device) {
        return null;
      }

      return { hardwarePort, device };
    })
    .filter(Boolean);
}

// 拉取系统识别到的全部网络硬件端口。
async function getHardwarePorts() {
  const output = await run('networksetup', ['-listallhardwareports']);
  return parseHardwarePorts(output);
}

// 查找 Wi‑Fi 对应的底层设备名，例如 en0 / en1。
async function getWifiDevice() {
  const ports = await getHardwarePorts();
  const wifiPort = ports.find((port) => /wi-?fi/i.test(port.hardwarePort));
  return wifiPort?.device ?? null;
}

function isExcludedPort(portName) {
  return EXCLUDED_PORT_PATTERNS.some((pattern) => pattern.test(portName));
}

function isPreferredWiredPort(portName) {
  return PREFERRED_WIRED_PATTERNS.some((pattern) => pattern.test(portName));
}

// 当端口名称不够明确时，再通过 `ifconfig` 的输出做一次“像不像物理网口”的判断。
async function isLikelyPhysicalWiredInterface(device) {
  try {
    const output = await run('ifconfig', [device]);
    return /media:/i.test(output) && /status:/i.test(output) && !/type: bridge/i.test(output);
  } catch {
    return false;
  }
}

// 找出全部可能的有线网卡设备。
// 逻辑分两层：
// 1. 优先根据常见名字直接识别；
// 2. 如果名字不可靠，再对剩余端口做一次 ifconfig 级别的兜底识别。
async function getEthernetDevices() {
  const ports = await getHardwarePorts();
  const preferred = ports.filter((port) => isPreferredWiredPort(port.hardwarePort));

  if (preferred.length > 0) {
    return preferred.map((port) => port.device);
  }

  const fallbackCandidates = ports.filter((port) => !isExcludedPort(port.hardwarePort));
  const resolved = [];

  for (const port of fallbackCandidates) {
    if (await isLikelyPhysicalWiredInterface(port.device)) {
      resolved.push(port.device);
    }
  }

  return resolved;
}

// 判断某个网卡当前是否处于 active 状态。
// 对有线网卡来说，通常 active 可以近似理解为“已插线并成功建立链路”。
async function isInterfaceActive(device) {
  const output = await run('ifconfig', [device]);
  return /status: active/i.test(output);
}

// 只要任意一个有线网卡处于 active，就认为当前机器已经接入网线。
async function isEthernetConnected() {
  const devices = await getEthernetDevices();

  for (const device of devices) {
    try {
      if (await isInterfaceActive(device)) {
        return true;
      }
    } catch {
      continue;
    }
  }

  return false;
}

// 读取当前 Wi‑Fi 电源状态。
async function getWifiPower(wifiDevice) {
  if (!wifiDevice) {
    return null;
  }

  const output = await run('networksetup', ['-getairportpower', wifiDevice]);
  if (/\bOn\b/i.test(output)) {
    return true;
  }
  if (/\bOff\b/i.test(output)) {
    return false;
  }
  return null;
}

// 开关 Wi‑Fi 电源。
async function setWifiPower(wifiDevice, enabled) {
  if (!wifiDevice) {
    throw new Error('未找到 Wi‑Fi 设备');
  }

  await run('networksetup', ['-setairportpower', wifiDevice, enabled ? 'on' : 'off']);
}

// 读取当前网络状态，但不修改系统设置。
async function evaluateNetworkState() {
  const [wifiDevice, ethernetConnected] = await Promise.all([
    getWifiDevice(),
    isEthernetConnected(),
  ]);

  const wifiPower = await getWifiPower(wifiDevice);

  return {
    wifiDevice,
    wifiPower,
    ethernetConnected,
  };
}

// 根据当前是否接入网线，计算 Wi‑Fi 目标状态，并在必要时执行切换。
// 规则很简单：
// - 插了网线 => Wi‑Fi 应关闭
// - 没插网线 => Wi‑Fi 应开启
async function syncWifiWithEthernet() {
  const state = await evaluateNetworkState();

  if (!state.wifiDevice || state.wifiPower === null) {
    return {
      ...state,
      changed: false,
      desiredWifiPower: null,
    };
  }

  const desiredWifiPower = !state.ethernetConnected;
  const changed = state.wifiPower !== desiredWifiPower;

  if (changed) {
    await setWifiPower(state.wifiDevice, desiredWifiPower);
  }

  return {
    ...state,
    wifiPower: desiredWifiPower,
    desiredWifiPower,
    changed,
  };
}

module.exports = {
  evaluateNetworkState,
  syncWifiWithEthernet,
};
