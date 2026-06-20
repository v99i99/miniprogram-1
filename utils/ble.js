import { getConnectionCredential } from './storage';

const CONTROL_SERVICE_UUID = 'FFE0';
const TIME_SERVICE_UUID = 'A001';
const TIME_CHAR_UUID = 'A002';
const BLUETOOTH_BASE_UUID_SUFFIX = '00001000800000805F9B34FB';

let adapterReady = false;
let discoveryTimer = null;
let connectedDeviceId = '';
let connectedDeviceName = '';
let activeServiceId = '';
let activeCharacteristicId = '';
let activeNotifyCharacteristicId = '';
let timeServiceId = '';
let timeCharacteristicId = '';
let statusListener = null;
let connectionStateListenerReady = false;
let notifyListenerReady = false;
let scanSessionId = 0;
let pendingAck = null;

export function onStatusChange(listener) {
  statusListener = listener;
  if (connectionStateListenerReady) return;
  connectionStateListenerReady = true;
  wx.onBLEConnectionStateChange((res) => {
    if (!res.connected && res.deviceId === connectedDeviceId) {
      connectedDeviceId = '';
      connectedDeviceName = '';
      activeServiceId = '';
      activeCharacteristicId = '';
      activeNotifyCharacteristicId = '';
      timeServiceId = '';
      timeCharacteristicId = '';
      rejectPendingAck(new Error('蓝牙连接已断开'));
    }
    notifyStatus(res.connected);
  });
}

export function getConnectionInfo() {
  return {
    connected: Boolean(connectedDeviceId),
    deviceId: connectedDeviceId,
    deviceName: connectedDeviceName,
    serviceId: activeServiceId,
    characteristicId: activeCharacteristicId,
    notifyCharacteristicId: activeNotifyCharacteristicId,
    timeServiceId,
    timeCharacteristicId,
  };
}

export function readConnectedRssi() {
  if (!connectedDeviceId) {
    return Promise.reject(new Error('请先连接智慧钥匙设备'));
  }
  return callWx('getBLEDeviceRSSI', {
    deviceId: connectedDeviceId,
  }).then((res) => {
    const value = typeof res.RSSI === 'number' ? res.RSSI : res.rssi;
    if (typeof value !== 'number') {
      throw new Error('未读取到蓝牙信号');
    }
    return value;
  });
}

export function initBluetooth() {
  if (adapterReady) return Promise.resolve();
  return callWx('openBluetoothAdapter').then(() => {
    adapterReady = true;
    ensureNotifyListener();
  });
}

export function startScan({ targetName = '', targetDeviceMac = '', onFound } = {}) {
  scanSessionId += 1;
  const currentScanSessionId = scanSessionId;
  const expectedName = `${targetName || ''}`.trim();
  const expectedAddress = normalizeAddress(targetDeviceMac);
  return initBluetooth()
    .then(() => callWx('startBluetoothDevicesDiscovery', {
      allowDuplicatesKey: true,
      interval: 500,
    }))
    .then(() => {
      wx.onBluetoothDeviceFound((res) => {
        if (currentScanSessionId !== scanSessionId) return;
        const devices = (res.devices || [])
          .map(normalizeDevice)
          .filter((device) => device.name || device.localName);
        devices.forEach((device) => {
          const displayName = device.name || device.localName || '';
          const nameMatched = !expectedName || displayName.indexOf(expectedName) !== -1;
          const addressMatched = !expectedAddress || normalizeAddress(device.deviceId) === expectedAddress;
          if (nameMatched && addressMatched) {
            onFound && onFound(device);
          }
        });
      });
      clearTimeout(discoveryTimer);
      discoveryTimer = setTimeout(() => {
        stopScan();
      }, 12000);
    });
}

export function stopScan() {
  scanSessionId += 1;
  clearTimeout(discoveryTimer);
  discoveryTimer = null;
  if (!adapterReady) return Promise.resolve();
  return callWx('stopBluetoothDevicesDiscovery').catch(() => {});
}

