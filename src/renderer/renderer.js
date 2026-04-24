const NETWORK_TABS = ['overview', 'tcpip', 'dns', 'proxy'];

const moduleButtons = Array.from(document.querySelectorAll('.module-button'));
const panels = Array.from(document.querySelectorAll('.panel'));
const networkTabButtons = Array.from(document.querySelectorAll('[data-network-tab]'));
const networkTabPanels = Array.from(document.querySelectorAll('[data-network-tab-panel]'));

const autoWifiToggle = document.querySelector('#autoWifiToggle');
const autoDisableProxiesOnNetworkSwitchToggle = document.querySelector('#autoDisableProxiesOnNetworkSwitchToggle');
const launchAtLoginToggle = document.querySelector('#launchAtLoginToggle');
const launchAtLoginHint = document.querySelector('#launchAtLoginHint');
const currentNetworkRefreshButton = document.querySelector('#currentNetworkRefreshButton');
const wifiRefreshButton = document.querySelector('#wifiRefreshButton');
const enableAllProxiesButton = document.querySelector('#enableAllProxiesButton');
const disableAllProxiesButton = document.querySelector('#disableAllProxiesButton');

const ethernetStatus = document.querySelector('#ethernetStatus');
const wifiStatus = document.querySelector('#wifiStatus');
const wifiDevice = document.querySelector('#wifiDevice');
const lastUpdated = document.querySelector('#lastUpdated');
const message = document.querySelector('#message');
const menuBarPreview = document.querySelector('#menuBarPreview');

const currentNetworkService = document.querySelector('#currentNetworkService');
const currentNetworkStatus = document.querySelector('#currentNetworkStatus');
const currentNetworkType = document.querySelector('#currentNetworkType');
const currentNetworkDevice = document.querySelector('#currentNetworkDevice');
const currentNetworkPort = document.querySelector('#currentNetworkPort');
const currentNetworkUpdatedAt = document.querySelector('#currentNetworkUpdatedAt');

const overviewIpAddress = document.querySelector('#overviewIpAddress');
const overviewGateway = document.querySelector('#overviewGateway');
const overviewDnsSummary = document.querySelector('#overviewDnsSummary');
const overviewProxySummary = document.querySelector('#overviewProxySummary');

const tcpipIpv4Config = document.querySelector('#tcpipIpv4Config');
const tcpipIpAddress = document.querySelector('#tcpipIpAddress');
const tcpipSubnetMask = document.querySelector('#tcpipSubnetMask');
const tcpipRouter = document.querySelector('#tcpipRouter');
const tcpipIpv6Config = document.querySelector('#tcpipIpv6Config');
const tcpipEthernetAddress = document.querySelector('#tcpipEthernetAddress');

const dnsServers = document.querySelector('#dnsServers');
const dnsSearchDomains = document.querySelector('#dnsSearchDomains');
const dnsSource = document.querySelector('#dnsSource');
const dnsEffectiveServers = document.querySelector('#dnsEffectiveServers');

const proxyMetaNodes = {
  http: document.querySelector('#httpProxyMeta'),
  https: document.querySelector('#httpsProxyMeta'),
  socks: document.querySelector('#socksProxyMeta'),
};

const proxyStatusNodes = {
  http: document.querySelector('#httpProxyStatus'),
  https: document.querySelector('#httpsProxyStatus'),
  socks: document.querySelector('#socksProxyStatus'),
};

const proxyToggles = {
  http: document.querySelector('#httpProxyToggle'),
  https: document.querySelector('#httpsProxyToggle'),
  socks: document.querySelector('#socksProxyToggle'),
};

const aboutAppName = document.querySelector('#aboutAppName');
const aboutVersion = document.querySelector('#aboutVersion');
const aboutByline = document.querySelector('#aboutByline');
const aboutVersionNotes = document.querySelector('#aboutVersionNotes');

let lastState = null;
let isBusy = false;

function normalizeNetworkTab(tabId) {
  return NETWORK_TABS.includes(tabId) ? tabId : 'overview';
}

function formatDate(iso) {
  if (!iso) {
    return '暂无';
  }

  return new Date(iso).toLocaleString('zh-CN', {
    hour12: false,
  });
}

function formatValue(value, fallback = '未检测到') {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return String(value);
}

function formatList(values, fallback = '未检测到') {
  return values && values.length > 0 ? values.join('\n') : fallback;
}

