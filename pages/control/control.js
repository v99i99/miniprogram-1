import {
  loadDevices,
  loadControlButtons,
  loadHomeActionButtons,
  loadSettings,
  setCurrentDevice,
  saveSettings,
} from '../../utils/storage';
import {
  connectDevice,
  disconnectDevice,
  getConnectionInfo,
  onBleEvent,
  onStatusChange,
  readConnectedRssi,
  sendAdminCommand,
  startScan,
  stopScan,
} from '../../utils/ble';

Page({
  data: {
    copy: {
      smartVehicle: '智能车辆',
      vehicleConnected: '车辆已连接',
      vehicleDisconnected: '未连接车辆',
      disconnect: '断开',
      connect: '连接',
      keylessTitle: '感应解锁',
      keylessSubtitle: '靠近车辆自动解锁设置',
      membersTitle: '用车人管理',
      membersSubtitle: '添加和管理亲友账号',
      vehicleManageTitle: '设备管理',
      vehicleManageSubtitle: '按钮、智慧钥匙和 OTA 管理',
      recentStatus: '最近状态',
      chooseDevice: '选择车辆设备',
      targetName: '目标名称：',
      switchDevice: '切换设备',
      currentDevice: '当前设备',
      refreshScan: '重新扫描',
      noDevices: '暂未发现匹配设备',
      arrow: '›',
    },    settings: loadSettings(),
    buttons: [],
    heroQuickButtons: [],
    moreActionButtons: [],
    devices: [],
    scanning: false,
    scanningText: '扫描已停止',
    showDevicePanel: false,
    hasNoDevices: true,
    connected: false,
    deviceName: '未连接设备',
    lastRssi: '--',
    selectedVehicle: null,
    savedDevices: [],
    vehicleTitle: loadSettings().vehicleName || '未添加设备',
    credentialModeText: loadSettings().password ? '本地管理员已配置' : '请到设备管理添加智慧钥匙',
    targetNameText: '未设置目标设备',
    commandLog: '等待操作',
    carSceneClass: 'car-scene locked',
    keylessStatusType: '',
    keylessStatusText: '未触发',
    showDeviceSwitch: false,
    activeCommandId: '',
  },

  onLoad(options = {}) {
    this.keylessSessionArmed = false;
    this.connectedForKeylessDetection = false;
    this.disconnectAutoLockCount = 0;
    this.autoUnlockAboveThresholdCount = 0;
    onStatusChange((status) => {
      this.setConnectionState(status.connected, status.deviceName || '未连接设备');
      if (!status.connected) {
        this.stopPresenceHeartbeat();
        this.handleKeylessDisconnect();
        this.connectedForKeylessDetection = false;
      } else {
        this.disconnectAutoLockCount = 0;
      }
    });
    onBleEvent((event) => {
      if (!event || event.type !== 'EVT') return;
      if (event.reqId === 'KEYLESS_READY') {
        const settings = this.data.settings || loadSettings();
        if (!settings.autoUnlockEnabled) return;
        this.connectedForKeylessDetection = true;
        this.autoUnlockAboveThresholdCount = 0;
        if (!this.keylessSessionArmed) {
          this.setData({ commandLog: '智慧钥匙已进入无感待命，等待信号达到阈值' });
        }
        return;
      }
      if (event.reqId === 'KEYLESS_AUTH_REQUEST') {
        this.handleKeylessAuthRequest(event);
        return;
      }
      if (event.reqId === 'KEYLESS_STATUS') {
        this.handleKeylessStatusEvent(event);
      }
    });
    this.applyInviteOptions(options);
  },

  onShow() {
    const settings = loadSettings();
    const connection = getConnectionInfo();
    this.setData({
      settings,
      savedDevices: loadDevices(),
      vehicleTitle: settings.vehicleName || '未添加设备',
      credentialModeText: this.getCredentialModeText(settings),
      targetNameText: settings.vehicleName || settings.targetDeviceMac || '未设置目标设备',
    });
    this.syncButtonGroups();
    this.setConnectionState(connection.connected, connection.deviceName || '未连接设备');
    if (connection.connected && this.keylessSessionArmed) this.startPresenceHeartbeat();
    this.autoConnectTargetDevice();
    this.startAutoConnectLoop();
  },

  onUnload() {
    stopScan();
    this.stopPresenceHeartbeat();
    this.stopRssiMonitor();
    this.stopAutoConnectLoop();
    clearTimeout(this.boundConnectTimer);
  },

  handleConnectTap() {
    if (this.data.connected) {
      wx.showModal({
        title: '断开设备',
        content: '当前已连接智慧钥匙设备，是否断开连接？',
        success: (res) => { if (res.confirm) disconnectDevice(); },
      });
      return;
    }
    this.connectBoundDevice();
  },

  goKeyless() { wx.navigateTo({ url: '/pages/keyless/keyless' }); },
  goMembers() { wx.navigateTo({ url: '/pages/members/members' }); },
  goVehicleSettings() { wx.navigateTo({ url: '/pages/vehicle-settings/vehicle-settings' }); },
  goLoginPage() { wx.switchTab({ url: '/pages/profile/profile' }); },
  noop() {},
  toggleCurrentDevicePanel() {
    this.setData({ showDeviceSwitch: !this.data.showDeviceSwitch, savedDevices: loadDevices() });
  },
  closeCurrentDevicePanel() { this.setData({ showDeviceSwitch: false }); },
  switchCurrentDevice(event) {
    const deviceId = event.currentTarget.dataset.deviceId;
    const next = setCurrentDevice(deviceId);
    if (!next) {
      wx.showToast({ title: '设备不存在', icon: 'none' });
      return;
    }
    this.setData({ showDeviceSwitch: false });
    this.refreshLocalVehicle('当前设备已切换');
    this.syncButtonGroups();
    wx.showToast({ title: '已切换设备', icon: 'success' });
  },

  openScanPanel() {
    const settings = loadSettings();
    if (!settings.targetDeviceMac) {
      wx.showToast({ title: '未添加设备，请先添加智慧钥匙', icon: 'none' });
      return;
    }
    this.setData({ devices: [], scanning: true, scanningText: '正在扫描...', showDevicePanel: false, hasNoDevices: true, commandLog: '正在连接已添加设备' });
    startScan({
      targetDeviceMac: settings.targetDeviceMac,
      onFound: (device) => this.connectMatchedDevice(device, '已连接已添加设备'),
    }).catch((error) => {
      wx.hideLoading();
      this.setData({ scanning: false, scanningText: '扫描已停止', commandLog: error.message });
      wx.showToast({ title: '蓝牙不可用', icon: 'none' });
    });
  },

  closeScanPanel() {
    stopScan();
    this.setData({ scanning: false, scanningText: '扫描已停止', showDevicePanel: false });
  },

  refreshScan() {
    stopScan().then(() => this.connectBoundDevice());
  },

  upsertDevice(device) {
    const devices = this.data.devices.slice();
    const index = devices.findIndex((item) => item.deviceId === device.deviceId);
    const next = { deviceId: device.deviceId, name: device.name || device.localName || '未知设备', rssi: typeof device.rssi === 'number' ? device.rssi : '--' };
    if (index >= 0) devices[index] = next;
    else devices.push(next);
    devices.sort((a, b) => Number(b.rssi || -999) - Number(a.rssi || -999));
    this.setData({ devices, hasNoDevices: devices.length === 0, lastRssi: this.data.connected ? this.data.lastRssi : next.rssi });
  },

  selectDevice(event) {
    const device = this.data.devices[event.currentTarget.dataset.index];
    if (!device) return;
    this.connectedForKeylessDetection = false;
    wx.showLoading({ title: '连接中' });
    connectDevice(device, this.data.settings)
      .then((connection) => {
        this.setData({ showDevicePanel: false, scanning: false, scanningText: '扫描已停止', commandLog: `已连接 ${connection.deviceName}` });
        this.setConnectionState(true, connection.deviceName);
        return true;
      })
      .then(() => wx.showToast({ title: '连接成功', icon: 'success' }))
      .catch((error) => {
        wx.showToast({ title: '连接失败', icon: 'none' });
        this.setData({ commandLog: error.message });
      })
      .finally(() => wx.hideLoading());
  },

  autoConnectTargetDevice() {
    if (this.data.connected || this.autoConnecting || this.autoUnlocking || this.data.showDevicePanel) return;
    const settings = loadSettings();
    if (!settings.targetDeviceMac || !settings.autoUnlockEnabled) return;
    this.autoConnecting = true;
    startScan({
      targetDeviceMac: settings.targetDeviceMac,
      onFound: (device) => {
        if (this.data.connected || this.autoUnlocking) return;
        this.connectMatchedDevice(device, '已自动连接目标设备，等待无感解锁', true);
      },
    }).catch((error) => this.setData({ commandLog: error.message })).finally(() => {
      setTimeout(() => { this.autoConnecting = false; }, 5000);
    });
  },

  connectBoundDevice() {
    const settings = loadSettings();
    if (!settings.targetDeviceMac) {
      wx.showToast({ title: '未添加设备，请先添加智慧钥匙', icon: 'none' });
      wx.navigateTo({ url: '/pages/vehicle-settings/vehicle-settings' });
      return;
    }
    wx.showLoading({ title: '连接中' });
    this.setData({ settings, commandLog: '正在连接已添加设备' });
    clearTimeout(this.boundConnectTimer);
    this.boundConnectTimer = setTimeout(() => {
      if (this.data.connected) return;
      wx.hideLoading();
      stopScan();
      this.setData({ scanning: false, scanningText: '扫描已停止', commandLog: '未找到已添加设备，请确认智慧钥匙已上电并在附近' });
    }, 13000);
    this.openScanPanel();
  },

  connectMatchedDevice(device, successLog, autoDetect = false) {
    if (this.connectingMatchedDevice) return;
    this.connectingMatchedDevice = true;
    stopScan();
    connectDevice(device, this.data.settings)
      .then((connection) => {
        clearTimeout(this.boundConnectTimer);
        wx.hideLoading();
        this.setData({ showDevicePanel: false, scanning: false, scanningText: '扫描已停止', commandLog: successLog || `已连接 ${connection.deviceName}` });
        this.setConnectionState(true, connection.deviceName);
        this.connectedForKeylessDetection = autoDetect;
        this.autoUnlockAboveThresholdCount = 0;
        return true;
      })
      .catch((error) => {
        clearTimeout(this.boundConnectTimer);
        wx.hideLoading();
        this.setData({ commandLog: `自动连接失败：${error.message}` });
      })
      .finally(() => { this.connectingMatchedDevice = false; });
  },

  tryAutoUnlock(device) {
    if (this.autoUnlocking || this.data.connected) return;
    this.autoUnlocking = true;
    connectDevice(device, this.data.settings)
      .then(() => this.syncDeviceTimeIfNeeded())
      .then(() => sendAdminCommand('无感解锁解锁', this.data.settings))
      .then((ack) => {
        this.keylessSessionArmed = true;
        this.connectedForKeylessDetection = false;
        this.autoLockBelowThresholdCount = 0;
        this.disconnectAutoLockCount = 0;
        this.autoUnlockAboveThresholdCount = 0;
        const result = this.getCommandResultText({ command: '无感解锁解锁' }, ack, true);
        this.applyVehicleStatePatch(Object.assign({ commandLog: `RSSI ${device.rssi}dBm，${result}` }, this.getVehicleStatePatch({ command: '开锁' })));
        this.setData({ showDevicePanel: false, scanning: false, scanningText: '扫描已停止' });
        stopScan();
        this.startPresenceHeartbeat();
      })
      .catch((error) => this.setData({ commandLog: `无感解锁失败：${error.message}` }))
      .finally(() => setTimeout(() => { this.autoUnlocking = false; }, 5000));
  },

  sendButtonCommand(event) {
    if (!this.hasAdminCredential()) {
      wx.showToast({ title: '未添加设备，请先到设备管理添加', icon: 'none' });
      return;
    }
    if (this.commandBusy) { wx.showToast({ title: '上一条指令执行中', icon: 'none' }); return; }
    const id = event.currentTarget.dataset.id;
    const allButtons = (this.data.heroQuickButtons || []).concat(this.data.moreActionButtons || []);
    const button = allButtons.find((item) => item.id === id);
    if (!button) return;
    const command = this.getInternalCommand(button);
    if (command === '关窗') {
      this.setData({ commandLog: '关窗当前为空壳按钮，智慧钥匙不执行动作' });
      wx.showToast({ title: '关窗暂未接入', icon: 'none' });
      return;
    }
    this.commandBusy = true;
    this.setData({ activeCommandId: id, commandLog: `正在执行：${button.displayName || button.name}` });
    Promise.resolve()
      .then(() => sendAdminCommand(command, this.data.settings, {
        onProgress: (ack) => {
          const progressText = ack.message === 'RUNNING'
            ? `正在执行：${button.displayName || button.name}`
            : `设备已接收：${button.displayName || button.name}`;
          this.setData({ commandLog: progressText });
        },
      }))
      .then((ack) => {
        this.updateKeylessSessionByManualCommand(command);
        const patch = this.getVehicleStatePatch(button);
        if (patch.carSceneClass) this.applyVehicleStatePatch(patch);
        const text = this.getCommandResultText(button, ack, true);
        this.setData({ commandLog: text });
        wx.showToast({ title: text, icon: 'success' });
      })
      .catch((error) => {
        const text = this.getCommandResultText(button, { message: error.message }, false);
        this.setData({ commandLog: text });
        wx.showToast({ title: text, icon: 'none' });
      })
      .finally(() => {
        this.commandBusy = false;
        this.setData({ activeCommandId: '' });
      });
  },

  applyInviteOptions(options = {}) {
    const token = `${options.token || ''}`.trim();
    if (!token) return;
    wx.navigateTo({ url: `/pages/temp-key/temp-key?token=${encodeURIComponent(token)}` });
  },

  refreshLocalVehicle(successLog) {
    const settings = loadSettings();
    this.setData({
      settings,
      savedDevices: loadDevices(),
      vehicleTitle: settings.vehicleName || '未添加设备',
      commandLog: successLog || '本地设备信息已刷新',
    });
    return Promise.resolve(settings);
  },

  onShareAppMessage() {
    return { title: '车辆控制小程序', path: '/pages/control/control' };
  },

  syncButtonGroups() {
    const fixed = loadControlButtons().filter((button) => button.builtIn);
    const custom = loadHomeActionButtons();
    this.setData({
      buttons: fixed.concat(custom),
      heroQuickButtons: fixed.map((button) => this.decorateHomeButton(button)),
      moreActionButtons: custom.map((button) => this.decorateHomeButton(button)),
    });
  },

  decorateHomeButton(button) {
    const iconKey = button.iconKey || button.id || 'debug';
    const icon = button.icon || button.fallbackIcon || '/assets/icons/debug.svg';
    return Object.assign({}, button, {
      displayName: button.name,
      icon,
      iconIsImage: /^https?:\/\//i.test(icon) || icon.indexOf('/') === 0,
      homeIconClass: `quick-icon icon-${iconKey}`,
    });
  },

  applyVehicleStatePatch(patch) {
    if (patch.carSceneClass === 'car-scene unlocked run-once') {
      this.setData(Object.assign({}, patch, { carSceneClass: 'car-scene unlocked' }));
      clearTimeout(this.carRunTimer);
      this.carRunTimer = setTimeout(() => this.setData({ carSceneClass: 'car-scene unlocked run-once' }), 30);
      return;
    }
    this.setData(patch);
  },

  syncDeviceTimeIfNeeded() {
    if (this.deviceTimeSynced) return Promise.resolve(true);
    this.deviceTimeSynced = true;
    return Promise.resolve(true);
  },

  issueAndSendLocalCommand(command) {
    return sendAdminCommand(command, this.data.settings);
  },

  startPresenceHeartbeat() {
    clearInterval(this.presenceTimer);
    if (!this.data.connected || !this.keylessSessionArmed) return;
    const settings = this.data.settings || loadSettings();
    this.presenceTimer = setInterval(() => {
      if (!this.data.connected || this.commandBusy || this.presenceBusy) return;
      this.presenceBusy = true;
      sendAdminCommand('PING', this.data.settings)
        .then((ack) => this.handlePresenceAck(ack))
        .catch((error) => this.setData({ commandLog: `心跳失败：${error.message}` }))
        .finally(() => { this.presenceBusy = false; });
    }, Math.max(2, Number(settings.keylessHeartbeatSeconds) || 3) * 1000);
  },

  stopPresenceHeartbeat() {
    clearInterval(this.presenceTimer);
    this.presenceTimer = null;
    this.presenceBusy = false;
  },

  startRssiMonitor() {
    clearInterval(this.rssiTimer);
    if (!this.data.connected) return;
    this.refreshConnectedRssi();
    this.rssiTimer = setInterval(() => this.refreshConnectedRssi(), 1000);
  },

  stopRssiMonitor() {
    clearInterval(this.rssiTimer);
    this.rssiTimer = null;
    this.rssiBusy = false;
    this.autoLockBelowThresholdCount = 0;
    this.autoUnlockAboveThresholdCount = 0;
  },

  refreshConnectedRssi() {
    if (!this.data.connected || this.rssiBusy) return;
    this.rssiBusy = true;
    readConnectedRssi()
      .then((rssi) => {
        this.setData({ lastRssi: rssi });
      })
      .catch(() => {})
      .finally(() => { this.rssiBusy = false; });
  },

  handlePresenceAck(ack = {}) {
    const status = this.parsePresenceMessage(ack.message);
    if (typeof status.rssi === 'number' && Number.isFinite(status.rssi)) {
      this.setData({ lastRssi: status.rssi });
    }
    if (status.session === 0) {
      this.keylessSessionArmed = false;
      this.stopPresenceHeartbeat();
    }
    if (status.stateText) {
      this.setData({ commandLog: status.stateText });
    }
  },

  parsePresenceMessage(message = '') {
    const raw = `${message || ''}`.trim();
    const result = { raw, rssi: null, session: null, power: null, unlocked: null, time: '', stateText: '' };
    if (!raw) return result;
    raw.split(',').forEach((item) => {
      const [key, ...rest] = item.split('=');
      const upperKey = `${key || ''}`.trim().toUpperCase();
      const value = rest.join('=').trim();
      if (upperKey === 'RSSI') result.rssi = Number(value);
      if (upperKey === 'SESSION') result.session = Number(value);
      if (upperKey === 'POWER') result.power = Number(value);
      if (upperKey === 'UNLOCKED') result.unlocked = Number(value);
      if (upperKey === 'TIME') result.time = value;
    });
    const state = [];
    if (typeof result.rssi === 'number' && Number.isFinite(result.rssi)) state.push(`信号 ${result.rssi}dBm`);
    if (result.session === 1) state.push('无感会话中');
    if (result.unlocked === 1) state.push('车辆已解锁');
    if (result.power === 1) state.push('钥匙已上电');
    if (result.time) state.push(result.time);
    result.stateText = state.join(' | ');
    return result;
  },

  handleKeylessDisconnect() {
    if (!this.keylessSessionArmed) return;
    this.disconnectAutoLockCount = (this.disconnectAutoLockCount || 0) + 1;
    this.setData({ commandLog: `无感会话已断开，等待智慧钥匙执行离车动作` });
  },

  updateKeylessSessionByManualCommand(command) {
    const text = `${command || ''}`.trim();
    if (text === '开锁') {
      this.keylessSessionArmed = false;
      this.connectedForKeylessDetection = false;
      this.disconnectAutoLockCount = 0;
      this.stopPresenceHeartbeat();
      return;
    }
    if (text === '锁车') {
      this.keylessSessionArmed = false;
      this.connectedForKeylessDetection = false;
      this.disconnectAutoLockCount = 0;
      this.stopPresenceHeartbeat();
    }
  },

  handleKeylessAuthRequest(event = {}) {
    const settings = this.data.settings || loadSettings();
    if (!settings.password || !this.data.connected || this.commandBusy) return;
    this.commandBusy = true;
    this.autoUnlocking = true;
    this.setData({ activeCommandId: 'unlock', commandLog: '智慧钥匙请求无感解锁授权，正在验证' });
    sendAdminCommand('无感解锁解锁', settings, {
      onProgress: (ack) => {
        const progressText = ack.message === 'RUNNING' ? '正在执行无感解锁' : '智慧钥匙已接收无感解锁授权';
        this.setData({ commandLog: progressText });
      },
    })
      .then((ack) => {
        this.keylessSessionArmed = true;
        this.connectedForKeylessDetection = false;
        this.disconnectAutoLockCount = 0;
        this.startPresenceHeartbeat();
        const patch = this.getVehicleStatePatch({ command: '开锁' });
        if (patch.carSceneClass) this.applyVehicleStatePatch(patch);
        const message = ack.message || '开锁成功';
        this.setData({ commandLog: `无感解锁已解锁：${message}`, keylessStatusType: 'unlock', keylessStatusText: '感应解锁' });
        wx.showModal({
          title: '感应解锁',
          content: '解锁',
          showCancel: false,
          confirmText: '知道了',
        });
      })
      .catch((error) => this.setData({ commandLog: `无感授权失败：${error.message}` }))
      .finally(() => {
        this.commandBusy = false;
        this.autoUnlocking = false;
        this.setData({ activeCommandId: '' });
      });
  },

  handleKeylessStatusEvent(event = {}) {
    const text = `${event.message || ''}`.trim().toUpperCase();
    if (text === 'LOCKED') {
      this.keylessSessionArmed = false;
      this.connectedForKeylessDetection = false;
      this.disconnectAutoLockCount = 0;
      this.stopPresenceHeartbeat();
      this.applyVehicleStatePatch({ carSceneClass: 'car-scene locked' });
      this.setData({ commandLog: '无感锁车完成', keylessStatusType: 'lock', keylessStatusText: '感应锁车' });
      wx.showModal({
        title: '感应解锁',
        content: '锁车',
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
    if (text === 'POWER_OFF') {
      this.setData({ commandLog: '离车后钥匙已断电', keylessStatusText: this.data.keylessStatusType === 'lock' ? '感应锁车' : '无感会话结束' });
      return;
    }
    if (text === 'UNLOCKED') {
      this.setData({ commandLog: '无感解锁已完成', keylessStatusType: 'unlock', keylessStatusText: '感应解锁' });
    }
  },

  startAutoConnectLoop() {
    clearInterval(this.autoConnectTimer);
    const settings = this.data.settings || loadSettings();
    if (!settings.autoUnlockEnabled || !settings.targetDeviceMac) return;
    this.autoConnectTimer = setInterval(() => {
      const nextSettings = loadSettings();
      if (!nextSettings.autoUnlockEnabled || !nextSettings.targetDeviceMac) return;
      if (this.data.connected || this.autoConnecting || this.autoUnlocking || this.commandBusy || this.data.showDevicePanel) return;
      this.autoConnectTargetDevice();
    }, 6000);
  },

  stopAutoConnectLoop() {
    clearInterval(this.autoConnectTimer);
    this.autoConnectTimer = null;
  },

  hasAdminCredential() {
    const settings = this.data.settings || loadSettings();
    return Boolean(settings.password && settings.targetDeviceMac);
  },

  getVehicleStatePatch(button) {
    const command = this.getInternalCommand(button);
    if (command === '开锁') return { carSceneClass: 'car-scene unlocked run-once' };
    if (command === '锁车') return { carSceneClass: 'car-scene locked' };
    return {};
  },

  getCommandResultText(button, ack = {}, success) {
    const action = this.getActionName(button);
    if (ack.message === 'RECEIVED') return `${action}已发送到设备`;
    if (ack.message === 'RUNNING') return `${action}执行中`;
    if (success) return ack.message && ack.message !== 'OK' ? ack.message : `${action}成功`;
    return `${action}失败${ack.message ? `：${ack.message}` : ''}`;
  },

  getActionName(button) {
    const names = { 无感解锁解锁: '感应解锁', 无感解锁锁车: '感应锁车', 开锁: '解锁', 锁车: '锁车', 开后备箱: '开后备箱', 开窗: '开窗', 关窗: '关窗', 寻车: '寻车', 一键启动: '一键启动', 鸣笛: '鸣笛', DEBUG_ON: '调试' };
    return names[this.getInternalCommand(button)] || button.name || '操作';
  },

  getInternalCommand(button = {}) {
    return `${button.command || ''}`.trim();
  },

  setConnectionState(connected, deviceName) {
    this.setData({ connected, deviceName: deviceName || '未连接设备', lastRssi: connected ? this.data.lastRssi : '--' });
    if (connected) this.startRssiMonitor();
    else this.stopRssiMonitor();
  },

  getCredentialModeText(settings) {
    if (`${settings.password || ''}`.trim()) return '仅管理员调试可用';
    return '请到设备管理添加智慧钥匙';
  },
});
