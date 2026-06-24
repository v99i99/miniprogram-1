import {
  HOME_ACTION_PRESETS,
  loadDevices,
  loadHomeActionIds,
  loadSettings,
  removeDevice,
  saveHomeActionButtons,
  saveSettings,
  setCurrentDevice,
  upsertDevice,
} from '../../utils/storage';
import {
  connectDevice,
  disconnectDevice,
  getConnectionInfo,
  readDeviceInfo,
  sendAdminCommand,
  startScan,
  stopScan,
} from '../../utils/ble';

Page({
  data: {
    copy: {
      title: '设备管理',
      subtitle: '添加智慧钥匙、按钮和固件管理',
      addVehicle: '添加设备',
      scanTitle: '选择智慧钥匙蓝牙设备',
      scanDesc: '',
      bindTitle: '保存设备管理员密码',
      bindDesc: '请输入智慧钥匙管理员密码，默认 123456，小程序仅保存到本机',
      vehicleNamePlaceholder: '设备名称',
      passwordPlaceholder: '管理员密码（默认 123456）',
      bindButton: '保存设备',
      customTitle: '自定义按钮',
      customDesc: '添加后显示在首页三个固定按钮下方',
      add: '添加',
      remove: '移除',
      boundTitle: '已添加设备',
      boundDesc: '可切换当前设备，也可删除某一台本地设备',
      unbind: '删除设备',
      useNow: '设为当前',
      usingNow: '当前设备',
      debugTitle: '设备调试',
      debugDesc: '连接智慧钥匙后可开启或关闭 WiFi AP 调试界面',
      openDebug: '开启调试',
      closeDebug: '关闭调试',
      otaTitle: '智慧钥匙 OTA 固件更新',
      otaDesc: '只允许管理员执行 OTA，当前保留入口',
      otaCardTitle: '设备固件升级',
      chooseBin: '选择 .bin 固件',
      startOta: '开始 OTA',
      cancel: '取消',
      emptyDevice: '正在扫描智慧钥匙设备',
      pendingDevice: '待保存设备',
      versionTitle: '设备版本信息',
    },
    presets: [],
    selectedIds: [],
    settings: loadSettings(),
    isBound: Boolean(loadSettings().password && loadSettings().targetDeviceMac),
    savedDevices: [],
    bindingStep: 'idle',
    devices: [],
    selectedDevice: null,
    vehicleForm: { name: '', password: '' },
    boundText: '',
    connectedText: '',
    connected: false,
    debugBusy: false,
    otaStatus: '等待为当前设备选择智慧钥匙固件',
    deviceInfo: null,
  },

  onShow() {
    this.refreshActions();
    this.refreshLocalBinding();
  },

  onUnload() {
    stopScan();
  },

  refreshActions() {
    const selectedIds = loadHomeActionIds();
    this.setData({
      selectedIds,
      presets: HOME_ACTION_PRESETS.map((item) => Object.assign({}, item, { selected: selectedIds.indexOf(item.id) >= 0 })),
    });
  },

  refreshLocalBinding() {
    const settings = loadSettings();
    const savedDevices = loadDevices();
    const isBound = Boolean(settings.password && settings.targetDeviceMac);
    const connection = getConnectionInfo();
    this.setData({
      settings,
      isBound,
      savedDevices,
      boundText: isBound ? `${settings.vehicleName || '未命名设备'}` : '未添加',
      connectedText: isBound ? `${settings.targetDeviceMac}` : '',
      connected: Boolean(connection.connected),
      otaStatus: settings.vehicleName ? `${settings.vehicleName} 固件待选择` : '等待为当前设备选择智慧钥匙固件',
    });
    if (connection.connected) {
      readDeviceInfo().then((deviceInfo) => this.setData({ deviceInfo })).catch(() => this.setData({ deviceInfo: null }));
    } else {
      this.setData({ deviceInfo: null });
    }
  },

  startAddVehicle() {
    this.setData({ bindingStep: 'scan', devices: [], selectedDevice: null, vehicleForm: { name: '', password: '' } });
    startScan({
      serviceUuid: 'FFE0',
      onFound: (device) => this.upsertDevice(device),
    }).catch((error) => {
      this.setData({ bindingStep: 'idle' });
      wx.showToast({ title: error.message, icon: 'none' });
    });
  },

  cancelBinding() {
    stopScan();
    if (!this.data.isBound && this.data.selectedDevice) disconnectDevice();
    this.setData({ bindingStep: 'idle', devices: [], selectedDevice: null });
  },

  upsertDevice(device) {
    const devices = this.data.devices.slice();
    const index = devices.findIndex((item) => item.deviceId === device.deviceId);
    const next = {
      deviceId: device.deviceId,
      name: device.name || device.localName || '未命名智慧钥匙',
      rssi: typeof device.rssi === 'number' ? device.rssi : '--',
    };
    if (index >= 0) devices[index] = next;
    else devices.push(next);
    devices.sort((a, b) => Number(b.rssi || -999) - Number(a.rssi || -999));
    this.setData({ devices });
  },

  selectDevice(event) {
    const device = this.data.devices[event.currentTarget.dataset.index];
    if (!device) return;
    wx.showLoading({ title: '连接中' });
    stopScan();
    connectDevice(device, loadSettings())
      .then(() => readDeviceInfo())
      .then((info) => {
        const suggestedName = info.deviceName || device.name || '';
        this.setData({
          deviceInfo: info,
          selectedDevice: Object.assign({}, device, { smartKeyName: info.deviceName || '' }),
          bindingStep: 'form',
          vehicleForm: { name: suggestedName, password: '' },
        });
      })
      .catch((error) => wx.showModal({ title: '连接失败', content: error.message, showCancel: false }))
      .finally(() => wx.hideLoading());
  },

  updateVehicleForm(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`vehicleForm.${field}`]: event.detail.value });
  },

  bindVehicle() {
    const form = this.data.vehicleForm || {};
    const device = this.data.selectedDevice;
    const name = `${form.name || ''}`.trim();
    const password = `${form.password || ''}`.trim();
    if (!device) { wx.showToast({ title: '请先选择智慧钥匙', icon: 'none' }); return; }
    if (!name) { wx.showToast({ title: '请填写设备名称', icon: 'none' }); return; }
    if (password.length < 6) { wx.showToast({ title: '密码至少 6 位', icon: 'none' }); return; }
    const settings = Object.assign({}, loadSettings(), {
      vehicleName: name,
      targetDeviceName: name,
      targetDeviceMac: device.deviceId,
      password,
    });
    upsertDevice(settings);
    this.setData({ bindingStep: 'idle', selectedDevice: null });
    this.refreshLocalBinding();
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  togglePreset(event) {
    const id = event.currentTarget.dataset.id;
    const selectedIds = this.data.selectedIds.slice();
    const index = selectedIds.indexOf(id);
    if (index >= 0) selectedIds.splice(index, 1);
    else selectedIds.push(id);
    saveHomeActionButtons(selectedIds);
    this.refreshActions();
    wx.showToast({ title: index >= 0 ? '已移除' : '已添加', icon: 'success' });
  },

  useSavedDevice(event) {
    const deviceId = event.currentTarget.dataset.deviceId;
    const target = setCurrentDevice(deviceId);
    if (!target) {
      wx.showToast({ title: '设备不存在', icon: 'none' });
      return;
    }
    this.refreshLocalBinding();
    this.refreshActions();
    wx.showToast({ title: '已切换当前设备', icon: 'success' });
  },

  unbindVehicle(event) {
    const deviceId = event.currentTarget.dataset.deviceId || loadSettings().deviceId;
    wx.showModal({
      title: '删除本地设备',
      content: '只删除这台设备的本地缓存，不会修改智慧钥匙中的管理员密码。',
      confirmText: '删除',
      confirmColor: '#e64b4b',
      success: (res) => {
        if (!res.confirm) return;
        const current = loadSettings();
        removeDevice(deviceId);
        if (current.deviceId === `${deviceId || ''}`.trim().toUpperCase()) disconnectDevice();
        this.refreshLocalBinding();
        wx.showToast({ title: '已删除', icon: 'success' });
      },
    });
  },

  chooseOtaFile() {
    const settings = loadSettings();
    this.setData({ otaStatus: `${settings.vehicleName || '当前设备'} 固件文件选择保留` });
    wx.showToast({ title: 'OTA 文件选择保留', icon: 'none' });
  },

  startOta() {
    sendAdminCommand('DEBUG_ON', loadSettings()).catch(() => {});
    this.setData({ otaStatus: `${loadSettings().vehicleName || '当前设备'} OTA 协议待接入` });
    wx.showToast({ title: '智慧钥匙 OTA 协议待接入', icon: 'none' });
  },

  sendDebugCommand(event) {
    const command = event.currentTarget.dataset.command;
    if (!getConnectionInfo().connected) {
      wx.showToast({ title: '请先连接智慧钥匙', icon: 'none' });
      return;
    }
    const settings = loadSettings();
    if (!settings.password || !settings.targetDeviceMac) {
      wx.showToast({ title: '请先添加智慧钥匙', icon: 'none' });
      return;
    }
    this.setData({ debugBusy: true });
    sendAdminCommand(command, settings)
      .then(() => wx.showToast({ title: command === 'DEBUG_OFF' ? '已关闭调试' : '已开启调试', icon: 'success' }))
      .catch((error) => wx.showToast({ title: error.message, icon: 'none' }))
      .finally(() => {
        this.setData({ debugBusy: false });
        readDeviceInfo().then((deviceInfo) => this.setData({ deviceInfo })).catch(() => {});
      });
  },
});