function getEmptyCurrentNetwork() {
  return {
    serviceName: null,
    hardwarePort: null,
    device: null,
    type: null,
    connected: false,
    gateway: null,
    tcpip: {},
    dns: {
      servers: [],
      searchDomains: [],
      effectiveServers: [],
      source: 'unknown',
    },
    proxies: {
      http: { label: 'HTTP', configured: false, enabled: false, server: null, port: null, authenticated: false },
      https: { label: 'HTTPS', configured: false, enabled: false, server: null, port: null, authenticated: false },
      socks: { label: 'SOCKS', configured: false, enabled: false, server: null, port: null, authenticated: false },
    },
  };
}

function buildStatusIconDescription(status) {
  if (status.error) {
    return '异常图标';
  }

  if (status.ethernetConnected) {
    return '有线连接图标';
  }

  if (status.wifiPower) {
    return 'Wi‑Fi 开启图标';
  }

  return '空闲图标';
}

function renderActiveModule(activeModule) {
  moduleButtons.forEach((button) => {
    button.classList.toggle('active', button.dataset.module === activeModule);
  });

  panels.forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.panel === activeModule);
  });
}

function renderActiveNetworkTab(activeTab) {
  const tab = normalizeNetworkTab(activeTab);

  networkTabButtons.forEach((button) => {
    button.classList.toggle('active', button.dataset.networkTab === tab);
  });

  networkTabPanels.forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.networkTabPanel === tab);
  });
}

function renderVersionNotes(notes) {
  aboutVersionNotes.replaceChildren();

  notes.forEach((note) => {
    const item = document.createElement('li');
    item.textContent = note;
    aboutVersionNotes.appendChild(item);
  });
}

function formatDnsSource(source) {
  if (source === 'manual') {
    return '手动配置';
  }

  if (source === 'system') {
    return '未手动配置，当前显示系统生效 DNS';
  }

  return '未检测到';
}

function formatOverviewDnsSummary(dns) {
  const serverCount = dns.servers?.length ?? 0;
  const searchDomainCount = dns.searchDomains?.length ?? 0;

  if (serverCount === 0 && searchDomainCount === 0) {
    return '未检测到';
  }

  return `${serverCount} 个 DNS / ${searchDomainCount} 个搜索域`;
}

function formatProxyMeta(proxy) {
  if (!proxy?.configured) {
    return '未配置';
  }

  return `${proxy.server}:${proxy.port}`;
}

function formatProxyStatus(proxy) {
  if (!proxy?.configured) {
    return '当前网络未配置该代理地址';
  }

  return proxy.enabled
    ? proxy.authenticated ? '已开启，需要认证' : '已开启'
    : '已关闭';
}

function formatOverviewProxySummary(proxies) {
  const items = Object.values(proxies || {});
  const configured = items.filter((item) => item.configured);
  const enabled = configured.filter((item) => item.enabled);

  if (configured.length === 0) {
    return '未配置代理';
  }

  return `已开启 ${enabled.length} / ${configured.length}`;
}

function renderCurrentNetwork(currentNetwork, lastUpdatedAt) {
  const network = currentNetwork || getEmptyCurrentNetwork();
  const dns = network.dns || getEmptyCurrentNetwork().dns;
  const tcpip = network.tcpip || {};
  const proxies = network.proxies || getEmptyCurrentNetwork().proxies;

  currentNetworkService.textContent = formatValue(network.serviceName);
  currentNetworkStatus.textContent = network.serviceName ? (network.connected ? '已连接' : '未连接') : '未检测到';
  currentNetworkType.textContent = formatValue(network.type);
  currentNetworkDevice.textContent = formatValue(network.device);
  currentNetworkPort.textContent = formatValue(network.hardwarePort);
  currentNetworkUpdatedAt.textContent = formatDate(lastUpdatedAt);

  overviewIpAddress.textContent = formatValue(tcpip.ipAddress);
  overviewGateway.textContent = formatValue(network.gateway || tcpip.router);
  overviewDnsSummary.textContent = formatOverviewDnsSummary(dns);
  overviewProxySummary.textContent = formatOverviewProxySummary(proxies);

  tcpipIpv4Config.textContent = formatValue(tcpip.ipv4Config);
  tcpipIpAddress.textContent = formatValue(tcpip.ipAddress);
  tcpipSubnetMask.textContent = formatValue(tcpip.subnetMask);
  tcpipRouter.textContent = formatValue(tcpip.router);
  tcpipIpv6Config.textContent = formatValue(tcpip.ipv6Config);
  tcpipEthernetAddress.textContent = formatValue(tcpip.ethernetAddress);

  dnsServers.textContent = formatList(dns.servers);
  dnsSearchDomains.textContent = formatList(dns.searchDomains, '未设置');
  dnsSource.textContent = formatDnsSource(dns.source);
  dnsEffectiveServers.textContent = formatList(dns.effectiveServers);

  Object.entries(proxyToggles).forEach(([protocol, toggle]) => {
    const proxy = proxies[protocol] || {};
    proxyMetaNodes[protocol].textContent = formatProxyMeta(proxy);
    proxyStatusNodes[protocol].textContent = formatProxyStatus(proxy);
    toggle.checked = Boolean(proxy.enabled);
  });
}

