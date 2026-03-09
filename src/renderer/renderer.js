const moduleButtons = Array.from(document.querySelectorAll('.module-button'));
const panels = Array.from(document.querySelectorAll('.panel'));
const autoWifiToggle = document.querySelector('#autoWifiToggle');
const launchAtLoginToggle = document.querySelector('#launchAtLoginToggle');
const launchAtLoginHint = document.querySelector('#launchAtLoginHint');
const refreshButton = document.querySelector('#refreshButton');
const ethernetStatus = document.querySelector('#ethernetStatus');
const wifiStatus = document.querySelector('#wifiStatus');
const wifiDevice = document.querySelector('#wifiDevice');
const lastUpdated = document.querySelector('#lastUpdated');
const message = document.querySelector('#message');
const menuBarPreview = document.querySelector('#menuBarPreview');
const aboutAppName = document.querySelector('#aboutAppName');
const aboutVersion = document.querySelector('#aboutVersion');
const aboutByline = document.querySelector('#aboutByline');
const aboutVersionNotes = document.querySelector('#aboutVersionNotes');

let lastState = null;

function formatDate(iso) {
  if (!iso) {
    return '暂无';
  }

  return new Date(iso).toLocaleString('zh-CN', {
    hour12: false,
  });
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

function renderVersionNotes(notes) {
  aboutVersionNotes.replaceChildren();

  notes.forEach((note) => {
    const item = document.createElement('li');
    item.textContent = note;
    aboutVersionNotes.appendChild(item);
  });
}

function syncControlAvailability(isBusy) {
  refreshButton.disabled = isBusy;
  autoWifiToggle.disabled = isBusy;
  launchAtLoginToggle.disabled = isBusy || !lastState?.capabilities?.loginItemSupported;
}

function render(state) {
  lastState = state;
  autoWifiToggle.checked = Boolean(state.settings.autoWifiByEthernet);
  launchAtLoginToggle.checked = Boolean(state.settings.launchAtLogin);
  ethernetStatus.textContent = state.status.ethernetConnected ? '已连接' : '未连接';
  wifiStatus.textContent = state.status.wifiPower === null ? '未知' : state.status.wifiPower ? '已开启' : '已关闭';
  wifiDevice.textContent = state.status.wifiDevice || '未找到';
  lastUpdated.textContent = formatDate(state.status.lastUpdatedAt);
  message.textContent = state.status.message || '已就绪';
  menuBarPreview.textContent = buildStatusIconDescription(state.status);
  aboutAppName.textContent = state.appInfo.name;
  aboutVersion.textContent = `v${state.appInfo.version}`;
  aboutByline.textContent = state.appInfo.byline;
  renderVersionNotes(state.appInfo.versionNotes || []);
  launchAtLoginHint.textContent = state.capabilities.loginItemSupported
    ? '登录 macOS 后自动启动 MyMac，并常驻在右上角状态栏。'
    : '当前是开发态运行，macOS 登录启动需要打包成 .app 后才可实际生效。';
  renderActiveModule(state.ui.activeModule);
  syncControlAvailability(false);
}

async function withBusyAction(action) {
  syncControlAvailability(true);

  try {
    await action();
  } finally {
    syncControlAvailability(false);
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

autoWifiToggle.addEventListener('change', async (event) => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setAutoWifiByEthernet(event.target.checked));
  });
});

launchAtLoginToggle.addEventListener('change', async (event) => {
  await withBusyAction(async () => {
    render(await window.myMacApi.setLaunchAtLogin(event.target.checked));
  });
});

refreshButton.addEventListener('click', async () => {
  await withBusyAction(async () => {
    render(await window.myMacApi.runDetectNow());
  });
});

bootstrap();
