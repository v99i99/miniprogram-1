export const STORAGE_KEYS = {
  settings: 'vehicle_settings',
  devices: 'vehicle_devices',
  currentDeviceId: 'vehicle_current_device_id',
  buttons: 'vehicle_buttons',
  buttonsByDevice: 'vehicle_buttons_by_device',
  authCode: 'vehicle_auth_code',
  activeAuth: 'vehicle_active_auth',
  homeActions: 'vehicle_home_actions',
  homeActionsByDevice: 'vehicle_home_actions_by_device',
  temporaryKeys: 'vehicle_temporary_keys',
};

export const PRIMARY_BUTTON_IDS = ['unlock', 'trunk', 'lock'];

export const HOME_ACTION_PRESETS = [
  { id: 'window_open', name: '开窗', icon: '/assets/icons/window-open.svg', fallbackIcon: '/assets/icons/window-open.svg', iconKey: 'windowOpen', command: '开窗', builtIn: false },
  { id: 'window_close', name: '关窗', icon: '/assets/icons/window-close.svg', fallbackIcon: '/assets/icons/window-close.svg', iconKey: 'windowClose', command: '关窗', builtIn: false },
  { id: 'locate', name: '寻车', icon: '/assets/icons/locate.svg', fallbackIcon: '/assets/icons/locate.svg', iconKey: 'locate', command: '寻车', builtIn: false },
];

export const BUTTON_ICON_PRESETS = [
  { key: 'windowOpen', name: '开窗', label: '/assets/icons/window-open.svg', command: '开窗' },
  { key: 'windowClose', name: '关窗', label: '/assets/icons/window-close.svg', command: '关窗' },
  { key: 'trunk', name: '开后备箱', label: '/assets/icons/trunk.svg', command: '开后备箱' },
  { key: 'locate', name: '寻车', label: '/assets/icons/locate.svg', command: '寻车' },
  { key: 'start', name: '一键启动', label: '/assets/icons/start.svg', command: '一键启动' },
  { key: 'horn', name: '鸣笛', label: '/assets/icons/horn.svg', command: '鸣笛' },
  { key: 'debug', name: '调试', label: '/assets/icons/debug.svg', command: 'DEBUG_ON' },
];

export const DEFAULT_SETTINGS = {
  deviceId: '',
  targetDeviceName: '',
  targetDeviceMac: '',
  password: '',
  vehicleName: '',
  rssiThreshold: -65,
  autoUnlockEnabled: false,
  autoLockEnabled: false,
  keylessPowerOffEnabled: true,
  keylessHeartbeatSeconds: 3,
  buttonSchemeName: '日常用车按钮方案',
  buttonShareNote: '适合常用车辆控制按钮',
};

export const DEFAULT_PRIMARY_BUTTONS = [
  { id: 'unlock', name: '解锁车辆', icon: '/assets/icons/unlock.svg', fallbackIcon: '/assets/icons/unlock.svg', iconKey: 'unlock', command: '开锁', builtIn: true },
  { id: 'trunk', name: '开后备箱', icon: '/assets/icons/trunk.svg', fallbackIcon: '/assets/icons/trunk.svg', iconKey: 'trunk', command: '开后备箱', builtIn: true },
  { id: 'lock', name: '锁定车辆', icon: '/assets/icons/lock.svg', fallbackIcon: '/assets/icons/lock.svg', iconKey: 'lock', command: '锁车', builtIn: true },
];

export const DEFAULT_SCHEME_BUTTONS = DEFAULT_PRIMARY_BUTTONS.concat(HOME_ACTION_PRESETS);
export const DEFAULT_BUTTONS = DEFAULT_PRIMARY_BUTTONS;

export function loadSettings() {
  const devices = loadDevices();
  const currentDeviceId = loadCurrentDeviceId();
  const currentDevice = devices.find((item) => item.deviceId === currentDeviceId) || devices[0] || null;
  if (currentDevice) return normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, currentDevice));
  return normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, safeGet(STORAGE_KEYS.settings, {}) || {}));
}

export function saveSettings(settings) {
  const normalized = normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, settings || {}));
  if (normalized.targetDeviceMac) {
    const next = upsertDevice(normalized);
    wx.setStorageSync(STORAGE_KEYS.settings, next);
    return next;
  }
  wx.setStorageSync(STORAGE_KEYS.settings, normalized);
  return normalized;
}

