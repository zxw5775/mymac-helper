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

const PROXY_COMMANDS = {
  http: {
    label: 'HTTP',
    get: '-getwebproxy',
    setState: '-setwebproxystate',
  },
  https: {
    label: 'HTTPS',
    get: '-getsecurewebproxy',
    setState: '-setsecurewebproxystate',
  },
  socks: {
    label: 'SOCKS',
    get: '-getsocksfirewallproxy',
    setState: '-setsocksfirewallproxystate',
  },
};

function createEmptyProxy(protocol) {
  return {
    protocol,
    label: PROXY_COMMANDS[protocol].label,
    enabled: false,
    server: null,
    port: null,
    authenticated: false,
    configured: false,
  };
}

function createEmptyCurrentNetwork() {
  return {
    serviceName: null,
    hardwarePort: null,
    device: null,
    type: null,
    connected: false,
    gateway: null,
    tcpip: {
      ipv4Config: null,
      ipAddress: null,
      subnetMask: null,
      router: null,
      clientId: null,
      ipv6Config: null,
      ipv6Address: null,
      ipv6Router: null,
      ethernetAddress: null,
    },
    dns: {
      servers: [],
      searchDomains: [],
      manualServers: [],
      manualSearchDomains: [],
      effectiveServers: [],
      effectiveSearchDomains: [],
      source: 'unknown',
    },
    proxies: {
      http: createEmptyProxy('http'),
      https: createEmptyProxy('https'),
      socks: createEmptyProxy('socks'),
    },
  };
}

// 一个统一的命令执行入口，方便后面封装 macOS 网络查询命令。
async function run(command, args) {
  const { stdout } = await execFileAsync(command, args);
  return stdout.trim();
}

function normalizeValue(value) {
  if (value === undefined || value === null) {
    return null;
  }

  const normalized = String(value).trim();
  if (!normalized || /^(none|no|not configured)$/i.test(normalized)) {
    return null;
  }

  return normalized;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

// 解析 `networksetup -listnetworkserviceorder` 输出，提取服务名、硬件端口和设备名。
function parseNetworkServices(output) {
  return output
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      const serviceLine = lines.find((line) => /^\(/.test(line));

      if (!serviceLine) {
        return null;
      }

      const name = serviceLine.replace(/^\((?:\*|\d+)\)\s*/, '').trim();
      const disabled = /^\(\*\)/.test(serviceLine);
      const hardwarePort = normalizeValue(block.match(/Hardware Port: (.+?), Device:/)?.[1]);
      const device = normalizeValue(block.match(/Device: ([^)]+)/)?.[1]);

      if (!name) {
        return null;
      }

      return {
        name,
        hardwarePort,
        device,
        disabled,
      };
    })
    .filter(Boolean);
}

function parseDefaultRoute(output) {
  return {
    gateway: normalizeValue(output.match(/gateway: (.+)/)?.[1]),
    device: normalizeValue(output.match(/interface: (.+)/)?.[1]),
  };
}

function parseNetworkInfo(output) {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const getValue = (label) => normalizeValue(lines.find((line) => line.startsWith(`${label}:`))?.split(':').slice(1).join(':'));

  return {
    ipv4Config: normalizeValue(lines[0]),
    ipAddress: getValue('IP address'),
    subnetMask: getValue('Subnet mask'),
    router: getValue('Router'),
    clientId: getValue('Client ID'),
    ipv6Config: getValue('IPv6'),
    ipv6Address: getValue('IPv6 IP address'),
    ipv6Router: getValue('IPv6 Router'),
    ethernetAddress: getValue('Ethernet Address'),
  };
}

function parseListOutput(output, emptyPattern) {
  if (!output || emptyPattern.test(output)) {
    return [];
  }

  return output
    .split('\n')
    .map((line) => normalizeValue(line))
    .filter(Boolean);
}

