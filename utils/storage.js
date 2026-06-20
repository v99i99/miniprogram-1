export const STORAGE_KEYS = {
  settings: 'vehicle_settings',
  buttons: 'vehicle_buttons',
  authCode: 'vehicle_auth_code',
  activeAuth: 'vehicle_active_auth',
};

export const PRIMARY_BUTTON_IDS = ['unlock', 'lock'];

export const BUTTON_ICON_PRESETS = [
  {
    key: 'windowOpen',
    name: '开窗',
    label: '/assets/icons/window-open.svg',
    command: 'WINDOW_OPEN',
  },
  {
    key: 'windowClose',
    name: '关窗',
    label: '/assets/icons/window-close.svg',
    command: 'WINDOW_CLOSE',
  },
  {
    key: 'trunk',
    name: '开后备箱',
    label: '/assets/icons/trunk.svg',
    command: 'TRUNK_OPEN',
  },
  {
    key: 'locate',
    name: '寻车',
    label: '/assets/icons/locate.svg',
    command: 'FIND_CAR',
  },
  {
    key: 'start',
    name: '一键启动',
    label: '/assets/icons/start.svg',
    command: 'ENGINE_START',
  },
  {
    key: 'horn',
    name: '鸣笛',
    label: '/assets/icons/horn.svg',
    command: 'HORN',
  },
  {
    key: 'debug',
    name: '调试',
    label: '/assets/icons/debug.svg',
    command: 'DEBUG',
  },
];

export const DEFAULT_SETTINGS = {
  targetDeviceName: '',
  targetDeviceMac: '',
  password: '',
  rssiThreshold: -65,
  autoUnlockEnabled: false,
  autoLockEnabled: false,
  autoLockDelaySeconds: 120,
  buttonSchemeName: '日常用车按钮方案',
  buttonShareNote: '适合常用车辆控制按钮',
};

export const DEFAULT_PRIMARY_BUTTONS = [
  {
    id: 'unlock',
    name: '解锁',
    icon: '/assets/icons/unlock.svg',
    fallbackIcon: '/assets/icons/unlock.svg',
    iconKey: 'unlock',
    command: 'UNLOCK',
    builtIn: true,
  },
  {
    id: 'lock',
    name: '锁车',
    icon: '/assets/icons/lock.svg',
    fallbackIcon: '/assets/icons/lock.svg',
    iconKey: 'lock',
    command: 'LOCK',
    builtIn: true,
  },
];

export const DEFAULT_SCHEME_BUTTONS = [
  {
    id: 'window_open',
    name: '开窗',
    icon: '/assets/icons/window-open.svg',
    fallbackIcon: '/assets/icons/window-open.svg',
    iconKey: 'windowOpen',
    command: 'WINDOW_OPEN',
    builtIn: false,
  },
  {
    id: 'window_close',
    name: '关窗',
    icon: '/assets/icons/window-close.svg',
    fallbackIcon: '/assets/icons/window-close.svg',
    iconKey: 'windowClose',
    command: 'WINDOW_CLOSE',
    builtIn: false,
  },
  {
    id: 'trunk',
    name: '开后备箱',
    icon: '/assets/icons/trunk.svg',
    fallbackIcon: '/assets/icons/trunk.svg',
    iconKey: 'trunk',
    command: 'TRUNK_OPEN',
    builtIn: false,
  },
  {
    id: 'locate',
    name: '寻车',
    icon: '/assets/icons/locate.svg',
    fallbackIcon: '/assets/icons/locate.svg',
    iconKey: 'locate',
    command: 'FIND_CAR',
    builtIn: false,
  },
  {
    id: 'start',
    name: '一键启动',
    icon: '/assets/icons/start.svg',
    fallbackIcon: '/assets/icons/start.svg',
    iconKey: 'start',
    command: 'ENGINE_START',
    builtIn: false,
  },
  {
    id: 'horn',
    name: '鸣笛',
    icon: '/assets/icons/horn.svg',
    fallbackIcon: '/assets/icons/horn.svg',
    iconKey: 'horn',
    command: 'HORN',
    builtIn: false,
  },
  {
    id: 'debug',
    name: '调试',
    icon: '/assets/icons/debug.svg',
    fallbackIcon: '/assets/icons/debug.svg',
    iconKey: 'debug',
    command: 'DEBUG',
    builtIn: false,
  },
];