export function loadDevices() {
  const stored = safeGet(STORAGE_KEYS.devices, []);
  const legacy = safeGet(STORAGE_KEYS.settings, null);
  const list = Array.isArray(stored) ? stored.map(normalizeSettings).filter((item) => item.targetDeviceMac) : [];
  if (list.length) return dedupeDevices(list);
  const legacyDevice = legacy ? normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, legacy)) : null;
  if (legacyDevice && legacyDevice.targetDeviceMac) {
    const next = [legacyDevice];
    wx.setStorageSync(STORAGE_KEYS.devices, next);
    wx.setStorageSync(STORAGE_KEYS.currentDeviceId, legacyDevice.deviceId);
    return next;
  }
  return [];
}

export function saveDevices(devices = [], currentDeviceId = '') {
  const normalized = dedupeDevices((Array.isArray(devices) ? devices : []).map((item) => normalizeSettings(item)).filter((item) => item.targetDeviceMac));
  wx.setStorageSync(STORAGE_KEYS.devices, normalized);
  const activeId = currentDeviceId || (normalized[0] && normalized[0].deviceId) || '';
  if (activeId) wx.setStorageSync(STORAGE_KEYS.currentDeviceId, activeId);
  else wx.removeStorageSync(STORAGE_KEYS.currentDeviceId);
  const current = normalized.find((item) => item.deviceId === activeId) || normalized[0] || Object.assign({}, DEFAULT_SETTINGS);
  wx.setStorageSync(STORAGE_KEYS.settings, current);
  return normalized;
}

export function loadCurrentDeviceId() {
  return `${safeGet(STORAGE_KEYS.currentDeviceId, '') || ''}`.trim().toUpperCase();
}

export function getCurrentDevice() {
  return loadSettings();
}

export function setCurrentDevice(deviceId) {
  const nextId = `${deviceId || ''}`.trim().toUpperCase();
  const devices = loadDevices();
  const target = devices.find((item) => item.deviceId === nextId || item.targetDeviceMac === nextId);
  if (!target) return null;
  wx.setStorageSync(STORAGE_KEYS.currentDeviceId, target.deviceId);
  wx.setStorageSync(STORAGE_KEYS.settings, target);
  return target;
}

export function upsertDevice(device = {}) {
  const normalized = normalizeSettings(device);
  if (!normalized.targetDeviceMac) return normalized;
  const devices = loadDevices();
  const index = devices.findIndex((item) => item.deviceId === normalized.deviceId || item.targetDeviceMac === normalized.targetDeviceMac);
  if (index >= 0) devices[index] = Object.assign({}, devices[index], normalized);
  else devices.unshift(normalized);
  saveDevices(devices, normalized.deviceId);
  return normalized;
}

export function removeDevice(deviceId) {
  const targetId = `${deviceId || ''}`.trim().toUpperCase();
  const next = loadDevices().filter((item) => item.deviceId !== targetId && item.targetDeviceMac !== targetId);
  const fallbackId = next[0] ? next[0].deviceId : '';
  saveDevices(next, fallbackId);
  if (!next.length) wx.setStorageSync(STORAGE_KEYS.settings, Object.assign({}, DEFAULT_SETTINGS));
  return next;
}

export function loadTemporaryKeys() {
  const keys = safeGet(STORAGE_KEYS.temporaryKeys, []);
  return Array.isArray(keys) ? keys.filter((item) => item && item.token && Number(item.expiresAt) > Date.now()) : [];
}

export function saveTemporaryKey(key) {
  const keys = loadTemporaryKeys().filter((item) => item.id !== key.id);
  keys.unshift(key);
  wx.setStorageSync(STORAGE_KEYS.temporaryKeys, keys.slice(0, 20));
  return keys;
}

export function loadHomeActionIds() {
  const current = loadSettings();
  const byDevice = safeGet(STORAGE_KEYS.homeActionsByDevice, {});
  if (current.deviceId && byDevice && Array.isArray(byDevice[current.deviceId])) {
    return byDevice[current.deviceId].filter((id) => HOME_ACTION_PRESETS.some((item) => item.id === id));
  }
  const ids = safeGet(STORAGE_KEYS.homeActions, []);
  return Array.isArray(ids) ? ids.filter((id) => HOME_ACTION_PRESETS.some((item) => item.id === id)) : [];
}

