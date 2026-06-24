import { loadSettings, saveSettings } from '../../utils/storage';
import { getConnectionInfo, readKeylessConfig, sendAdminCommand } from '../../utils/ble';

Page({
  data: {
    copy: {
      title: '感应解锁',
      cardTitle: '无感解锁',
      deviceLabel: '当前设备',
      desc: '开启后，手机靠近车辆并达到设定信号阈值时自动解锁。',
      switchLabel: '无感解锁',
      awayActionTitle: '离车动作',
      autoLockLabel: '无感锁车',
      powerOffLabel: '钥匙断电',
      distanceTitle: '信号阈值与距离预估',
      unlockThresholdLabel: '解锁阈值',
      lockThresholdLabel: '锁车阈值',
      estimateLabel: '预估距离',
      near: '近',
      medium: '适中',
      far: '远',
      confirmText: '请先确认蓝牙设备已正常配对，然后根据实车测试调整信号阈值。',
      applyConfig: '保存',
      backArrow: '‹',
    },
    settings: loadSettings(),
    unlockEnabled: false,
    autoLockEnabled: false,
    keylessPowerOffEnabled: true,
    rssiThreshold: -65,
    unlockThresholdText: '',
    lockThresholdText: '',
    distanceEstimateText: '',
    unlockMarkerStyle: '',
    centerMarkerStyle: '',
    lockMarkerStyle: '',
    syncing: false,
  },

  onShow() {
    const settings = loadSettings();
    this.applyThresholdData(settings, Number(settings.rssiThreshold));
    this.loadDeviceConfig();
  },

  goBack() { wx.navigateBack({ delta: 1 }); },

  toggleUnlock(event) {
    const enabled = event.detail.value;
    this.setData({ unlockEnabled: enabled });
  },

  toggleAutoLock(event) {
    const enabled = event.detail.value;
    this.setData({ autoLockEnabled: enabled });
  },

  toggleKeylessPowerOff(event) {
    const enabled = event.detail.value;
    this.setData({ keylessPowerOffEnabled: enabled });
  },

  changeDistance(event) {
    const value = Number(event.detail.value);
    this.applyThresholdData(this.data.settings, value);
  },

  syncToDevice() {
    const draftSettings = Object.assign({}, this.data.settings, {
      autoUnlockEnabled: this.data.unlockEnabled,
      autoLockEnabled: this.data.autoLockEnabled,
      keylessPowerOffEnabled: this.data.keylessPowerOffEnabled,
      rssiThreshold: this.data.rssiThreshold,
    });
    const settings = saveSettings(draftSettings);
    this.setData({ settings });
    if (!settings.password || !settings.targetDeviceMac) {
      wx.showToast({ title: '请先添加智慧钥匙', icon: 'none' });
      return;
    }
    if (!getConnectionInfo().connected) {
      wx.showToast({ title: '请先连接 智慧钥匙设备', icon: 'none' });
      return;
    }
    const enabled = settings.autoUnlockEnabled ? 1 : 0;
    const autoLockEnabled = settings.autoLockEnabled ? 1 : 0;
    const rssi = Number(settings.rssiThreshold) || -65;
    const powerOffEnabled = settings.keylessPowerOffEnabled ? 1 : 0;
    this.setData({ syncing: true });
    sendAdminCommand(`CONFIG_KEYLESS:${enabled},${autoLockEnabled},${powerOffEnabled},${rssi}`, settings)
      .then(() => wx.showToast({ title: '已保存', icon: 'success' }))
      .catch((error) => wx.showToast({ title: error.message, icon: 'none' }))
      .finally(() => this.setData({ syncing: false }));
  },

  loadDeviceConfig() {
    const settings = loadSettings();
    if (!settings.password || !settings.targetDeviceMac || !getConnectionInfo().connected) return;
    readKeylessConfig()
      .then((config) => {
        const rssi = Number.isFinite(config.rssiThreshold) ? config.rssiThreshold : settings.rssiThreshold;
        const nextSettings = saveSettings(Object.assign({}, settings, {
          autoUnlockEnabled: Boolean(config.enabled),
          autoLockEnabled: Boolean(config.autoLockEnabled),
          keylessPowerOffEnabled: config.powerOffEnabled !== false,
          rssiThreshold: rssi,
        }));
        this.applyThresholdData(nextSettings, rssi);
      })
      .catch(() => {});
  },

  applyThresholdData(settings, rssi) {
    const unlockThreshold = this.getUnlockThreshold(rssi);
    const lockThreshold = this.getLockThreshold(rssi);
    this.setData({
      settings,
      unlockEnabled: Boolean(settings.autoUnlockEnabled),
      autoLockEnabled: Boolean(settings.autoLockEnabled),
      keylessPowerOffEnabled: settings.keylessPowerOffEnabled !== false,
      rssiThreshold: rssi,
      unlockThresholdText: this.getThresholdText(unlockThreshold),
      lockThresholdText: this.getThresholdText(lockThreshold),
      distanceEstimateText: this.getDistanceEstimateText(rssi),
      unlockMarkerStyle: this.getMarkerStyle(unlockThreshold),
      centerMarkerStyle: this.getMarkerStyle(rssi, true),
      lockMarkerStyle: this.getMarkerStyle(lockThreshold),
    });
  },

  getUnlockThreshold(rssi) {
    return Math.max(-100, Math.min(-20, Number(rssi) + 4));
  },

  getLockThreshold(rssi) {
    return Math.max(-100, Math.min(-20, Number(rssi) - 4));
  },

  getThresholdText(rssi) { return `${Number(rssi)} dBm`; },

  getMarkerStyle(rssi, isCenter = false) {
    const min = -85;
    const max = -45;
    const value = Math.max(min, Math.min(max, Number(rssi)));
    const percent = ((value - min) / (max - min)) * 100;
    const color = isCenter ? '#3ac8a4' : '#ff4d4f';
    return `left: ${percent}%; background: ${color};`;
  },

  getDistanceEstimateText(rssi) {
    const value = Number(rssi);
    if (value >= -50) return '约 0.5 米内';
    if (value >= -58) return '约 1 米内';
    if (value >= -66) return '约 2 米内';
    if (value >= -74) return '约 3-5 米';
    return '约 5 米以上';
  },
});
