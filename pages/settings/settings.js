import {
  BUTTON_ICON_PRESETS,
  DEFAULT_SETTINGS,
  PRIMARY_BUTTON_IDS,
  exportButtonScheme,
  importButtonScheme,
  loadControlButtons,
  loadSettings,
  restoreDefaultControlButtonScheme,
  saveControlButtons,
  saveSettings,
} from '../../utils/storage';

Page({
  data: {
    settings: loadSettings(),
    draftSettings: loadSettings(),
    rssiDistanceText: '',
    passwordVisible: false,
    passwordInputPassword: true,
    passwordEyeClass: 'eye-btn',
    buttons: [],
    editableButtonCount: 0,
    iconPresets: [],
    pendingShareText: '',
    sections: {
      keyless: true,
      icons: false,
      share: false,
    },
  },

  onLoad(options = {}) {
    if (wx.showShareMenu) {
      wx.showShareMenu({
        withShareTicket: true,
        menus: ['shareAppMessage'],
      });
    }
    if (options.scheme) {
      this.importSchemeText(decodeURIComponent(options.scheme), false);
    }
  },

  onShow() {
    const settings = loadSettings();
    const buttons = loadControlButtons(true);
    this.setData({
      settings,
      draftSettings: settings,
      rssiDistanceText: this.getRssiDistanceText(settings.rssiThreshold),
      buttons: this.decorateButtons(buttons),
      editableButtonCount: this.getEditableButtonCount(buttons),
      iconPresets: this.decorateIconPresets(BUTTON_ICON_PRESETS),
      pendingShareText: exportButtonScheme(settings, buttons),
    });
  },

  updateSetting(event) {
    const { field } = event.currentTarget.dataset;
    const value = event.detail.value;
    const draftSettings = Object.assign({}, this.data.draftSettings, {
      [field]: value,
    });
    this.setDraftSettingsState(draftSettings);
  },

  updateSwitch(event) {
    const { field } = event.currentTarget.dataset;
    const draftSettings = Object.assign({}, this.data.draftSettings, {
      [field]: event.detail.value,
    });
    this.setDraftSettingsState(draftSettings);
  },

  updateRssi(event) {
    const draftSettings = Object.assign({}, this.data.draftSettings, {
      rssiThreshold: Number(event.detail.value),
    });
    this.setDraftSettingsState(draftSettings);
  },

  togglePasswordVisible() {
    const passwordVisible = !this.data.passwordVisible;
    this.setData({
      passwordVisible,
      passwordInputPassword: !passwordVisible,
      passwordEyeClass: passwordVisible ? 'eye-btn visible' : 'eye-btn',
    });
  },

  toggleSection(event) {
    const { section } = event.currentTarget.dataset;
    if (!section) return;
    this.setData({
      [`sections.${section}`]: !this.data.sections[section],
    });
  },

  saveConfig() {
    this.saveSettingsState(this.data.draftSettings);
    wx.showToast({ title: '配置已保存', icon: 'success' });
  },

  updateButton(event) {
    const { index, field } = event.currentTarget.dataset;
    const buttons = this.data.buttons.slice();
    buttons[index] = Object.assign({}, buttons[index], {
      [field]: event.detail.value,
    });
    this.saveButtonsState(buttons);
  },

  chooseIcon(event) {
    const { index, icon, key, name, command } = event.currentTarget.dataset;
    const buttons = this.data.buttons.slice();
    const patch = {
      icon,
      fallbackIcon: icon,
      iconKey: key,
    };
    if (!buttons[index].name && name) patch.name = name;
    if (!buttons[index].command && command) patch.command = command;
    buttons[index] = Object.assign({}, buttons[index], patch);
    this.saveButtonsState(buttons);
  },

  addButton() {
    this.addPresetButton({
      currentTarget: {
        dataset: {
          key: 'debug',
          name: '调试',
          icon: '/assets/icons/debug.svg',
          command: 'DEBUG',
        },
      },
    });
  },

  addPresetButton(event) {
    const { key, name, icon, command } = event.currentTarget.dataset;
    const buttons = this.data.buttons.concat({
      id: `custom_${Date.now()}`,
      name: name || '',
      icon: icon || '/assets/icons/debug.svg',
      fallbackIcon: icon || '/assets/icons/debug.svg',
      iconKey: key || 'debug',
      command: command || '',
      builtIn: false,
    });
    this.saveButtonsState(buttons);
    wx.showToast({ title: '已添加按钮', icon: 'success' });
  },

  deleteButton(event) {
    const { index } = event.currentTarget.dataset;
    const button = this.data.buttons[index];
    if (!button || button.builtIn) {
      wx.showToast({ title: '固定按钮不能删除', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '删除按钮',
      content: `确定删除“${button.name || '未命名'}”？`,
      success: (res) => {
        if (!res.confirm) return;
        const buttons = this.data.buttons.filter((_, currentIndex) => currentIndex !== index);
        this.saveButtonsState(buttons);
      },
    });
  },

  restoreDefaultScheme() {
    wx.showModal({
      title: '恢复默认方案',
      content: '会恢复为默认方案，仅保留解锁和锁车按钮。',
      success: (res) => {
        if (!res.confirm) return;
        this.setButtonsData(restoreDefaultControlButtonScheme());
        wx.showToast({ title: '已恢复默认', icon: 'success' });
      },
    });
  },

  clearLocalAppData() {
    wx.showModal({
      title: '清空本地小程序数据',
      content: '会清空设备设置、按钮配置、临时授权码和本地缓存，是否继续？',
      confirmText: '清空',
      confirmColor: '#ff6868',
      success: (res) => {
        if (!res.confirm) return;
        wx.clearStorageSync();
        const settings = loadSettings();
        const buttons = loadControlButtons(true);
        this.setData({
          settings,
          draftSettings: settings,
          rssiDistanceText: this.getRssiDistanceText(settings.rssiThreshold),
          buttons: this.decorateButtons(buttons),
          editableButtonCount: this.getEditableButtonCount(buttons),
          pendingShareText: exportButtonScheme(settings, buttons),
          passwordVisible: false,
          passwordInputPassword: true,
          passwordEyeClass: 'eye-btn',
        });
        wx.showToast({ title: '已清空', icon: 'success' });
      },
    });
  },

  prepareShareScheme() {
    const text = this.createSchemeShareText();
    this.setData({ pendingShareText: text });
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: '方案已复制', icon: 'success' });
      },
    });
  },

  importSchemeFromClipboard() {
    wx.getClipboardData({
      success: (res) => {
        this.importSchemeText(res.data, true);
      },
      fail: () => {
        wx.showToast({ title: '读取剪贴板失败', icon: 'none' });
      },
    });
  },

  importSchemeText(text, showInvalidToast) {
    const result = importButtonScheme(text);
    if (!result) {
      if (showInvalidToast) wx.showToast({ title: '不是有效按钮方案', icon: 'none' });
      return false;
    }
    const settings = Object.assign({}, this.data.settings, {
      buttonSchemeName: result.name || this.data.settings.buttonSchemeName,
    });
    this.saveSettingsState(settings);
    this.setButtonsData(result.buttons);
    wx.showToast({ title: '按钮方案已导入', icon: 'success' });
    return true;
  },

  createSchemeShareText() {
    const settings = this.data.settings || loadSettings();
    return exportButtonScheme(settings, this.data.buttons);
  },

  saveSettingsState(settings) {
    const normalized = saveSettings(settings);
    this.setData({
      settings: normalized,
      draftSettings: normalized,
      rssiDistanceText: this.getRssiDistanceText(normalized.rssiThreshold),
      pendingShareText: exportButtonScheme(normalized, this.data.buttons),
    });
  },

  setDraftSettingsState(settings) {
    const threshold = Number(settings.rssiThreshold);
    this.setData({
      draftSettings: settings,
      rssiDistanceText: this.getRssiDistanceText(Number.isFinite(threshold) ? threshold : this.data.settings.rssiThreshold),
      pendingShareText: exportButtonScheme(settings, this.data.buttons),
    });
  },

  saveButtonsState(buttons) {
    const normalized = saveControlButtons(buttons);
    this.setButtonsData(normalized);
  },

  setButtonsData(buttons) {
    this.setData({
      buttons: this.decorateButtons(buttons),
      editableButtonCount: this.getEditableButtonCount(buttons),
      pendingShareText: exportButtonScheme(this.data.settings, buttons),
    });
  },

  decorateButtons(buttons) {
    return buttons.map((button) => {
      const iconKey = button.iconKey || button.id || 'debug';
      const icon = button.icon || button.fallbackIcon || '';
      const iconChips = BUTTON_ICON_PRESETS.map((preset) => ({
        key: preset.key,
        name: preset.name,
        icon: preset.label,
        command: preset.command,
        className: iconKey === preset.key ? 'icon-preset-mini selected' : 'icon-preset-mini',
      }));
      return Object.assign({}, button, {
        cardTypeText: button.builtIn ? '固定按钮' : '自定义按钮',
        cardNameText: button.name || '未命名按钮',
        canDelete: !button.builtIn,
        isFixed: button.builtIn,
        cardClass: button.builtIn ? 'button-card fixed' : 'button-card',
        iconPreviewClass: `icon-preview icon-${iconKey}`,
        iconIsImage: /^https?:\/\//i.test(icon) || icon.indexOf('/') === 0,
        iconText: icon ? icon.slice(0, 2) : '',
        iconChips,
      });
    });
  },

  getEditableButtonCount(buttons) {
    return buttons.filter((button) => !button.builtIn).length;
  },

  decorateIconPresets(presets) {
    return presets.map((preset) => ({
      key: preset.key,
      name: preset.name,
      icon: preset.label,
      command: preset.command,
      className: `preset-icon icon-${preset.key}`,
    }));
  },

  getRssiDistanceText(rssi) {
    const value = Number(rssi);
    if (value >= -45) return '约 0.5 米内';
    if (value >= -55) return '约 1 米内';
    if (value >= -65) return '约 2 米内';
    if (value >= -75) return '约 3-5 米';
    if (value >= -85) return '约 5-8 米';
    return '约 8 米以上';
  },

  onShareAppMessage() {
    const settings = this.data.settings || loadSettings();
    const text = this.data.pendingShareText || this.createSchemeShareText();
    return {
      title: `${settings.buttonSchemeName || DEFAULT_SETTINGS.buttonSchemeName}`,
      path: `/pages/settings/settings?scheme=${encodeURIComponent(text)}`,
      desc: text,
    };
  },
});