export function connectDevice(device, settings = {}) {
  const deviceId = typeof device === 'string' ? device : device.deviceId;
  const deviceName = typeof device === 'string'
    ? settings.targetDeviceName
    : (device.name || device.localName || settings.targetDeviceName || '智慧钥匙设备');

  if (!deviceId) {
    return Promise.reject(new Error('缺少设备 ID'));
  }

  return initBluetooth()
    .then(() => stopScan())
    .then(() => callWx('createBLEConnection', { deviceId, timeout: 10000 }))
    .then(() => requestBleMtu(deviceId))
    .then(() => {
      connectedDeviceId = deviceId;
      connectedDeviceName = deviceName;
      notifyStatus(true);
      return resolveWritableCharacteristic(deviceId, settings);
    })
    .then((target) => enableNotifyIfPresent(deviceId, target))
    .then((target) => {
      activeServiceId = target.serviceId;
      activeCharacteristicId = target.characteristicId;
      activeNotifyCharacteristicId = target.notifyEnabled ? target.notifyCharacteristicId : '';
      return resolveTimeCharacteristic(deviceId)
        .then((timeTarget) => {
          timeServiceId = timeTarget.serviceId;
          timeCharacteristicId = timeTarget.characteristicId;
        })
        .catch(() => {
          timeServiceId = '';
          timeCharacteristicId = '';
        })
        .then(() => target);
    })
    .then(() => {
      notifyStatus(true);
      return getConnectionInfo();
    });
}

export function disconnectDevice() {
  if (!connectedDeviceId) return Promise.resolve();
  const deviceId = connectedDeviceId;
  return callWx('closeBLEConnection', { deviceId })
    .catch(() => {})
    .then(() => {
      connectedDeviceId = '';
      connectedDeviceName = '';
      activeServiceId = '';
      activeCharacteristicId = '';
      activeNotifyCharacteristicId = '';
      timeServiceId = '';
      timeCharacteristicId = '';
      rejectPendingAck(new Error('蓝牙连接已断开'));
      notifyStatus(false);
    });
}

export function sendCommand(command, settings = {}, options = {}) {
  if (!connectedDeviceId) {
    return Promise.reject(new Error('请先连接智慧钥匙设备'));
  }

  const credential = getConnectionCredential(settings);
  const payload = credential.password && !isHexCommand(command)
    ? createCredentialPayload(credential, command)
    : `${command}`;

  return writePayload(payload, settings, options);
}

export function sendAdminCommand(command, settings = {}) {
  const adminPassword = `${settings.password || ''}`.trim();
  if (!adminPassword) {
    return Promise.reject(new Error('请先配置管理员密码'));
  }
  return writePayload(`A|${adminPassword}|${command}`, settings);
}

function requestBleMtu(deviceId) {
  if (typeof wx.setBLEMTU !== 'function') return Promise.resolve(false);
  return callWx('setBLEMTU', {
    deviceId,
    mtu: 185,
  }).then(() => true).catch(() => false);
}

function writePayload(payload, settings = {}, options = {}) {
  if (!connectedDeviceId) {
    return Promise.reject(new Error('请先连接智慧钥匙设备'));
  }

  const serviceId = activeServiceId;
  const characteristicId = activeCharacteristicId;
  if (!serviceId || !characteristicId) {
    return Promise.reject(new Error('未找到可写 BLE 特征值'));
  }

  const commandName = extractCommandName(payload);
  const shouldWaitAck = options.waitAck !== false && Boolean(activeNotifyCharacteristicId) && !isHexCommand(payload);
  if (shouldWaitAck && pendingAck) {
    return Promise.reject(new Error('上一条指令还在等待设备确认'));
  }
  const ackPromise = shouldWaitAck
    ? waitForAck(commandName, getAckTimeout(commandName))
    : Promise.resolve({
      ok: true,
      type: 'WRITE_ONLY',
      command: commandName,
      message: '设备未提供回调，仅确认写入成功',
      raw: '',
    });

  return callWx('writeBLECharacteristicValue', {
    deviceId: connectedDeviceId,
    serviceId,
    characteristicId,
    value: commandToArrayBuffer(payload),
  })
    .then(() => ackPromise)
    .catch((error) => {
      if (shouldWaitAck) clearPendingAck();
      throw error;
    });
}