export function loadHomeActionButtons() {
  const ids = loadHomeActionIds();
  return HOME_ACTION_PRESETS.filter((button) => ids.indexOf(button.id) >= 0).map(normalizeButton);
}

export function saveHomeActionButtons(ids) {
  const validIds = HOME_ACTION_PRESETS.map((item) => item.id);
  const sourceIds = Array.isArray(ids) ? ids : [];
  const normalized = sourceIds.filter((id, index) => validIds.indexOf(id) >= 0 && sourceIds.indexOf(id) === index);
  const current = loadSettings();
  if (current.deviceId) {
    const byDevice = Object.assign({}, safeGet(STORAGE_KEYS.homeActionsByDevice, {}) || {});
    byDevice[current.deviceId] = normalized;
    wx.setStorageSync(STORAGE_KEYS.homeActionsByDevice, byDevice);
  }
  wx.setStorageSync(STORAGE_KEYS.homeActions, normalized);
  return normalized;
}

export function loadControlButtons(includeDrafts = false) {
  const current = loadSettings();
  const byDevice = safeGet(STORAGE_KEYS.buttonsByDevice, {});
  const storedButtons = current.deviceId && byDevice ? byDevice[current.deviceId] : safeGet(STORAGE_KEYS.buttons, null);
  const stored = Array.isArray(storedButtons) ? storedButtons.map(normalizeButton) : [];
  const map = stored.reduce((result, button) => {
    result[button.id] = button;
    return result;
  }, {});
  const primary = DEFAULT_PRIMARY_BUTTONS.map((button) => normalizeButton(Object.assign({}, button, map[button.id], { builtIn: true })));
  const custom = loadHomeActionButtons().map((button) => Object.assign({}, button, { builtIn: false }));
  const merged = primary.concat(custom);
  return includeDrafts ? merged : merged.filter((button) => button.name);
}

export function saveControlButtons(buttons) {
  const normalized = (Array.isArray(buttons) ? buttons : []).map(normalizeButton);
  const current = loadSettings();
  if (current.deviceId) {
    const byDevice = Object.assign({}, safeGet(STORAGE_KEYS.buttonsByDevice, {}) || {});
    byDevice[current.deviceId] = normalized;
    wx.setStorageSync(STORAGE_KEYS.buttonsByDevice, byDevice);
  }
  wx.setStorageSync(STORAGE_KEYS.buttons, normalized);
  return normalized;
}

export function loadCustomButtons(includeDrafts = false) {
  return loadControlButtons(includeDrafts).filter((button) => !button.builtIn);
}

export function saveCustomButtons(buttons) {
  saveHomeActionButtons((buttons || []).map((button) => button.id));
  return loadCustomButtons(true);
}

export function clearControlButtonScheme() {
  saveControlButtons(DEFAULT_PRIMARY_BUTTONS.map(normalizeButton));
  saveHomeActionButtons([]);
  return loadControlButtons(true);
}

export function restoreDefaultControlButtonScheme() {
  return clearControlButtonScheme();
}

export function exportButtonScheme(settings = {}, buttons = []) {
  const payload = JSON.stringify({ v: 1, n: settings.buttonSchemeName || DEFAULT_SETTINGS.buttonSchemeName, b: buttons });
  return `VBS1.${encodeURIComponent(payload)}`;
}

export function importButtonScheme(text) {
  const raw = `${text || ''}`.trim();
  if (raw.indexOf('VBS1.') !== 0) return null;
  try {
    const payload = JSON.parse(decodeURIComponent(raw.slice(5)));
    const buttons = Array.isArray(payload.b) ? payload.b.map(normalizeButton) : [];
    if (!buttons.length) return null;
    return { name: payload.n || DEFAULT_SETTINGS.buttonSchemeName, buttons: saveControlButtons(buttons) };
  } catch (error) {
    return null;
  }
}

export function loadAuthCode() {
  const auth = safeGet(STORAGE_KEYS.authCode, null);
  return auth && auth.code && Number(auth.expiresAt) > Date.now() ? auth : null;
}

export function saveAuthCode(auth) {
  wx.setStorageSync(STORAGE_KEYS.authCode, auth);
  return auth;
}

export function loadActiveAuth() {
  const auth = safeGet(STORAGE_KEYS.activeAuth, null);
  return auth && auth.code && Number(auth.expiresAt) > Date.now() ? auth : null;
}

