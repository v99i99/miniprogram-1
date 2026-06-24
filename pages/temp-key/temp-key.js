import {
  connectDevice,
  disconnectDevice,
  getConnectionInfo,
  onStatusChange,
  sendTemporaryCommand,
  startScan,
  stopScan,
} from '../../utils/ble';
import { loadSettings, setCurrentDevice } from '../../utils/storage';

Page({
  data: {
    copy: {
      title: '临时用车',
      token: '临时密钥',
      expiresAt: '到期时间：',
      deviceName: '设备名称：',
      deviceMac: '设备 MAC：',
      connected: '已连接智慧钥匙',
      disconnected: '未连接智慧钥匙',
      connect: '连接蓝牙设备',
      disconnect: '断开连接',
    },
    token: '',
    vehicleName: '临时车辆',
    deviceMac: '--',
    expiresText: '--',
    connected: false,
    commandLog: '请先连接 智慧钥匙设备',
    activeCommand: '',
  },

  onLoad(options = {}) {
    const exp = Number(options.exp || 0);
    const deviceId = `${options.deviceId || ''}`.trim();
    if (deviceId) setCurrentDevice(deviceId);
    const settings = loadSettings();
    this.setData({
      token: `${options.token || ''}`.trim(),
      vehicleName: options.name ? decodeURIComponent(options.name) : '临时车辆',
      deviceMac: settings.targetDeviceMac || '--',
      expiresText: exp ? this.formatDate(exp) : this.parseTokenExpire(`${options.token || ''}`),
    });
    onStatusChange((status) => this.setData({ connected: status.connected }));
  },

  onShow() {
    this.setData({ connected: getConnectionInfo().connected });
  },

  onUnload() {
    stopScan();
  },

  updateToken(event) {
    const token = event.detail.value;
    this.setData({ token, expiresText: this.parseTokenExpire(token) });
  },

  connect() {
    if (this.data.connected) {
      disconnectDevice();
      return;
    }
    wx.showLoading({ title: '扫描中' });
    const settings = loadSettings();
    startScan({
      targetName: settings.targetDeviceName,
      targetDeviceMac: settings.targetDeviceMac,
      onFound: (device) => {
        stopScan();
        connectDevice(device, settings)
          .then(() => this.setData({ connected: true, commandLog: '已连接，可以用临时密钥控制' }))
          .catch((error) => this.setData({ commandLog: error.message }))
          .finally(() => wx.hideLoading());
      },
    }).catch((error) => {
      wx.hideLoading();
      this.setData({ commandLog: error.message });
    });
  },

  sendCommand(event) {
    if (!this.data.connected) {
      wx.showToast({ title: '请先连接智慧钥匙设备', icon: 'none' });
      return;
    }
    if (this.commandBusy) {
      wx.showToast({ title: '上一条指令执行中', icon: 'none' });
      return;
    }
    const command = event.currentTarget.dataset.command;
    const actionText = command === '开锁' ? '解锁' : '锁车';
    this.commandBusy = true;
    this.setData({ activeCommand: command, commandLog: `正在执行：${actionText}` });
    sendTemporaryCommand(this.data.token, command, loadSettings(), {
      onProgress: (ack) => {
        const text = ack.message === 'RUNNING' ? `正在执行：${actionText}` : `设备已接收：${actionText}`;
        this.setData({ commandLog: text });
      },
    })
      .then((ack) => {
        const text = ack.message && ack.message !== 'OK' ? ack.message : '操作成功';
        this.setData({ commandLog: text });
        wx.showToast({ title: text, icon: 'success' });
      })
      .catch((error) => {
        this.setData({ commandLog: error.message });
        wx.showToast({ title: error.message, icon: 'none' });
      })
      .finally(() => {
        this.commandBusy = false;
        this.setData({ activeCommand: '' });
      });
  },

  parseTokenExpire(token) {
    const parts = `${token || ''}`.split('.');
    const expiresAt = Number(parts[2] || 0);
    return expiresAt ? this.formatDate(expiresAt) : '--';
  },

  formatDate(value) {
    const date = new Date(Number(value));
    if (!Number.isFinite(date.getTime())) return '--';
    const pad = (number) => `${number}`.padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  },
});