export function createCredentialPayload(credential, command) {
  const password = `${credential.password || ''}`.trim();
  const rawCommand = `${command || ''}`.trim();
  const normalizedCommand = normalizeCommandName(rawCommand);
  const role = credential.mode === 'admin' ? 'A' : 'U';
  return `${role}|${password}|${rawCommand || normalizedCommand}`;
}

export function commandToArrayBuffer(command) {
  const text = `${command || ''}`.trim();
  if (isHexCommand(text)) {
    const hex = text.replace(/\s+/g, '').replace(/^0x/i, '');
    const typedArray = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      typedArray[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    return typedArray.buffer;
  }

  const encoded = encodeURIComponent(text);
  const bytes = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.substr(i + 1, 2), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes).buffer;
}

export function isHexCommand(command) {
  const text = `${command || ''}`.trim();
  const hex = text.replace(/\s+/g, '').replace(/^0x/i, '');
  return hex.length > 0 && hex.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(hex);
}

export function syncDeviceTime(epochMs = Date.now()) {
  if (!connectedDeviceId) {
    return Promise.reject(new Error('请先连接智慧钥匙设备'));
  }
  if (!timeServiceId || !timeCharacteristicId) {
    return Promise.reject(new Error('未找到时间同步 BLE 特征值'));
  }
  const normalizedEpoch = Math.round(Number(epochMs));
  if (!Number.isFinite(normalizedEpoch) || normalizedEpoch <= 0) {
    return Promise.reject(new Error('时间数据无效'));
  }
  return callWx('writeBLECharacteristicValue', {
    deviceId: connectedDeviceId,
    serviceId: timeServiceId,
    characteristicId: timeCharacteristicId,
    value: commandToArrayBuffer(`${normalizedEpoch}`),
  }).then(() => true);
}

function resolveWritableCharacteristic(deviceId) {
  return callWx('getBLEDeviceServices', { deviceId })
    .then((res) => {
      const services = (res.services || []).filter((service) => service.isPrimary);
      const controlServices = services.filter((service) => uuidMatches(service.uuid, CONTROL_SERVICE_UUID));
      const fallbackServices = services.filter((service) => (
        !uuidMatches(service.uuid, CONTROL_SERVICE_UUID) && !uuidMatches(service.uuid, TIME_SERVICE_UUID)
      ));
      return findWritableCharacteristic(deviceId, controlServices.concat(fallbackServices));
    });
}

function resolveTimeCharacteristic(deviceId) {
  return callWx('getBLEDeviceServices', { deviceId })
    .then((res) => {
      const service = (res.services || []).find((item) => uuidMatches(item.uuid, TIME_SERVICE_UUID));
      if (!service) return Promise.reject(new Error('未找到时间同步 BLE 服务'));
      return callWx('getBLEDeviceCharacteristics', {
        deviceId,
        serviceId: service.uuid,
      }).then((charRes) => {
        const characteristic = (charRes.characteristics || []).find((item) => {
          const props = item.properties || {};
          return uuidMatches(item.uuid, TIME_CHAR_UUID) && (props.write || props.writeNoResponse);
        });
        if (!characteristic) return Promise.reject(new Error('未找到时间同步 BLE 特征值'));
        return {
          serviceId: service.uuid,
          characteristicId: characteristic.uuid,
        };
      });
    });
}

function findWritableCharacteristic(deviceId, services) {
  let chain = Promise.reject(new Error('未找到可写 BLE 服务'));
  services.forEach((service) => {
    chain = chain.catch(() => callWx('getBLEDeviceCharacteristics', {
      deviceId,
      serviceId: service.uuid,
    }).then((res) => {
      const characteristics = res.characteristics || [];
      const writeCharacteristic = characteristics.find((item) => {
        const props = item.properties || {};
        return props.write || props.writeNoResponse;
      });
      if (!writeCharacteristic) {
        return Promise.reject(new Error('当前服务无可写特征值'));
      }
      const notifyCharacteristic = characteristics.find((item) => {
        const props = item.properties || {};
        return props.notify || props.indicate;
      });
      return {
        serviceId: service.uuid,
        characteristicId: writeCharacteristic.uuid,
        notifyCharacteristicId: notifyCharacteristic ? notifyCharacteristic.uuid : '',
      };
    }));
  });
  return chain;
}

