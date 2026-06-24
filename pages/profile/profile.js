import { loadDevices, loadSettings, removeDevice, saveSettings } from '../../utils/storage';

Page({
  data: {
    settings: loadSettings(),
    loginText: '本地蓝牙钥匙',
    phoneText: '未添加智慧钥匙',
    vehicleCountText: '0',
    profileForm: { vehicleName: '' },
    labels: {
      title: '我的',
      subtitle: '本地蓝牙钥匙状态',
      vehicleCount: '已添加设备',
      loginId: '管理员状态',
      synced: '已配置',
      unsynced: '未配置',
      nickPlaceholder: '设备名称',
      saveProfile: '保存设备名称',
      syncLogin: '前往设备管理',
      logout: '清除本地设备',
    },
  },

  onShow() {
    this.refreshProfile();
  },

  refreshProfile() {
    const settings = loadSettings();
    const devices = loadDevices();
    this.setData({
      settings,
      loginText: settings.vehicleName || '本地蓝牙钥匙',
      phoneText: settings.targetDeviceMac || '未添加智慧钥匙',
      vehicleCountText: `${devices.length}`,
      profileForm: { vehicleName: settings.vehicleName || '' },
    });
  },

  updateProfileForm(event) {
    this.setData({ 'profileForm.vehicleName': event.detail.value });
  },

  syncCloudLogin() {
    wx.navigateTo({ url: '/pages/vehicle-settings/vehicle-settings' });
  },

  saveProfile() {
    const vehicleName = `${this.data.profileForm.vehicleName || ''}`.trim();
    saveSettings(Object.assign({}, loadSettings(), { vehicleName }));
    this.refreshProfile();
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  logout() {
    wx.showModal({
      title: '清除本地设备',
      content: '只清除小程序本地缓存，不会修改 智慧钥匙中的管理员密码。',
      confirmText: '清除',
      confirmColor: '#e64b4b',
      success: (res) => {
        if (!res.confirm) return;
        const current = loadSettings();
        if (current.deviceId) removeDevice(current.deviceId);
        else saveSettings(Object.assign({}, loadSettings(), { password: '', vehicleName: '', targetDeviceName: '', targetDeviceMac: '' }));
        this.refreshProfile();
        wx.showToast({ title: '已清除', icon: 'success' });
      },
    });
  },
});
