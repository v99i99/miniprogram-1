import { createTemporaryToken } from '../../utils/ble';
import { loadSettings, loadTemporaryKeys, saveTemporaryKey } from '../../utils/storage';

const DURATION_OPTIONS = [
  { value: 6, label: '6小时' },
  { value: 12, label: '12小时' },
  { value: 24, label: '24小时' },
];

Page({
  data: {
    copy: {
      title: '用车人管理',
      desc: '生成 6/12/24 小时临时密钥，临时用车人只能解锁和锁车。',
      ownerPanel: '临时密钥',
      useTime: '用车时间：',
      expiresAt: '到期：',
      shareCode: '临时密钥：',
      sendInvite: '分享',
      delete: '删除',
      empty: '暂无临时密钥',
      addMember: '生成临时密钥',
      namePlaceholder: '用车人姓名',
      useTimeTitle: '用车时间',
      cancel: '取消',
      ok: '生成',
      backArrow: '‹',
    },
    members: [],
    durationOptions: DURATION_OPTIONS,
    showDialog: false,
    form: { name: '', hours: 6 },
  },

  onLoad(options = {}) {
    if (options.token) wx.navigateTo({ url: `/pages/temp-key/temp-key?token=${encodeURIComponent(options.token)}` });
  },

  onShow() {
    this.loadMembers();
  },

  goBack() { wx.navigateBack({ delta: 1 }); },
  noop() {},

  loadMembers() {
    this.setData({ members: loadTemporaryKeys().map((item) => this.decorateMember(item)) });
  },

  openAddDialog() {
    const settings = loadSettings();
    if (!settings.password || !settings.targetDeviceMac) {
      wx.showToast({ title: '请先添加智慧钥匙', icon: 'none' });
      return;
    }
    this.setData({ showDialog: true, form: { name: '', hours: 6 } });
  },

  closeAddDialog() { this.setData({ showDialog: false }); },

  updateForm(event) {
    this.setData({ [`form.${event.currentTarget.dataset.field}`]: event.detail.value });
  },

  chooseDuration(event) { this.setData({ 'form.hours': Number(event.currentTarget.dataset.days) || 6 }); },

  addMember() {
    const settings = loadSettings();
    const form = this.data.form || {};
    const name = `${form.name || ''}`.trim();
    const hours = Number(form.hours) || 6;
    if (!name) { wx.showToast({ title: '请输入用车人姓名', icon: 'none' }); return; }
    const temp = createTemporaryToken(settings, hours);
    if (!temp) { wx.showToast({ title: '请先添加智慧钥匙', icon: 'none' }); return; }
    const item = saveTemporaryKey(Object.assign({}, temp, {
      id: `${Date.now()}`,
      name,
      hours,
      createdAt: Date.now(),
      deviceId: settings.deviceId || settings.targetDeviceMac,
      vehicleName: settings.vehicleName || '我的车辆',
    }))[0];
    this.pendingSharePath = `/pages/temp-key/temp-key?token=${encodeURIComponent(item.token)}&name=${encodeURIComponent(item.vehicleName)}&exp=${item.expiresAt}&deviceId=${encodeURIComponent(item.deviceId || '')}`;
    this.pendingShareTitle = `${item.vehicleName} 临时蓝牙钥匙`;
    this.setData({ showDialog: false });
    this.loadMembers();
    wx.setClipboardData({ data: item.token });
  },

  deleteMember(event) {
    const id = event.currentTarget.dataset.id;
    const next = loadTemporaryKeys().filter((item) => item.id !== id);
    wx.setStorageSync('vehicle_temporary_keys', next);
    this.loadMembers();
    wx.showToast({ title: '已删除', icon: 'success' });
  },

  onShareAppMessage(event) {
    const item = (this.data.members || []).find((member) => member.id === (event.target && event.target.dataset ? event.target.dataset.id : ''));
    if (item) {
      return {
        title: `${item.vehicleName} 临时蓝牙钥匙`,
        path: `/pages/temp-key/temp-key?token=${encodeURIComponent(item.token)}&name=${encodeURIComponent(item.vehicleName)}&exp=${item.expiresAt}&deviceId=${encodeURIComponent(item.deviceId || '')}`,
      };
    }
    return { title: this.pendingShareTitle || '临时蓝牙钥匙', path: this.pendingSharePath || '/pages/members/members' };
  },

  decorateMember(member) {
    return Object.assign({}, member, {
      shareCode: member.token,
      durationText: `${member.hours || 6}小时`,
      expiresText: this.formatDate(member.expiresAt),
      statusText: Number(member.expiresAt) > Date.now() ? '可用' : '已过期',
      statusClass: Number(member.expiresAt) > Date.now() ? 'status active' : 'status expired',
      canShare: true,
    });
  },

  formatDate(value) {
    const date = new Date(Number(value));
    if (!Number.isFinite(date.getTime())) return '时间无效';
    const pad = (number) => `${number}`.padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  },
});