function parseProxyInfo(output, protocol) {
  const enabledText = normalizeValue(output.match(/Enabled: (.+)/)?.[1]);
  const server = normalizeValue(output.match(/Server: (.+)/)?.[1]);
  const port = normalizeValue(output.match(/Port: (.+)/)?.[1]);
  const authenticatedText = normalizeValue(output.match(/Authenticated Proxy Enabled: (.+)/)?.[1]);

  return {
    protocol,
    label: PROXY_COMMANDS[protocol].label,
    enabled: /^yes$/i.test(enabledText),
    server,
    port,
    authenticated: authenticatedText === '1' || /^yes$/i.test(authenticatedText),
    configured: Boolean(server && port),
  };
}

function parseScopedDns(output, device) {
  if (!device) {
    return {
      servers: [],
      searchDomains: [],
    };
  }

  const devicePattern = new RegExp(`\\(${escapeRegExp(device)}\\)`);
  const blocks = output
    .split(/\n(?=resolver #\d+)/)
    .map((block) => block.trim())
    .filter((block) => block.startsWith('resolver #') && devicePattern.test(block));

  const servers = unique(
    blocks.flatMap((block) => [...block.matchAll(/nameserver\[\d+\] : (.+)/g)].map((match) => normalizeValue(match[1])))
  );
  const searchDomains = unique(
    blocks.flatMap((block) => [...block.matchAll(/search domain\[\d+\] : (.+)/g)].map((match) => normalizeValue(match[1])))
  );

  return {
    servers,
    searchDomains,
  };
}

// 拉取系统识别到的全部网络硬件端口。
async function getHardwarePorts() {
  const output = await run('networksetup', ['-listallhardwareports']);
  return parseHardwarePorts(output);
}

async function getNetworkServices() {
  const output = await run('networksetup', ['-listnetworkserviceorder']);
  return parseNetworkServices(output);
}

async function getDefaultRoute() {
  try {
    const output = await run('route', ['-n', 'get', 'default']);
    return parseDefaultRoute(output);
  } catch {
    return {
      gateway: null,
      device: null,
    };
  }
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

function inferNetworkType(service) {
  const source = `${service?.hardwarePort ?? ''} ${service?.name ?? ''}`;
  return /wi-?fi/i.test(source) ? '无线网络' : '有线网络';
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

async function findFirstActiveService(services) {
  for (const service of services) {
    if (!service.device || service.disabled) {
      continue;
    }

    try {
      if (await isInterfaceActive(service.device)) {
        return service;
      }
    } catch {
      continue;
    }
  }

  return null;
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

async function getTcpipConfig(serviceName) {
  if (!serviceName) {
    return createEmptyCurrentNetwork().tcpip;
  }

  const output = await run('networksetup', ['-getinfo', serviceName]);
  return parseNetworkInfo(output);
}

async function getDnsConfig(serviceName, device) {
  if (!serviceName) {
    return createEmptyCurrentNetwork().dns;
  }

  const [dnsServersOutput, searchDomainsOutput, scopedDnsOutput] = await Promise.all([
    run('networksetup', ['-getdnsservers', serviceName]).catch(() => ''),
    run('networksetup', ['-getsearchdomains', serviceName]).catch(() => ''),
    run('scutil', ['--dns']).catch(() => ''),
  ]);

  const manualServers = parseListOutput(dnsServersOutput, /There aren't any DNS Servers set/i);
  const manualSearchDomains = parseListOutput(searchDomainsOutput, /There aren't any Search Domains set/i);
  const scopedDns = parseScopedDns(scopedDnsOutput, device);
  const source = manualServers.length > 0 || manualSearchDomains.length > 0
    ? 'manual'
    : scopedDns.servers.length > 0 || scopedDns.searchDomains.length > 0
      ? 'system'
      : 'unknown';

  return {
    servers: manualServers.length > 0 ? manualServers : scopedDns.servers,
    searchDomains: manualSearchDomains.length > 0 ? manualSearchDomains : scopedDns.searchDomains,
    manualServers,
    manualSearchDomains,
    effectiveServers: scopedDns.servers,
    effectiveSearchDomains: scopedDns.searchDomains,
    source,
  };
}

async function getProxiesConfig(serviceName) {
  if (!serviceName) {
    return createEmptyCurrentNetwork().proxies;
  }

  const entries = await Promise.all(
    Object.keys(PROXY_COMMANDS).map(async (protocol) => {
      try {
        const output = await run('networksetup', [PROXY_COMMANDS[protocol].get, serviceName]);
        return [protocol, parseProxyInfo(output, protocol)];
      } catch {
        return [protocol, createEmptyProxy(protocol)];
      }
    })
  );

  return Object.fromEntries(entries);
}

async function resolveCurrentNetworkService() {
  const [defaultRoute, services] = await Promise.all([
    getDefaultRoute(),
    getNetworkServices(),
  ]);

  if (defaultRoute.device) {
    const matchedService = services.find((service) => service.device === defaultRoute.device);
    if (matchedService) {
      return {
        service: matchedService,
        gateway: defaultRoute.gateway,
      };
    }
  }

  const fallbackService = await findFirstActiveService(services);
  return {
    service: fallbackService,
    gateway: defaultRoute.gateway,
  };
}

async function getCurrentNetworkDetails() {
  const resolved = await resolveCurrentNetworkService();
  const empty = createEmptyCurrentNetwork();

  if (!resolved.service?.device) {
    return empty;
  }

  const { service, gateway } = resolved;
  const [connected, tcpip, dns, proxies] = await Promise.all([
    isInterfaceActive(service.device).catch(() => false),
    getTcpipConfig(service.name),
    getDnsConfig(service.name, service.device),
    getProxiesConfig(service.name),
  ]);

  return {
    serviceName: service.name,
    hardwarePort: service.hardwarePort,
    device: service.device,
    type: inferNetworkType(service),
    connected,
    gateway: gateway ?? tcpip.router ?? null,
    tcpip,
    dns,
    proxies,
  };
}

async function setCurrentNetworkProxyState(protocol, enabled) {
  if (!PROXY_COMMANDS[protocol]) {
    throw new Error('不支持的代理类型');
  }

  const currentNetwork = await getCurrentNetworkDetails();
  if (!currentNetwork.serviceName) {
    throw new Error('未检测到当前网络服务');
  }

  const proxy = currentNetwork.proxies[protocol];
  if (!proxy) {
    throw new Error('未找到代理配置');
  }

  if (enabled && !proxy.configured) {
    throw new Error(`当前网络未配置 ${proxy.label} 代理地址`);
  }

  await run('networksetup', [
    PROXY_COMMANDS[protocol].setState,
    currentNetwork.serviceName,
    enabled ? 'on' : 'off',
  ]);

  return evaluateNetworkState();
}

async function setCurrentNetworkProxyStates(enabled, options = {}) {
  const { allowNoConfigured = false } = options;
  const currentNetwork = await getCurrentNetworkDetails();
  if (!currentNetwork.serviceName) {
    throw new Error('未检测到当前网络服务');
  }

  const protocols = Object.keys(currentNetwork.proxies).filter((protocol) => {
    const proxy = currentNetwork.proxies[protocol];
    return proxy?.configured;
  });

  if (protocols.length === 0) {
    if (allowNoConfigured) {
      return evaluateNetworkState();
    }

    throw new Error('当前网络没有可切换的代理配置');
  }

  await Promise.all(
    protocols.map((protocol) =>
      run('networksetup', [
        PROXY_COMMANDS[protocol].setState,
        currentNetwork.serviceName,
        enabled ? 'on' : 'off',
      ])
    )
  );

  return evaluateNetworkState();
}

// 读取当前网络状态，但不修改系统设置。
async function evaluateNetworkState() {
  const [wifiDevice, ethernetConnected, currentNetwork] = await Promise.all([
    getWifiDevice(),
    isEthernetConnected(),
    getCurrentNetworkDetails(),
  ]);

  const wifiPower = await getWifiPower(wifiDevice);

  return {
    wifiDevice,
    wifiPower,
    ethernetConnected,
    currentNetwork,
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
  createEmptyCurrentNetwork,
  evaluateNetworkState,
  setCurrentNetworkProxyState,
  setCurrentNetworkProxyStates,
  syncWifiWithEthernet,
};