export const DEFAULT_BUTTONS = DEFAULT_PRIMARY_BUTTONS;

export function loadSettings() {
  const saved = safeGet(STORAGE_KEYS.settings, null);
  if (!saved) return normalizeSettings(DEFAULT_SETTINGS);
  return normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, saved || {}));
}

export function saveSettings(settings) {
  const normalized = normalizeSettings(settings || {});
  wx.setStorageSync(STORAGE_KEYS.settings, normalized);
  return normalized;
}

export function loadCustomButtons(includeDrafts = false) {
  return loadControlButtons(includeDrafts).filter((button) => !button.builtIn);
}

export function saveCustomButtons(buttons) {
  const primaryButtons = loadControlButtons(true).filter((button) => PRIMARY_BUTTON_IDS.indexOf(button.id) >= 0);
  return saveControlButtons(primaryButtons.concat(buttons || []));
}

export function loadControlButtons(includeDrafts = false) {
  const storedButtons = safeGet(STORAGE_KEYS.buttons, null);
  const sourceButtons = Array.isArray(storedButtons) ? storedButtons : DEFAULT_BUTTONS;
  if (!Array.isArray(sourceButtons)) return [];
  const normalized = sourceButtons.map(normalizeButton);
  const savedMap = normalized.reduce((map, button) => {
    map[button.id] = button;
    return map;
  }, {});
  const primaryButtons = DEFAULT_PRIMARY_BUTTONS.map((button) => normalizeButton(Object.assign({}, button, savedMap[button.id], { builtIn: true })));
  const actionButtons = normalized
    .filter((button) => PRIMARY_BUTTON_IDS.indexOf(button.id) < 0)
    .map((button) => Object.assign({}, button, { builtIn: false }));
  const seen = {};
  const mergedButtons = primaryButtons.concat(actionButtons.filter((button) => {
    if (seen[button.id]) return false;
    seen[button.id] = true;
    return true;
  }));
  return includeDrafts ? mergedButtons : mergedButtons.filter((button) => button.name);
}

export function saveControlButtons(buttons) {
  const normalized = (Array.isArray(buttons) ? buttons : [])
    .map(normalizeButton);
  wx.setStorageSync(STORAGE_KEYS.buttons, normalized);
  return normalized;
}

export function clearControlButtonScheme() {
  wx.setStorageSync(STORAGE_KEYS.buttons, DEFAULT_PRIMARY_BUTTONS.map(normalizeButton));
  return loadControlButtons(true);
}

export function restoreDefaultControlButtonScheme() {
  wx.setStorageSync(STORAGE_KEYS.buttons, DEFAULT_PRIMARY_BUTTONS.map(normalizeButton));
  return loadControlButtons(true);
}

export function exportButtonScheme(settings = {}, buttons = []) {
  const payloadButtons = (Array.isArray(buttons) ? buttons : [])
    .filter((button) => button && button.name)
    .map((button) => {
      const normalized = normalizeButton(button);
      return [
        normalized.id,
        normalized.name,
        normalized.iconKey,
        normalized.builtIn ? 1 : 0,
      ];
    });
  const payload = [
    1,
    `${settings.buttonSchemeName || DEFAULT_SETTINGS.buttonSchemeName}`.trim(),
    payloadButtons,
  ];
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const checksum = bytesToHex(sha256Bytes(stringToBytes(encoded))).slice(0, 6);
  return `VBS1.${encoded}.${checksum}`;
}