export function saveActiveAuth(auth) {
  wx.setStorageSync(STORAGE_KEYS.activeAuth, auth);
  return auth;
}

export function clearActiveAuth() {
  wx.removeStorageSync(STORAGE_KEYS.activeAuth);
}

export function validateAuthCode(inputCode, options = {}) {
  const code = `${inputCode || ''}`.trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const expiresAt = Number(options.expiresAt || options.exp) || Date.now() + 24 * 60 * 60 * 1000;
  if (expiresAt <= Date.now()) return null;
  return { code, expiresAt, temporaryPassword: code, actionScope: options.actionScope || 'A', validHours: Number(options.hours || 24) };
}

export function createAuthCode(validMinutes = 60, options = {}) {
  const password = `${options.password || options.adminPassword || ''}`.trim();
  if (!password) return null;
  const expiresAt = Date.now() + Math.max(1, Number(validMinutes) || 60) * 60 * 1000;
  const seed = `${password}|${Math.floor(expiresAt / 60000)}`;
  const code = `${Math.abs(hashText(seed)) % 1000000}`.padStart(6, '0');
  return { code, createdAt: Date.now(), expiresAt, validMinutes, validHours: Math.ceil(validMinutes / 60), temporaryPassword: code, actionScope: options.actionScope || 'A' };
}