function enableNotifyIfPresent(deviceId, target) {
  if (!target.notifyCharacteristicId) {
    return Promise.resolve(Object.assign({}, target, { notifyEnabled: false }));
  }
  ensureNotifyListener();
  return callWx('notifyBLECharacteristicValueChange', {
    deviceId,
    serviceId: target.serviceId,
    characteristicId: target.notifyCharacteristicId,
    state: true,
  })
    .then(() => Object.assign({}, target, { notifyEnabled: true }))
    .catch(() => Object.assign({}, target, { notifyEnabled: false }));
}

function waitForAck(command, timeoutMs) {
  if (pendingAck) {
    return Promise.reject(new Error('上一条指令还在等待设备确认'));
  }

  return new Promise((resolve, reject) => {
    pendingAck = {
      command: normalizeAckCommand(command),
      resolve,
      reject,
      timer: setTimeout(() => {
        const waitingCommand = pendingAck ? pendingAck.command : command;
        pendingAck = null;
        reject(new Error(`${waitingCommand || '指令'} 未收到设备确认`));
      }, timeoutMs),
    };
  });
}

function rejectPendingAck(error) {
  if (!pendingAck) return;
  clearTimeout(pendingAck.timer);
  const reject = pendingAck.reject;
  pendingAck = null;
  reject(error);
}

function clearPendingAck() {
  if (!pendingAck) return;
  clearTimeout(pendingAck.timer);
  pendingAck = null;
}

function resolvePendingAck(ack) {
  if (!pendingAck) return;
  const expected = pendingAck.command;
  const current = normalizeAckCommand(ack.command);
  if (expected && current && expected !== current && current !== 'UNKNOWN') return;
  clearTimeout(pendingAck.timer);
  const resolve = pendingAck.resolve;
  const reject = pendingAck.reject;
  pendingAck = null;

  if (ack.ok) {
    resolve(ack);
    return;
  }
  reject(new Error(formatAckError(ack.message) || `${ack.command || '指令'} 执行失败`));
}

function ensureNotifyListener() {
  if (notifyListenerReady) return;
  notifyListenerReady = true;
  wx.onBLECharacteristicValueChange((res) => {
    if (res.deviceId && connectedDeviceId && res.deviceId !== connectedDeviceId) return;
    const text = arrayBufferToString(res.value).trim();
    if (!text) return;
    resolvePendingAck(parseAck(text));
  });
}

function parseAck(text) {
  const parts = `${text || ''}`.split('|');
  const type = `${parts[0] || ''}`.toUpperCase();
  const command = normalizeAckCommand(parts[1] || '');
  const message = normalizeAckMessage(parts.slice(2).join('|') || text);
  return {
    ok: type === 'OK' || type === 'DONE',
    type,
    command,
    message,
    raw: text,
  };
}