export function importButtonScheme(text) {
  const rawText = `${text || ''}`.trim();
  const match = rawText.match(/VBS1\.([0-9A-Za-z_-]+)\.([0-9A-Fa-f]{6})/);
  if (!match) return null;

  const checksum = bytesToHex(sha256Bytes(stringToBytes(match[1]))).slice(0, 6);
  if (checksum !== match[2].toUpperCase()) return null;

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(match[1]));
  } catch (error) {
    return null;
  }

  const version = Array.isArray(payload) ? payload[0] : payload.v;
  const schemeName = Array.isArray(payload) ? payload[1] : payload.n;
  const payloadButtons = Array.isArray(payload) ? payload[2] : payload.b;
  if (version !== 1 || !Array.isArray(payloadButtons)) return null;
  const buttons = payloadButtons
    .map((item, index) => {
      if (!Array.isArray(item) || item.length < 3) return null;
      const id = `${item[0] || `custom_${Date.now()}_${index}`}`.trim();
      const name = `${item[1] || ''}`.trim();
      const iconKey = normalizeIconKey(item[2]);
      const legacyHasCommand = typeof item[3] === 'string';
      const command = `${legacyHasCommand ? item[3] : commandForIconKey(iconKey, name)}`.trim();
      const builtInValue = legacyHasCommand ? item[4] : item[3];
      const builtIn = Boolean(builtInValue) && PRIMARY_BUTTON_IDS.indexOf(id) >= 0;
      if (!name) return null;
      return normalizeButton({
        id,
        name,
        iconKey,
        icon: normalizeIconPath('', iconKey),
        fallbackIcon: normalizeIconPath('', iconKey),
        command,
        builtIn,
      });
    })
    .filter(Boolean);

  const hasUnlock = buttons.some((button) => button.id === 'unlock' || button.name === '解锁' || `${button.command || ''}`.toUpperCase() === 'UNLOCK');
  const hasLock = buttons.some((button) => button.id === 'lock' || button.name === '锁车' || `${button.command || ''}`.toUpperCase() === 'LOCK');
  if (!buttons.length || !hasUnlock || !hasLock) return null;

  const savedButtons = saveControlButtons(buttons);
  return {
    name: `${schemeName || DEFAULT_SETTINGS.buttonSchemeName}`.trim(),
    buttons: savedButtons,
  };
}

export function loadAuthCode() {
  const auth = safeGet(STORAGE_KEYS.authCode, null);
  if (!auth || !auth.code || !auth.expiresAt || Number(auth.expiresAt) <= Date.now()) {
    return null;
  }
  return auth;
}

export function saveAuthCode(auth) {
  wx.setStorageSync(STORAGE_KEYS.authCode, auth);
  return auth;
}

export function loadActiveAuth() {
  const auth = safeGet(STORAGE_KEYS.activeAuth, null);
  if (!auth || !auth.code || !auth.expiresAt || Number(auth.expiresAt) <= Date.now()) {
    return null;
  }
  return auth;
}

export function saveActiveAuth(auth) {
  wx.setStorageSync(STORAGE_KEYS.activeAuth, auth);
  return auth;
}

export function clearActiveAuth() {
  wx.removeStorageSync(STORAGE_KEYS.activeAuth);
}

export function validateAuthCode(inputCode, options = {}) {
  const parsed = parseTemporaryAuthToken(inputCode);
  if (!parsed) return null;
  const verifier = typeof options === 'string'
    ? {}
    : (options || {});
  const code = parsed.code || normalizeAuthToken(inputCode).replace(/-/g, '');
  const optionExpiresAt = Number(verifier.expiresAt || verifier.exp);
  const expiresAt = Number.isFinite(optionExpiresAt) && optionExpiresAt > 0
    ? optionExpiresAt
    : (parsed.expiresAt || Date.now() + 24 * 60 * 60 * 1000);
  if (expiresAt <= Date.now()) return null;
  return {
    code,
    expiresAt,
    temporaryPassword: code,
    actionScope: parsed.scope || 'A',
    validHours: parsed.validHours || Number(verifier.hours || verifier.h || 0) || 0,
  };
}

export function getConnectionPassword(settings = {}) {
  return getConnectionCredential(settings).password;
}

export function getConnectionCredential(settings = {}) {
  const fixedPassword = `${settings.password || ''}`.trim();
  if (fixedPassword) {
    return {
      password: fixedPassword,
      mode: 'admin',
    };
  }

  const activeAuth = loadActiveAuth();
  if (activeAuth && activeAuth.temporaryPassword) {
    return {
      password: activeAuth.temporaryPassword,
      mode: 'temporary',
    };
  }
  if (activeAuth && activeAuth.code) {
    return {
      password: activeAuth.code,
      mode: 'temporary',
    };
  }

  return {
    password: '',
    mode: 'none',
  };
}