function updateControlDisabledState() {
  currentNetworkRefreshButton.disabled = isBusy;
  wifiRefreshButton.disabled = isBusy;
  autoWifiToggle.disabled = isBusy;
  autoDisableProxiesOnNetworkSwitchToggle.disabled = isBusy;
  launchAtLoginToggle.disabled = isBusy || !lastState?.capabilities?.loginItemSupported;

  const proxies = lastState?.status?.currentNetwork?.proxies || getEmptyCurrentNetwork().proxies;
  const anyConfiguredProxy = Object.values(proxies).some((proxy) => proxy.configured);

  Object.entries(proxyToggles).forEach(([protocol, toggle]) => {
    toggle.disabled = isBusy || !proxies[protocol]?.configured;
  });

  enableAllProxiesButton.disabled = isBusy || !anyConfiguredProxy;
  disableAllProxiesButton.disabled = isBusy || !anyConfiguredProxy;
}

function render(state) {
  lastState = state;
  autoWifiToggle.checked = Boolean(state.settings.autoWifiByEthernet);
  autoDisableProxiesOnNetworkSwitchToggle.checked = Boolean(state.settings.autoDisableProxiesOnNetworkSwitch);
  launchAtLoginToggle.checked = Boolean(state.settings.launchAtLogin);

  ethernetStatus.textContent = state.status.ethernetConnected ? '已连接' : '未连接';
  wifiStatus.textContent = state.status.wifiPower === null ? '未知' : state.status.wifiPower ? '已开启' : '已关闭';
  wifiDevice.textContent = state.status.wifiDevice || '未找到';
  lastUpdated.textContent = formatDate(state.status.lastUpdatedAt);
  message.textContent = state.status.message || '已就绪';
  menuBarPreview.textContent = buildStatusIconDescription(state.status);

  renderCurrentNetwork(state.status.currentNetwork, state.status.lastUpdatedAt);
  renderActiveNetworkTab(state.settings.selectedNetworkTab);

  aboutAppName.textContent = state.appInfo.name;
  aboutVersion.textContent = `v${state.appInfo.version}`;
  aboutByline.textContent = state.appInfo.byline;
  renderVersionNotes(state.appInfo.versionNotes || []);

  launchAtLoginHint.textContent = state.capabilities.loginItemSupported
    ? '登录 macOS 后自动启动 MyMac，并常驻在右上角状态栏。'
    : '当前是开发态运行，macOS 登录启动需要打包成 .app 后才可实际生效。';

  renderActiveModule(state.ui.activeModule);
  updateControlDisabledState();
}

async function withBusyAction(action) {
  isBusy = true;
  updateControlDisabledState();

  try {
    await action();
  } finally {
    isBusy = false;
    updateControlDisabledState();
  }
}

async function bootstrap() {
  render(await window.myMacApi.getState());

  window.myMacApi.onStateUpdated((state) => {
    render(state);
  });
}

moduleButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    render(await window.myMacApi.setActiveModule(button.dataset.module));
  });
});

networkTabButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    render(await window.myMacApi.setNetworkTab(button.dataset.networkTab));
  });
});

autoWifiToggle.addEventListener('change', async (event) => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setAutoWifiByEthernet(event.target.checked));
  });
});

autoDisableProxiesOnNetworkSwitchToggle.addEventListener('change', async (event) => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setAutoDisableProxiesOnNetworkSwitch(event.target.checked));
  });
});

launchAtLoginToggle.addEventListener('change', async (event) => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setLaunchAtLogin(event.target.checked));
  });
});

currentNetworkRefreshButton.addEventListener('click', async () => {
  await withBusyAction(async () => {
    render(await window.myMacApi.runDetectNow());
  });
});

wifiRefreshButton.addEventListener('click', async () => {
  await withBusyAction(async () => {
    render(await window.myMacApi.runDetectNow());
  });
});

enableAllProxiesButton.addEventListener('click', async () => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setCurrentNetworkProxiesEnabled(true));
  });
});

disableAllProxiesButton.addEventListener('click', async () => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setCurrentNetworkProxiesEnabled(false));
  });
});

Object.entries(proxyToggles).forEach(([protocol, toggle]) => {
  toggle.addEventListener('change', async (event) => {
    await withBusyAction(async () => {
      render(await window.myMacApi.setCurrentNetworkProxyState(protocol, event.target.checked));
    });
  });
});

bootstrap();