function formatAckError(message) {
  const text = `${message || ''}`.toUpperCase();
  const messages = {
    ADMIN_AUTH_FAILED: '管理员密码不对',
    AUTH_MISMATCH: '动态授权码不匹配，请确认管理员密码一致并重新生成',
    AUTH_FORMAT: '授权码格式不正确',
    TIME_NOSYNC: 'ESP32 时间未同步，请重新连接后再试',
    AUTH_UNKNOWN: '临时授权码未写入设备或已被清除',
    ADMIN: '需要管理员密码',
    UNKNOWN: 'ESP32 不支持这个指令',
    Q: '指令已排队',
    LIVE: '设备在线',
    AP_ON: '已开启 WiFi AP 调试，请连接 SmartKey-Config，密码 12345678，访问 http://192.168.4.1',
    AUTH_SIGNATURE: '授权码签名不匹配，请检查小程序设备编号和 deviceSecret 是否与 ESP32 网页一致，并重新生成授权码',
    AUTH_DEVICE_SECRET: 'ESP32 未配置有效 deviceSecret',
    AUTH_TOKEN_FORMAT: '授权码格式不正确',
    AUTH_TOKEN_TIME: '授权码时间字段无效',
    AUTH_TIME_NOT_SYNCED: 'ESP32 时间未同步，请重新连接后再试',
    AUTH_EXPIRED: '授权码已过期',
    AUTH_LOCAL_FORMAT: '临时授权码格式不正确',
    AUTH_LOCAL_UNKNOWN: '临时授权码未写入设备或已被清除',
    AUTH_LOCAL_EXPIRED: '临时授权码已过期',
    AUTH_DYNAMIC_FORMAT: '动态授权码必须是 6 位数字',
    AUTH_DYNAMIC_MISMATCH: '动态授权码不匹配，请确认管理员密码一致并重新生成',
    BAD_CODE: '临时授权码格式不正确',
    TIME_BACKWARD: '设备时间回退被拒绝',
    BAD_PAYLOAD: '蓝牙指令格式错误',
    UNKNOWN_COMMAND: 'ESP32 不支持这个指令',
    BAD_GPIO: 'GPIO 配置无效',
    QUEUE_FULL: '设备指令队列已满',
  };
  return messages[text] || message || '';
}

function extractCommandName(payload) {
  const text = `${payload || ''}`.trim();
  const parts = text.split('|');
  const command = parts.length >= 3 && /^(A|U)$/i.test(parts[0])
    ? parts.slice(2).join('|')
    : (parts.length >= 2 ? parts.slice(1).join('|') : text);
  const colon = command.indexOf(':');
  return normalizeAckCommand(`${colon >= 0 ? command.slice(0, colon) : command}`.trim());
}

function normalizeCommandName(command) {
  const text = `${command || ''}`.trim();
  const colon = text.indexOf(':');
  const head = normalizeAckCommand(colon >= 0 ? text.slice(0, colon) : text);
  return head + (colon >= 0 ? text.slice(colon) : '');
}

function normalizeAckMessage(message) {
  const text = `${message || ''}`.trim();
  const upper = text.toUpperCase();
  const messages = {
    OK: 'OK',
    Q: 'QUEUED',
    已接收: '已接收',
    LIVE: 'ALIVE',
    AP: 'AP_ON',
    AM: 'AUTH_MISMATCH',
    AF: 'AUTH_FORMAT',
    TN: 'TIME_NOSYNC',
    EX: 'AUTH_EXPIRED',
    AU: 'AUTH_UNKNOWN',
    UK: 'UNKNOWN_COMMAND',
    BP: 'BAD_PAYLOAD',
    BG: 'BAD_GPIO',
    QF: 'QUEUE_FULL',
    QR: 'QUEUE_NOT_READY',
    BT: 'BAD_TIME',
    BV: 'BAD_VALUE',
    NF: 'NOT_FOUND',
    AP_ON: '已开启 WiFi AP 调试，请连接 SmartKey-Config，密码 12345678，访问 http://192.168.4.1',
    AUTH_MISMATCH: 'AUTH_MISMATCH',
    AUTH_FORMAT: 'AUTH_FORMAT',
    TIME_NOSYNC: 'TIME_NOSYNC',
    AUTH_EXPIRED: 'AUTH_EXPIRED',
    AUTH_UNKNOWN: 'AUTH_UNKNOWN',
    ADMIN_AUTH_FAILED: 'ADMIN_AUTH_FAILED',
    ADMIN: 'ADMIN',
    UNKNOWN: 'UNKNOWN',
  };
  return messages[upper] || text;
}