export function formatExpireTime(expiresAt) {
  if (!expiresAt) return '--';
  const date = new Date(Number(expiresAt));
  const pad = (value) => `${value}`.padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getConnectionPassword(settings = {}) {
  return getConnectionCredential(settings).password;
}

export function getConnectionCredential(settings = {}) {
  const password = `${settings.password || ''}`.trim();
  if (password) return { password, mode: 'admin' };
  const auth = loadActiveAuth();
  if (auth && (auth.temporaryPassword || auth.code)) return { password: auth.temporaryPassword || auth.code, mode: 'temporary' };
  return { password: '', mode: 'none' };
}

function normalizeSettings(settings) {
  const threshold = Number(settings.rssiThreshold);
  const mac = `${settings.targetDeviceMac || settings.deviceId || ''}`.trim().toUpperCase();
  const vehicleName = `${settings.vehicleName || settings.targetDeviceName || ''}`.trim();
  return {
    deviceId: mac,
    targetDeviceName: `${settings.targetDeviceName || vehicleName}`.trim(),
    targetDeviceMac: mac,
    password: `${settings.password || ''}`,
    vehicleName,
    rssiThreshold: Number.isFinite(threshold) ? Math.max(-100, Math.min(-20, threshold)) : DEFAULT_SETTINGS.rssiThreshold,
    autoUnlockEnabled: Boolean(settings.autoUnlockEnabled),
    autoLockEnabled: Boolean(settings.autoLockEnabled),
    keylessPowerOffEnabled: settings.keylessPowerOffEnabled !== false,
    keylessHeartbeatSeconds: Math.max(2, Math.min(6, Number(settings.keylessHeartbeatSeconds) || DEFAULT_SETTINGS.keylessHeartbeatSeconds)),
    buttonSchemeName: `${settings.buttonSchemeName || DEFAULT_SETTINGS.buttonSchemeName}`.trim(),
    buttonShareNote: `${settings.buttonShareNote || DEFAULT_SETTINGS.buttonShareNote}`.trim(),
  };
}

function dedupeDevices(devices) {
  const seen = {};
  return devices.filter((item) => {
    const key = item.deviceId || item.targetDeviceMac;
    if (!key || seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

function normalizeButton(button = {}) {
  const id = `${button.id || `custom_${Date.now()}`}`.trim();
  const iconKey = normalizeIconKey(button.iconKey || button.icon || id);
  const command = normalizeCommandCode(button.command || commandForIconKey(iconKey, button.name));
  return {
    id,
    name: `${button.name || nameForCommand(command) || ''}`.trim(),
    icon: normalizeIconPath(button.icon, iconKey),
    fallbackIcon: normalizeIconPath(button.fallbackIcon, iconKey),
    iconKey,
    command,
    builtIn: Boolean(button.builtIn) && PRIMARY_BUTTON_IDS.indexOf(id) >= 0,
  };
}

function normalizeCommandCode(value) {
  const rawText = `${value || ''}`.trim();
  const raw = rawText.toUpperCase();
  const compact = raw.replace(/[\s_-]/g, '');
  const aliases = {
    U: '开锁', UNLOCK: '开锁', 开锁: '开锁', 解锁: '开锁', 解锁车辆: '开锁',
    L: '锁车', LOCK: '锁车', 锁车: '锁车', 锁定车辆: '锁车',
    T: '开后备箱', TRUNK: '开后备箱', TRUNKOPEN: '开后备箱', 开后备箱: '开后备箱',
    O: '开窗', WINDOWOPEN: '开窗', WINOPEN: '开窗', 开窗: '开窗',
    C: '关窗', WINDOWCLOSE: '关窗', WINCLOSE: '关窗', 关窗: '关窗', 关窗户: '关窗',
    F: '寻车', FINDCAR: '寻车', LOCATE: '寻车', 寻车: '寻车',
    E: '一键启动', ENGINESTART: '一键启动', START: '一键启动', 一键启动: '一键启动', 启动: '一键启动',
    H: '鸣笛', HORN: '鸣笛', 鸣笛: '鸣笛', 喇叭: '鸣笛',
    DEBUG: 'DEBUG_ON', DEBUGON: 'DEBUG_ON', DEBUG_ON: 'DEBUG_ON', 调试: 'DEBUG_ON', 开启调试: 'DEBUG_ON',
    DEBUGOFF: 'DEBUG_OFF', DEBUG_OFF: 'DEBUG_OFF', 关闭调试: 'DEBUG_OFF',
  };
  return aliases[rawText] || aliases[raw] || aliases[compact] || rawText;
}

function normalizeIconKey(value) {
  const icon = `${value || ''}`.trim();
  const aliases = {
    unlock: 'unlock', lock: 'lock', trunk: 'trunk', locate: 'locate', start: 'start', horn: 'horn', debug: 'debug',
    windowOpen: 'windowOpen', windowClose: 'windowClose', window_open: 'windowOpen', window_close: 'windowClose',
    '/assets/icons/unlock.svg': 'unlock', '/assets/icons/lock.svg': 'lock', '/assets/icons/trunk.svg': 'trunk',
    '/assets/icons/locate.svg': 'locate', '/assets/icons/start.svg': 'start', '/assets/icons/horn.svg': 'horn',
    '/assets/icons/debug.svg': 'debug', '/assets/icons/window-open.svg': 'windowOpen', '/assets/icons/window-close.svg': 'windowClose',
  };
  return aliases[icon] || icon || 'debug';
}

function normalizeIconPath(value, iconKey) {
  const icon = `${value || ''}`.trim();
  if (/^https?:\/\//i.test(icon) || icon.indexOf('/') === 0) return icon;
  const paths = {
    unlock: '/assets/icons/unlock.svg', lock: '/assets/icons/lock.svg', trunk: '/assets/icons/trunk.svg', locate: '/assets/icons/locate.svg',
    start: '/assets/icons/start.svg', horn: '/assets/icons/horn.svg', debug: '/assets/icons/debug.svg',
    windowOpen: '/assets/icons/window-open.svg', windowClose: '/assets/icons/window-close.svg',
  };
  return paths[iconKey] || paths.debug;
}

function commandForIconKey(iconKey, name = '') {
  const aliases = {
    unlock: '开锁', lock: '锁车', trunk: '开后备箱', locate: '寻车', start: '一键启动', horn: '鸣笛', debug: 'DEBUG_ON', windowOpen: '开窗', windowClose: '关窗',
    解锁车辆: '开锁', 解锁: '开锁', 开锁: '开锁', 锁定车辆: '锁车', 锁车: '锁车', 开后备箱: '开后备箱', 开窗: '开窗', 关窗: '关窗', 寻车: '寻车', 一键启动: '一键启动', 鸣笛: '鸣笛', 调试: 'DEBUG_ON',
  };
  return aliases[iconKey] || aliases[`${name || ''}`.trim()] || '';
}

function nameForCommand(command) {
  const names = { 开锁: '解锁车辆', 锁车: '锁定车辆', 开后备箱: '开后备箱', 寻车: '寻车', 开窗: '开窗', 关窗: '关窗', 一键启动: '一键启动', 鸣笛: '鸣笛', DEBUG_ON: '调试' };
  return names[command] || '';
}

function safeGet(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value === '' || value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function hashText(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return hash;
}