export function createAuthCode(validMinutes = 60, options = {}) {
  const settings = typeof options === 'string' ? {} : (options || {});
  const adminPassword = `${settings.password || settings.adminPassword || ''}`.trim();
  if (!adminPassword) return null;
  const actionScope = normalizeActionScope(settings.actionScope || settings.authActionScope || 'A');
  const validHours = normalizeAuthWindowHours(validMinutes);
  const now = Number(settings.now || Date.now());
  const slot = getChinaTimeSlot(now, validHours);
  const expiresAt = getChinaSlotEndTime(now, validHours);
  const code = createDynamicAuthCode(adminPassword, validHours, slot);
  return {
    code,
    createdAt: Date.now(),
    expiresAt,
    validMinutes: validHours * 60,
    validHours,
    temporaryPassword: code,
    actionScope,
    slot,
  };
}

export function formatExpireTime(expiresAt) {
  if (!expiresAt) return '--';
  const date = new Date(Number(expiresAt));
  const pad = (value) => `${value}`.padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function safeGet(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value === '' || value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function normalizeSettings(settings) {
  const threshold = Number(settings.rssiThreshold);
  const autoLockDelaySeconds = Number(settings.autoLockDelaySeconds);
  const hasDeviceName = Object.prototype.hasOwnProperty.call(settings, 'targetDeviceName');
  return {
    targetDeviceName: hasDeviceName ? `${settings.targetDeviceName || ''}`.trim() : DEFAULT_SETTINGS.targetDeviceName,
    targetDeviceMac: normalizeDeviceAddress(settings.targetDeviceMac),
    password: `${settings.password || ''}`,
    rssiThreshold: Number.isFinite(threshold) ? Math.max(-100, Math.min(-20, threshold)) : DEFAULT_SETTINGS.rssiThreshold,
    autoUnlockEnabled: Boolean(settings.autoUnlockEnabled),
    autoLockEnabled: Boolean(settings.autoLockEnabled),
    autoLockDelaySeconds: Number.isFinite(autoLockDelaySeconds)
      ? Math.max(10, Math.min(1800, Math.round(autoLockDelaySeconds)))
      : DEFAULT_SETTINGS.autoLockDelaySeconds,
    buttonSchemeName: `${settings.buttonSchemeName || DEFAULT_SETTINGS.buttonSchemeName}`.trim(),
    buttonShareNote: `${settings.buttonShareNote || DEFAULT_SETTINGS.buttonShareNote}`.trim(),
  };
}

function hmacSha256Hex(key, message) {
  const blockSize = 64;
  let keyBytes = stringToBytes(key);
  if (keyBytes.length > blockSize) keyBytes = sha256Bytes(keyBytes);
  while (keyBytes.length < blockSize) keyBytes.push(0);

  const outerKey = [];
  const innerKey = [];
  for (let i = 0; i < blockSize; i += 1) {
    outerKey[i] = keyBytes[i] ^ 0x5c;
    innerKey[i] = keyBytes[i] ^ 0x36;
  }
  const innerHash = sha256Bytes(innerKey.concat(stringToBytes(message)));
  return bytesToHex(sha256Bytes(outerKey.concat(innerHash)));
}

function parseTemporaryAuthToken(code) {
  const normalized = normalizeAuthToken(code);
  const compact = normalized.replace(/-/g, '');
  if (/^\d{6}$/.test(compact)) {
    return {
      version: 4,
      code: compact,
      expiresAt: 0,
      scope: 'A',
    };
  }

  const matureMatch = compact.match(/^K([A-Z])([0-9A-Z]+)([A-Z2-9]{2})([0-9A-F]{6})$/);
  if (matureMatch) {
    const expiresSlot = parseInt(matureMatch[2], 36);
    if (!Number.isFinite(expiresSlot)) return null;
    return {
      version: 2,
      expiresAt: expiresSlot * 60 * 1000,
      scope: normalizeActionScope(matureMatch[1]),
      slotText: matureMatch[2],
      nonce: matureMatch[3],
      mac: matureMatch[4],
    };
  }

  const shortMatch = normalized.indexOf('TMP-') === 0 ? null : compact.match(/^T([0-9A-Z]+)([A-Z2-9]{2})([0-9A-F]{6})$/);
  if (shortMatch) {
    const expiresSlot = parseInt(shortMatch[1], 36);
    if (!Number.isFinite(expiresSlot)) return null;
    return {
      version: 1,
      expiresAt: expiresSlot * 60 * 1000,
      scope: 'A',
      slotText: shortMatch[1],
      nonce: shortMatch[2],
      mac: shortMatch[3],
    };
  }

  const match = normalized.match(/^TMP-([0-9A-Z]+)-([0-9A-Z]{4})-([0-9A-F]{12})$/);
  if (!match) return null;
  const expiresSlot = parseInt(match[1], 36);
  if (!Number.isFinite(expiresSlot)) return null;
  return {
    version: 1,
    expiresAt: expiresSlot * 60 * 1000,
    scope: 'A',
    slotText: match[1],
    nonce: match[2],
    mac: match[3],
  };
}

function normalizeAuthToken(code) {
  return `${code || ''}`.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeAuthWindowHours(validMinutes) {
  const hours = Number(validMinutes) > 24 ? Number(validMinutes) / 60 : Number(validMinutes);
  if (hours <= 6) return 6;
  if (hours <= 12) return 12;
  return 24;
}

function getChinaTimeSlot(epochMs, hours) {
  const windowMs = hours * 60 * 60 * 1000;
  const chinaOffsetMs = 8 * 60 * 60 * 1000;
  return Math.floor((Number(epochMs) + chinaOffsetMs) / windowMs);
}

function getChinaSlotEndTime(epochMs, hours) {
  const windowMs = hours * 60 * 60 * 1000;
  const chinaOffsetMs = 8 * 60 * 60 * 1000;
  const slot = getChinaTimeSlot(epochMs, hours);
  return (slot + 1) * windowMs - chinaOffsetMs;
}

function createDynamicAuthCode(adminPassword, hours, slot) {
  const mac = hmacSha256Hex(adminPassword, `SMARTKEY|V1|${hours}|${slot}`);
  const value = parseInt(mac.slice(0, 8), 16) % 1000000;
  return `${value}`.padStart(6, '0');
}

function createAuthMessage(deviceId, scope, slotText, nonce) {
  return `${normalizeDeviceId(deviceId)}|${normalizeActionScope(scope)}|${slotText}|${nonce}`;
}

function normalizeActionScope(value) {
  const scope = `${value || 'A'}`.trim().toUpperCase();
  if (scope === 'UNLOCK') return 'U';
  if (scope === 'LOCK') return 'L';
  if (scope === 'ALL') return 'A';
  return /^[A-Z]$/.test(scope) ? scope : 'A';
}

function createCode(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function sha256Bytes(bytes) {
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const data = bytes.slice();
  const bitLength = data.length * 8;
  data.push(0x80);
  while ((data.length % 64) !== 56) data.push(0);
  for (let i = 7; i >= 0; i -= 1) data.push((bitLength / Math.pow(2, i * 8)) & 0xff);

  for (let offset = 0; offset < data.length; offset += 64) {
    const w = new Array(64);
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotateRight(w[i - 15], 7) ^ rotateRight(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotateRight(w[i - 2], 17) ^ rotateRight(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (hh + s1 + ch + k[i] + w[i]) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const result = [];
  h.forEach((word) => {
    result.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
  });
  return result;
}

function rotateRight(value, bits) {
  return (value >>> bits) | (value << (32 - bits));
}

function stringToBytes(text) {
  const encoded = encodeURIComponent(`${text || ''}`);
  const bytes = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.substr(i + 1, 2), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return bytes;
}

function bytesToHex(bytes) {
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function base64UrlEncode(text) {
  const bytes = stringToBytes(text);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    output += chars[(triple >> 18) & 63];
    output += chars[(triple >> 12) & 63];
    output += i + 1 < bytes.length ? chars[(triple >> 6) & 63] : '=';
    output += i + 2 < bytes.length ? chars[triple & 63] : '=';
  }
  return output.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(text) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let input = `${text || ''}`.replace(/-/g, '+').replace(/_/g, '/');
  while (input.length % 4) input += '=';
  const bytes = [];
  for (let i = 0; i < input.length; i += 4) {
    const a = chars.indexOf(input[i]);
    const b = chars.indexOf(input[i + 1]);
    const c = input[i + 2] === '=' ? -1 : chars.indexOf(input[i + 2]);
    const d = input[i + 3] === '=' ? -1 : chars.indexOf(input[i + 3]);
    if (a < 0 || b < 0 || (c < 0 && input[i + 2] !== '=') || (d < 0 && input[i + 3] !== '=')) {
      throw new Error('Invalid base64');
    }
    const triple = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    bytes.push((triple >> 16) & 0xff);
    if (c >= 0) bytes.push((triple >> 8) & 0xff);
    if (d >= 0) bytes.push(triple & 0xff);
  }
  return bytesToString(bytes);
}

function bytesToString(bytes) {
  return decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
}

function normalizeButton(button) {
  const id = button.id || `custom_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const rawIcon = `${button.icon || ''}`.trim();
  const rawFallbackIcon = `${button.fallbackIcon || ''}`.trim();
  const iconKey = normalizeIconKey(button.iconKey || rawIcon || rawFallbackIcon || id);
  const icon = normalizeIconPath(rawIcon, iconKey);
  const fallbackIcon = normalizeIconPath(rawFallbackIcon, iconKey);
  let name = `${button.name || ''}`.trim();
  let command = `${button.command || ''}`.trim();
  if (iconKey === 'debug' && name === '测试') name = '调试';
  if (command.toUpperCase() === 'TEST') command = 'DEBUG';
  if (command.toUpperCase() === 'UNLOC') command = 'UNLOCK';
  return {
    id,
    name,
    icon,
    fallbackIcon,
    iconKey,
    command,
    builtIn: Boolean(button.builtIn),
  };
}

function normalizeIconKey(value) {
  const icon = `${value || ''}`.trim();
  const aliases = {
    unlock: 'unlock',
    lock: 'lock',
    trunk: 'trunk',
    locate: 'locate',
    start: 'start',
    windowOpen: 'windowOpen',
    windowClose: 'windowClose',
    horn: 'horn',
    test: 'debug',
    debug: 'debug',
    '/assets/icons/unlock.svg': 'unlock',
    '/assets/icons/lock.svg': 'lock',
    '/assets/icons/trunk.svg': 'trunk',
    '/assets/icons/locate.svg': 'locate',
    '/assets/icons/start.svg': 'start',
    '/assets/icons/window-open.svg': 'windowOpen',
    '/assets/icons/window-close.svg': 'windowClose',
    '/assets/icons/horn.svg': 'horn',
    '/assets/icons/test.svg': 'debug',
    '/assets/icons/debug.svg': 'debug',
    '开': 'unlock',
    '锁': 'lock',
    '箱': 'trunk',
    '寻': 'locate',
    '灯': 'locate',
    '启': 'start',
    '窗': 'windowOpen',
    '鸣': 'horn',
    '测': 'debug',
    '调': 'debug',
  };
  return aliases[icon] || icon || 'debug';
}

function normalizeIconPath(value, iconKey) {
  const icon = `${value || ''}`.trim();
  if (icon === '/assets/icons/test.svg') return '/assets/icons/debug.svg';
  if (/^https?:\/\//i.test(icon) || icon.indexOf('/') === 0) return icon;
  const iconPaths = {
    unlock: '/assets/icons/unlock.svg',
    lock: '/assets/icons/lock.svg',
    trunk: '/assets/icons/trunk.svg',
    locate: '/assets/icons/locate.svg',
    start: '/assets/icons/start.svg',
    windowOpen: '/assets/icons/window-open.svg',
    windowClose: '/assets/icons/window-close.svg',
    horn: '/assets/icons/horn.svg',
    test: '/assets/icons/debug.svg',
    debug: '/assets/icons/debug.svg',
  };
  return iconPaths[iconKey] || icon || iconPaths.debug;
}

function commandForIconKey(iconKey, name = '') {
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
  return aliases[iconKey] || aliases[`${name || ''}`.trim()] || '';
}

function normalizeDeviceAddress(value) {
  return `${value || ''}`.trim().toUpperCase();
}

function normalizeDeviceId(value) {
  return `${value || ''}`.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function normalizeSecret(value) {
  return `${value || ''}`.trim().toUpperCase().replace(/\s+/g, '');
}