function normalizeAckCommand(command) {
  const raw = `${command || ''}`.trim();
  const upper = raw.toUpperCase();
  const compact = upper.replace(/[\s_-]/g, '');
  const aliases = {
    U: 'UNLOCK',
    UNLOCK: 'UNLOCK',
    解锁: 'UNLOCK',
    L: 'LOCK',
    LOCK: 'LOCK',
    锁车: 'LOCK',
    T: 'TRUNK_OPEN',
    TRUNK: 'TRUNK_OPEN',
    TRUNKOPEN: 'TRUNK_OPEN',
    后备箱: 'TRUNK_OPEN',
    开后备箱: 'TRUNK_OPEN',
    O: 'WINDOW_OPEN',
    WINDOWOPEN: 'WINDOW_OPEN',
    WIDOWOPEN: 'WINDOW_OPEN',
    WINOPEN: 'WINDOW_OPEN',
    开窗: 'WINDOW_OPEN',
    C: 'WINDOW_CLOSE',
    WINDOWCLOSE: 'WINDOW_CLOSE',
    WINCLOSE: 'WINDOW_CLOSE',
    关窗: 'WINDOW_CLOSE',
    F: 'FIND_CAR',
    FINDCAR: 'FIND_CAR',
    LOCATE: 'FIND_CAR',
    寻车: 'FIND_CAR',
    E: 'ENGINE_START',
    ENGINESTART: 'ENGINE_START',
    START: 'ENGINE_START',
    一键启动: 'ENGINE_START',
    启动: 'ENGINE_START',
    H: 'HORN',
    HORN: 'HORN',
    鸣笛: 'HORN',
    喇叭: 'HORN',
    P: 'PING',
    PING: 'PING',
    PRESENCE: 'PING',
    心跳: 'PING',
    D: 'DEBUG',
    DEBUG: 'DEBUG',
    DEBUGAPON: 'DEBUG',
    调试: 'DEBUG',
    A: 'CONFIG_AWAY',
    CONFIGAWAY: 'CONFIG_AWAY',
    AWAY: 'CONFIG_AWAY',
    离车锁车: 'CONFIG_AWAY',
    时间同步: 'TIME_SYNC',
    临时授权: 'GRANT',
    删除授权: 'REVOKE',
    清空授权: 'CLEAR_GRANTS',
    恢复默认动作: 'RESET_ACTIONS',
    重启: 'REBOOT',
    关闭调试: 'DEBUG_AP_OFF',
  };
  return aliases[raw] || aliases[compact] || upper;
}

function isActionCommand(command) {
  return [
    'UNLOCK',
    'LOCK',
    'TRUNK_OPEN',
    'WINDOW_OPEN',
    'WINDOW_CLOSE',
    'FIND_CAR',
    'ENGINE_START',
    'HORN',
  ].indexOf(command) >= 0;
}

function getAckTimeout(command) {
  const name = `${command || ''}`.toUpperCase();
  if (name === 'WINDOW_OPEN' || name === 'WINDOW_CLOSE') return 12000;
  return 5000;
}

function arrayBufferToString(buffer) {
  const bytes = new Uint8Array(buffer || []);
  const encoded = Array.prototype.map.call(bytes, (byte) => `%${byte.toString(16).padStart(2, '0')}`).join('');
  try {
    return decodeURIComponent(encoded);
  } catch (error) {
    return String.fromCharCode.apply(null, bytes);
  }
}

function callWx(name, options = {}) {
  return new Promise((resolve, reject) => {
    wx[name](Object.assign({}, options, {
      success: resolve,
      fail: (error) => {
        reject(new Error(error.errMsg || `${name} failed`));
      },
    }));
  });
}

function normalizeDevice(device) {
  return Object.assign({}, device, {
    name: device.name || device.localName || '',
    localName: device.localName || device.name || '',
    rssi: typeof device.RSSI === 'number' ? device.RSSI : device.rssi,
  });
}

function notifyStatus(connected) {
  statusListener && statusListener(Object.assign(getConnectionInfo(), { connected }));
}

function normalizeAddress(value) {
  return `${value || ''}`.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

function normalizeUuid(value) {
  return `${value || ''}`.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

function uuidMatches(value, expected) {
  const uuid = normalizeUuid(value);
  const target = normalizeUuid(expected);
  if (!uuid || !target) return false;
  if (uuid === target) return true;
  if (target.length === 4) {
    return uuid === `0000${target}${BLUETOOTH_BASE_UUID_SUFFIX}`;
  }
  return false;
}
