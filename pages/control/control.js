import {
  clearActiveAuth,
  createAuthCode,
  formatExpireTime,
  loadActiveAuth,
  loadAuthCode,
  loadControlButtons,
  loadSettings,
  getConnectionPassword,
  saveActiveAuth,
  saveAuthCode,
  saveSettings,
  validateAuthCode,
  PRIMARY_BUTTON_IDS,
} from '../../utils/storage';
import {
  connectDevice,
  disconnectDevice,
  getConnectionInfo,
  onStatusChange,
  readConnectedRssi,
  sendAdminCommand,
  sendCommand,
  startScan,
  stopScan,
  syncDeviceTime,
} from '../../utils/ble';

Page({
  data: {
    settings: loadSettings(),
    buttons: [],
    fixedButtons: [],
    actionButtons: [],
    hasNoActionButtons: false,
    devices: [],
    scanning: false,
    scanningText: '扫描已停止',
    showDevicePanel: false,
    hasNoDevices: true,
    connected: false,
    connectedText: '未连接',
    connectButtonText: '连接设备',
    statusDotClass: 'status-dot',
    deviceName: '未连接设备',
    lastRssi: '--',
    authCode: null,
    authCodeText: '------',
    authExpireText: '--',
    authDurationHours: 6,
    authDurationMinutes: 360,
    authDurationOptions: [
      { label: '6 小时', value: 6 },
      { label: '12 小时', value: 12 },
      { label: '24 小时', value: 24 },
    ],
    inputAuthCode: '',
    activeAuth: null,
    activeAuthText: '未激活',
    activeAuthExpireText: '--',
    canGenerateAuthCode: false,
    credentialModeText: '未配置连接凭证',
    targetNameText: '未设置目标设备',
    commandLog: '等待操作',
    carRunning: false,
    carSceneClass: 'car-scene locked',
    carStateText: '车辆锁定',
    lockStateText: '车辆锁定',
  },

  onLoad(options = {}) {
    onStatusChange((status) => {
      this.setConnectionState(status.connected, status.deviceName || '未连接设备');
      if (!status.connected) {
        this.deviceTimeSynced = false;
        this.stopPresenceHeartbeat();
      }
    });
    this.applySharedAuthOptions(options);
  },

  onShow() {
    const settings = loadSettings();
    const authCode = loadAuthCode();
    const activeAuth = loadActiveAuth();
    const connection = getConnectionInfo();
    const buttons = this.decorateButtons(loadControlButtons());
    const editableButtons = this.decorateButtons(loadControlButtons(true));
    this.setData({
      settings,
      buttons,
      authCode,
      authCodeText: authCode ? authCode.code : '------',
      authExpireText: authCode ? formatExpireTime(authCode.expiresAt) : '--',
      activeAuth,
      activeAuthText: activeAuth ? `已激活 ${activeAuth.code}` : '未激活',
      activeAuthExpireText: activeAuth ? formatExpireTime(activeAuth.expiresAt) : '--',
      canGenerateAuthCode: this.hasAuthGeneratorConfig(settings),
      credentialModeText: this.getCredentialModeText(settings, activeAuth),
      targetNameText: settings.targetDeviceName || '未设置目标设备',
    });
    this.syncButtonGroups(editableButtons);
    this.setConnectionState(connection.connected, connection.deviceName || '未连接设备');
    if (connection.connected) this.startPresenceHeartbeat();
    this.autoConnectTargetDevice();
  },

  onUnload() {
    stopScan();
    this.stopPresenceHeartbeat();
    this.stopRssiMonitor();
  },

  handleConnectTap() {
    if (this.data.connected) {
      wx.showModal({
        title: '断开设备',
        content: '当前已连接智慧钥匙设备，是否断开连接？',
        success: (res) => {
          if (res.confirm) {
            disconnectDevice();
          }
        },
      });
      return;
    }
    this.openScanPanel();
  },

  goSettings() {
    wx.switchTab({
      url: '/pages/settings/settings',
    });
  },

  openScanPanel() {
    this.setData({
      devices: [],
      scanning: true,
      scanningText: '正在扫描...',
      showDevicePanel: true,
      hasNoDevices: true,
      commandLog: '正在扫描附近智慧钥匙设备',
    });

    startScan({
      targetName: this.data.settings.targetDeviceName,
      targetDeviceMac: this.data.settings.targetDeviceMac,
      onFound: (device) => {
        this.upsertDevice(device);
      },
    }).catch((error) => {
      this.setData({
        scanning: false,
        scanningText: '扫描已停止',
        commandLog: error.message,
      });
      wx.showToast({ title: '蓝牙不可用', icon: 'none' });
    });
  },

  closeScanPanel() {
    stopScan();
    this.setData({
      scanning: false,
      scanningText: '扫描已停止',
      showDevicePanel: false,
    });
  },

  refreshScan() {
    stopScan().then(() => {
      this.openScanPanel();
    });
  },

  noop() {},

  autoConnectTargetDevice() {
    if (this.data.connected || this.autoConnecting || this.autoUnlocking || this.data.showDevicePanel) return;
    const settings = loadSettings();
    if (!settings.targetDeviceName && !settings.targetDeviceMac) return;

    this.autoConnecting = true;
    this.setData({
      scanning: true,
      scanningText: '正在自动搜索...',
      commandLog: settings.targetDeviceMac
        ? '正在按设备名称和 MAC 自动搜索'
        : '正在按设备名称自动搜索',
    });

    startScan({
      targetName: settings.targetDeviceName,
      targetDeviceMac: settings.targetDeviceMac,
      onFound: (device) => {
        if (this.data.connected || this.autoUnlocking) return;
        if (settings.autoUnlockEnabled && device.rssi >= settings.rssiThreshold) {
          this.tryAutoUnlock(device);
          return;
        }
        this.connectMatchedDevice(device, '已自动连接目标设备，等待操作');
      },
    })
      .catch((error) => {
        this.setData({
          scanning: false,
          scanningText: '扫描已停止',
          commandLog: error.message,
        });
      })
      .finally(() => {
        setTimeout(() => {
          this.autoConnecting = false;
        }, 5000);
      });
  },

  connectMatchedDevice(device, successLog) {
    if (this.connectingMatchedDevice) return;
    this.connectingMatchedDevice = true;
    stopScan();
    connectDevice(device, this.data.settings)
      .then((connection) => {
        this.setData({
          showDevicePanel: false,
          scanning: false,
          scanningText: '扫描已停止',
          commandLog: successLog || `已连接 ${connection.deviceName}`,
        });
        this.setConnectionState(true, connection.deviceName);
        return this.syncDeviceTimeIfAdmin();
      })
      .then(() => {
        this.startPresenceHeartbeat();
      })
      .catch((error) => {
        this.setData({
          scanning: false,
          scanningText: '扫描已停止',
          commandLog: `自动连接失败：${error.message}`,
        });
      })
      .finally(() => {
        this.connectingMatchedDevice = false;
      });
  },

  selectDevice(event) {
    const { index } = event.currentTarget.dataset;
    const device = this.data.devices[index];
    if (!device) return;

    wx.showLoading({ title: '连接中' });
    connectDevice(device, this.data.settings)
      .then((connection) => {
        this.setData({
          showDevicePanel: false,
          scanning: false,
          scanningText: '扫描已停止',
          commandLog: `已连接 ${connection.deviceName}`,
        });
        this.setConnectionState(true, connection.deviceName);
        this.syncDeviceTimeIfAdmin().then(() => {
          this.startPresenceHeartbeat();
        });
        wx.showToast({ title: '连接成功', icon: 'success' });
      })
      .catch((error) => {
        wx.showToast({ title: '连接失败', icon: 'none' });
        this.setData({ commandLog: error.message });
      })
      .finally(() => {
        wx.hideLoading();
      });
  },

  sendButtonCommand(event) {
    if (this.commandBusy || this.presenceBusy) {
      wx.showToast({ title: '设备正在确认上一条指令', icon: 'none' });
      return;
    }
    const { id } = event.currentTarget.dataset;
    const allButtons = (this.data.fixedButtons || []).concat(this.data.buttons);
    const button = allButtons.find((item) => item.id === id);
    if (!button) return;
    if (!button.name) {
      wx.showToast({ title: '请先填写按钮名称', icon: 'none' });
      return;
    }

    const statePatch = this.getVehicleStatePatch(button);
    const transportCommand = this.getButtonTransportCommand(button);
    const normalizedCommand = this.getInternalCommand(button);
    if ((normalizedCommand === 'DEBUG' || normalizedCommand === 'DEBUG_AP_ON') && !`${this.data.settings.password || ''}`.trim()) {
      wx.showToast({ title: '请先填写管理员密码', icon: 'none' });
      this.setData({ commandLog: '调试命令需要管理员密码' });
      return;
    }
    this.commandBusy = true;
    this.setData({
      commandLog: `等待设备确认：${button.name}`,
    });
    const sendCurrentCommand = () => (
      normalizedCommand === 'DEBUG' || normalizedCommand === 'DEBUG_AP_ON'
        ? sendAdminCommand(transportCommand, this.data.settings)
        : sendCommand(transportCommand, this.data.settings)
    );
    const commandRequest = this.ensureDeviceTimeSyncedOnce({ strict: false }).then(sendCurrentCommand);

    commandRequest
      .then((ack) => {
        if (statePatch.carSceneClass) {
          this.applyVehicleStatePatch(statePatch);
          this.updatePresenceForVehicleCommand(this.getInternalCommand(button));
          const resultText = this.getCommandResultText(button, ack, true);
          this.setData({ commandLog: resultText });
          wx.showToast({ title: resultText, icon: 'success' });
          return;
        }
        const resultText = this.getCommandResultText(button, ack, true);
        this.setData({ commandLog: resultText });
        wx.showToast({ title: resultText, icon: 'success' });
      })
      .catch((error) => {
        const resultText = this.getCommandResultText(button, { message: error.message }, false);
        this.setData({ commandLog: resultText });
        wx.showToast({ title: resultText, icon: 'none' });
      })
      .finally(() => {
        this.commandBusy = false;
      });
  },

  generateAuthCode() {
    const settings = loadSettings();
    if (!`${settings.password || ''}`.trim()) {
      this.clearGeneratedAuthCodeState();
      wx.showToast({ title: '请先配置管理员密码', icon: 'none' });
      return;
    }
    const validMinutes = this.getAuthDurationMinutes();
    const authCode = createAuthCode(validMinutes, settings);
    if (!authCode) {
      wx.showToast({ title: '授权码生成失败', icon: 'none' });
      return;
    }
    saveAuthCode(authCode);
    this.setData({
      authCode,
      authCodeText: authCode.code,
      authExpireText: formatExpireTime(authCode.expiresAt),
      settings,
      authDurationHours: authCode.validHours || this.data.authDurationHours,
      authDurationMinutes: (authCode.validHours || this.data.authDurationHours) * 60,
      canGenerateAuthCode: this.hasAuthGeneratorConfig(settings),
      credentialModeText: this.getCredentialModeText(settings, this.data.activeAuth),
      commandLog: `${authCode.validHours || 6} 小时动态授权码已生成`,
    });
    wx.showToast({ title: '授权码已生成', icon: 'success' });
  },

  shareAuthCode() {
    const settings = loadSettings();
    if (!`${settings.password || ''}`.trim()) {
      this.clearGeneratedAuthCodeState();
      wx.showToast({ title: '请先配置管理员密码', icon: 'none' });
      return;
    }
    const authCode = this.data.authCode || loadAuthCode();
    if (!authCode) {
      wx.showToast({ title: '请先生成授权码', icon: 'none' });
      return;
    }
    this.setData({
      authCode,
      authCodeText: authCode.code,
      authExpireText: formatExpireTime(authCode.expiresAt),
      settings,
      canGenerateAuthCode: this.hasAuthGeneratorConfig(settings),
      credentialModeText: this.getCredentialModeText(settings, this.data.activeAuth),
    });
    const shareTarget = this.getShareTargetSettings(settings);
    const deviceText = this.getSharedDeviceText(shareTarget);
    const text = `车辆临时授权码：${authCode.code}，有效至 ${formatExpireTime(authCode.expiresAt)}。${deviceText}管理员密码不会随授权码分享。`;
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: '已复制授权码', icon: 'success' });
      },
    });
  },

  updateAuthDuration(event) {
    const hours = Number(event.currentTarget.dataset.value || event.detail.value || 6);
    const normalizedHours = this.normalizeAuthWindowHours(hours);
    this.setData({
      authDurationHours: normalizedHours,
      authDurationMinutes: normalizedHours * 60,
    });
  },

  clearGeneratedAuthCodeState() {
    saveAuthCode(null);
    this.setData({
      authCode: null,
      authCodeText: '------',
      authExpireText: '--',
    });
  },

  normalizeAuthDuration() {
    const hours = Number(this.data.authDurationHours);
    const normalizedHours = this.normalizeAuthWindowHours(hours);
    this.setData({
      authDurationHours: normalizedHours,
      authDurationMinutes: normalizedHours * 60,
    });
  },

  updateInputAuthCode(event) {
    this.setData({
      inputAuthCode: `${event.detail.value || ''}`.trim().toUpperCase(),
    });
  },

  activateAuthCode() {
    const settings = loadSettings();
    const auth = validateAuthCode(this.data.inputAuthCode);
    if (!auth) {
      wx.showToast({ title: '授权码无效或已过期', icon: 'none' });
      return;
    }
    const activeAuth = saveActiveAuth({
      code: auth.code,
      activatedAt: Date.now(),
      expiresAt: auth.expiresAt,
      temporaryPassword: auth.temporaryPassword || auth.code,
      validHours: auth.validHours,
    });
    this.setData({
      activeAuth,
      activeAuthText: `已激活 ${activeAuth.code}`,
      activeAuthExpireText: formatExpireTime(activeAuth.expiresAt),
      credentialModeText: this.getCredentialModeText(settings, activeAuth),
      inputAuthCode: '',
    });
    wx.showToast({ title: '授权已激活', icon: 'success' });
  },

  applySharedAuthOptions(options = {}) {
    const code = `${options.auth || options.code || ''}`.trim();
    if (!code) return;

    const settings = loadSettings();
    const auth = validateAuthCode(code, {
      expiresAt: Number(options.exp || options.expiresAt || 0),
      hours: Number(options.h || options.hours || 0),
    });
    if (!auth) {
      this.setData({ commandLog: '分享授权码无效或已过期' });
      return;
    }

    const nextSettings = Object.assign({}, settings, {
      targetDeviceName: options.deviceName ? decodeURIComponent(options.deviceName) : settings.targetDeviceName,
      targetDeviceMac: options.deviceMac ? decodeURIComponent(options.deviceMac) : settings.targetDeviceMac,
    });
    const normalizedSettings = saveSettings(nextSettings);
    const activeAuth = saveActiveAuth({
      code: auth.code,
      activatedAt: Date.now(),
      expiresAt: auth.expiresAt,
      temporaryPassword: auth.temporaryPassword || auth.code,
      validHours: auth.validHours,
    });
    this.setData({
      settings: normalizedSettings,
      activeAuth,
      canGenerateAuthCode: this.hasAuthGeneratorConfig(normalizedSettings),
      activeAuthText: `已激活 ${activeAuth.code}`,
      activeAuthExpireText: formatExpireTime(activeAuth.expiresAt),
      credentialModeText: this.getCredentialModeText(normalizedSettings, activeAuth),
      targetNameText: normalizedSettings.targetDeviceName || '未设置目标设备',
      commandLog: '已导入临时授权，正在等待连接设备',
    });
  },

  clearAuth() {
    clearActiveAuth();
    this.setData({
      activeAuth: null,
      activeAuthText: '未激活',
      activeAuthExpireText: '--',
      credentialModeText: this.getCredentialModeText(loadSettings(), null),
    });
  },

  onShareAppMessage() {
    const authCode = this.data.authCode || loadAuthCode();
    const settings = loadSettings();
    const shareTarget = this.getShareTargetSettings(settings);
    const query = authCode ? this.createAuthShareQuery(authCode, shareTarget) : '';
    return {
      title: authCode ? `车辆临时授权码 ${authCode.code}` : '车辆控制小程序',
      path: `/pages/control/control${query}`,
    };
  },

  createAuthShareQuery(authCode, settings = {}) {
    const params = [`auth=${encodeURIComponent(authCode.code)}`];
    if (authCode.expiresAt) params.push(`exp=${encodeURIComponent(authCode.expiresAt)}`);
    if (authCode.validHours) params.push(`h=${encodeURIComponent(authCode.validHours)}`);
    if (settings.targetDeviceName) params.push(`deviceName=${encodeURIComponent(settings.targetDeviceName)}`);
    if (settings.targetDeviceMac) params.push(`deviceMac=${encodeURIComponent(settings.targetDeviceMac)}`);
    return `?${params.join('&')}`;
  },

  getSharedDeviceText(settings = {}) {
    const parts = [];
    if (settings.targetDeviceName) parts.push(`设备名：${settings.targetDeviceName}`);
    if (settings.targetDeviceMac) parts.push(`设备ID：${settings.targetDeviceMac}`);
    return parts.length ? `${parts.join('，')}。` : '';
  },

  getShareTargetSettings(settings = {}) {
    const connection = getConnectionInfo();
    return Object.assign({}, settings, {
      targetDeviceName: settings.targetDeviceName || connection.deviceName || '',
      targetDeviceMac: settings.targetDeviceMac || connection.deviceId || '',
    });
  },

  upsertDevice(device) {
    const devices = this.data.devices.slice();
    const index = devices.findIndex((item) => item.deviceId === device.deviceId);
    const nextDevice = {
      deviceId: device.deviceId,
      name: device.name || device.localName || '未知设备',
      rssi: typeof device.rssi === 'number' ? device.rssi : '--',
    };
    if (index >= 0) {
      devices[index] = nextDevice;
    } else {
      devices.push(nextDevice);
    }
    devices.sort((a, b) => Number(b.rssi || -999) - Number(a.rssi || -999));
    const patch = {
      devices,
      hasNoDevices: devices.length === 0,
    };
    if (!this.data.connected) patch.lastRssi = nextDevice.rssi;
    this.setData(patch);
  },

  tryAutoUnlock(device) {
    if (this.autoUnlocking || this.data.connected) return;
    this.autoUnlocking = true;
    connectDevice(device, this.data.settings)
      .then(() => this.syncDeviceTimeIfAdmin({ strict: true }))
      .then(() => sendCommand('解锁', this.data.settings))
      .then((ack) => {
        const resultText = this.getCommandResultText({ id: 'unlock', name: '解锁', command: 'UNLOCK' }, ack, true);
        this.applyVehicleStatePatch(Object.assign({
          commandLog: `RSSI ${device.rssi}dBm，${resultText}`,
        }, this.getVehicleStatePatch({ id: 'unlock', command: 'UNLOCK' })));
        this.setData({
          showDevicePanel: false,
          scanning: false,
          scanningText: '扫描已停止',
        });
        stopScan();
        this.startPresenceHeartbeat();
      })
      .catch((error) => {
        this.setData({ commandLog: `无感解锁失败：${error.message}` });
      })
      .finally(() => {
        setTimeout(() => {
          this.autoUnlocking = false;
        }, 5000);
      });
  },

  decorateButtons(buttons) {
    const accents = ['blue', 'dark', 'gold', 'teal', 'violet', 'red'];
    return buttons.map((button, index) => {
      const icon = button.icon || button.fallbackIcon || button.name.slice(0, 1);
      const iconKey = button.iconKey || button.id || 'debug';
      return Object.assign({}, button, {
        iconText: icon.length > 2 ? icon.slice(0, 2) : icon,
        iconIsImage: /^https?:\/\//i.test(icon) || icon.indexOf('/') === 0,
        controlClass: `control-button ${accents[index % accents.length]}`,
        iconBadgeClass: `button-icon icon-${iconKey}`,
      });
    });
  },

  applyVehicleStatePatch(patch) {
    if (patch.carSceneClass === 'car-scene unlocked run-once') {
      this.setData(Object.assign({}, patch, { carSceneClass: 'car-scene unlocked' }));
      clearTimeout(this.carRunTimer);
      this.carRunTimer = setTimeout(() => {
        this.setData({ carSceneClass: 'car-scene unlocked run-once' });
      }, 30);
      return;
    }
    this.setData(patch);
  },

  syncDeviceTimeIfAdmin(options = {}) {
    const settings = loadSettings();
    const adminPassword = `${settings.password || ''}`.trim();
    return this.getNetworkTimeMs()
      .then((epochMs) => syncDeviceTime(epochMs))
      .then(() => (adminPassword ? this.syncDeviceAwayConfig(settings) : true))
      .then(() => {
        this.deviceTimeSynced = true;
        this.setData({
          commandLog: adminPassword ? '设备时间和离车配置已同步' : '设备时间已同步',
        });
        return true;
      })
      .catch((error) => {
        this.setData({ commandLog: `设备时间同步失败：${error.message}` });
        if (options.strict) throw error;
        return false;
      });
  },

  getNetworkTimeMs() {
    return this.fetchTimeFromWorldTimeApi()
      .catch(() => this.fetchTimeFromSuningApi())
      .catch(() => Date.now());
  },

  fetchTimeFromWorldTimeApi() {
    return new Promise((resolve, reject) => {
      wx.request({
        url: 'https://worldtimeapi.org/api/timezone/Asia/Shanghai',
        timeout: 3000,
        success: (res) => {
          const data = res.data || {};
          const epochMs = Number(data.unixtime) > 0
            ? Number(data.unixtime) * 1000
            : Date.parse(data.datetime || '');
          if (Number.isFinite(epochMs) && epochMs > 0) {
            resolve(epochMs);
            return;
          }
          reject(new Error('网络时间无效'));
        },
        fail: reject,
      });
    });
  },

  fetchTimeFromSuningApi() {
    return new Promise((resolve, reject) => {
      wx.request({
        url: 'https://quan.suning.com/getSysTime.do',
        timeout: 3000,
        success: (res) => {
          const data = res.data || {};
          const text = data.sysTime2 || data.sysTime1 || '';
          const epochMs = Date.parse(`${text}`.replace(/-/g, '/'));
          if (Number.isFinite(epochMs) && epochMs > 0) {
            resolve(epochMs);
            return;
          }
          reject(new Error('网络时间无效'));
        },
        fail: reject,
      });
    });
  },

  syncDeviceAwayConfig(settings) {
    const enabled = settings.autoLockEnabled ? 1 : 0;
    const seconds = Math.max(10, Math.min(1800, Math.round(Number(settings.autoLockDelaySeconds) || 120)));
    return sendAdminCommand(`away:${enabled},${seconds}`, settings);
  },

  startPresenceHeartbeat() {
    clearInterval(this.presenceTimer);
    if (!this.data.connected) return;
    const settings = this.data.settings || loadSettings();
    if (!settings.autoUnlockEnabled && !settings.autoLockEnabled) return;

    this.presenceTimer = setInterval(() => {
      if (!this.data.connected || this.commandBusy || this.presenceBusy) return;
      this.presenceBusy = true;
      sendCommand('PING', this.data.settings, { waitAck: false })
        .catch((error) => {
          this.setData({ commandLog: `心跳失败：${error.message}` });
        })
        .finally(() => {
          this.presenceBusy = false;
        });
    }, 12000);
  },

  stopPresenceHeartbeat() {
    clearInterval(this.presenceTimer);
    this.presenceTimer = null;
    this.presenceBusy = false;
  },

  ensureDeviceTimeSyncedOnce(options = {}) {
    if (this.deviceTimeSynced) return Promise.resolve(true);
    return this.syncDeviceTimeIfAdmin(options).then((ok) => {
      if (ok) this.deviceTimeSynced = true;
      return ok;
    });
  },

  startRssiMonitor() {
    clearInterval(this.rssiTimer);
    if (!this.data.connected) return;
    this.refreshConnectedRssi();
    this.rssiTimer = setInterval(() => {
      this.refreshConnectedRssi();
    }, 3000);
  },

  stopRssiMonitor() {
    clearInterval(this.rssiTimer);
    this.rssiTimer = null;
    this.rssiBusy = false;
  },

  refreshConnectedRssi() {
    if (!this.data.connected || this.rssiBusy) return;
    this.rssiBusy = true;
    readConnectedRssi()
      .then((rssi) => {
        this.setData({ lastRssi: rssi });
      })
      .catch(() => {})
      .finally(() => {
        this.rssiBusy = false;
      });
  },

  updatePresenceForVehicleCommand(command) {
    const normalized = `${command || ''}`.toUpperCase();
    if (normalized === 'UNLOCK') {
      this.startPresenceHeartbeat();
      return;
    }
    if (normalized === 'LOCK') {
      this.stopPresenceHeartbeat();
    }
  },

  getAuthDurationMinutes() {
    const hours = Number(this.data.authDurationHours);
    const normalizedHours = this.normalizeAuthWindowHours(hours);
    return normalizedHours * 60;
  },

  normalizeAuthWindowHours(hours) {
    const value = Number(hours);
    if (value <= 6) return 6;
    if (value <= 12) return 12;
    return 24;
  },

  syncButtonGroups(allButtons) {
    const sourceButtons = allButtons || this.data.buttons;
    const fixedButtons = sourceButtons.filter((button) => PRIMARY_BUTTON_IDS.indexOf(button.id) >= 0);
    const actionButtons = this.data.buttons.filter((button) => PRIMARY_BUTTON_IDS.indexOf(button.id) < 0);
    this.setData({
      fixedButtons,
      actionButtons,
      hasNoActionButtons: actionButtons.length === 0,
    });
  },

  getVehicleStatePatch(button) {
    const id = button.id;
    const command = this.getInternalCommand(button);
    if (id === 'unlock' || command === 'UNLOCK') {
      return {
        carRunning: true,
        carSceneClass: 'car-scene unlocked run-once',
        carStateText: '车辆解锁',
        lockStateText: '车辆解锁',
      };
    }
    if (id === 'lock' || command === 'LOCK') {
      return {
        carRunning: false,
        carSceneClass: 'car-scene locked',
        carStateText: '车辆锁定',
        lockStateText: '车辆锁定',
      };
    }
    return {};
  },

  getCommandResultText(button, ack = {}, success) {
    const action = this.getActionName(button);
    if (success) {
      if (ack.message === 'QUEUED' || ack.message === '已接收') return `${action}已接收`;
      if (ack.message && ack.message !== 'OK') return ack.message;
      return `${action}成功`;
    }
    const detail = ack.message ? `：${ack.message}` : '';
    return `${action}失败${detail}`;
  },

  getActionName(button) {
    const command = this.getInternalCommand(button);
    const id = `${button.id || ''}`.toLowerCase();
    if (id === 'unlock' || command === 'UNLOCK') return '解锁';
    if (id === 'lock' || command === 'LOCK') return '锁车';
    if (command === 'TRUNK_OPEN') return '开后备箱';
    if (command === 'WINDOW_OPEN') return '开窗';
    if (command === 'WINDOW_CLOSE') return '关窗';
    if (command === 'FIND_CAR') return '寻车';
    if (command === 'ENGINE_START') return '一键启动';
    if (command === 'HORN') return '鸣笛';
    if (command === 'DEBUG') return '调试';
    return button.name || command || '操作';
  },

  getButtonTransportCommand(button) {
    return `${button.name || button.command || ''}`.trim();
  },

  getInternalCommand(button = {}) {
    const explicit = `${button.command || ''}`.trim().toUpperCase();
    if (explicit) return explicit === 'TEST' ? 'DEBUG' : explicit;
    const iconKey = `${button.iconKey || button.id || ''}`.trim();
    const name = `${button.name || ''}`.trim();
    const aliases = {
      unlock: 'UNLOCK',
      lock: 'LOCK',
      trunk: 'TRUNK_OPEN',
      locate: 'FIND_CAR',
      start: 'ENGINE_START',
      windowOpen: 'WINDOW_OPEN',
      windowClose: 'WINDOW_CLOSE',
      horn: 'HORN',
      debug: 'DEBUG',
      解锁: 'UNLOCK',
      锁车: 'LOCK',
      开后备箱: 'TRUNK_OPEN',
      后备箱: 'TRUNK_OPEN',
      开窗: 'WINDOW_OPEN',
      关窗: 'WINDOW_CLOSE',
      寻车: 'FIND_CAR',
      一键启动: 'ENGINE_START',
      启动: 'ENGINE_START',
      鸣笛: 'HORN',
      调试: 'DEBUG',
    };
    return aliases[iconKey] || aliases[name] || name.toUpperCase();
  },

  setConnectionState(connected, deviceName) {
    this.setData({
      connected,
      connectedText: connected ? '已连接' : '未连接',
      connectButtonText: connected ? '断开设备' : '连接设备',
      statusDotClass: connected ? 'status-dot online' : 'status-dot',
      deviceName: deviceName || '未连接设备',
      lastRssi: connected ? this.data.lastRssi : '--',
    });
    if (connected) {
      this.startRssiMonitor();
    } else {
      this.stopRssiMonitor();
    }
  },

  getCredentialModeText(settings, activeAuth) {
    if (`${settings.password || ''}`.trim()) return '管理员密码已配置';
    if (activeAuth && getConnectionPassword(settings)) return '临时授权码已激活';
    if (!`${settings.password || ''}`.trim()) return '未配置管理员密码';
    return '等待激活临时码';
  },

  hasTemporaryCredential() {
    const activeAuth = loadActiveAuth();
    return Boolean(activeAuth && (activeAuth.temporaryPassword || activeAuth.code));
  },

  hasAuthGeneratorConfig(settings = {}) {
    return Boolean(`${settings.password || ''}`.trim());
  },
});
