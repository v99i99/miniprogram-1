import { hmacSha256Hex, randomNonce } from './crypto';

const CONTROL_SERVICE_UUID = 'FFE0';
const WRITE_CHAR_UUID = 'FFE1';
const NOTIFY_CHAR_UUID = 'FFE2';
const TIME_SERVICE_UUID = 'A001';
const TIME_CHAR_UUID = 'A002';
const CONFIG_SERVICE_UUID = 'B001';
const DEVICE_INFO_CHAR_UUID = 'B002';
const KEYLESS_CONFIG_CHAR_UUID = 'B003';
const BLUETOOTH_BASE_UUID_SUFFIX = '00001000800000805F9B34FB';

let adapterReady = false;
let discoveryTimer = null;
let connectedDeviceId = '';
let connectedDeviceName = '';
let activeServiceId = '';
let activeCharacteristicId = '';
let activeNotifyCharacteristicId = '';
let activeAckReadCharacteristicId = '';
let timeServiceId = '';
let timeCharacteristicId = '';
let statusListener = null;
let eventListener = null;
let connectionStateListenerReady = false;
let notifyListenerReady = false;
let scanSessionId = 0;
const pendingAcks = new Map();
const pendingReads = new Map();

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
      activeAckReadCharacteristicId = '';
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
    ackReadCharacteristicId: activeAckReadCharacteristicId,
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

export function startScan({ targetName = '', targetDeviceMac = '', serviceUuid = '', onFound } = {}) {
  scanSessionId += 1;
  const currentScanSessionId = scanSessionId;
  const expectedName = `${targetName || ''}`.trim();
  const expectedRawAddress = `${targetDeviceMac || ''}`.trim();
  const expectedAddress = normalizeAddress(targetDeviceMac);
  const expectedServiceUuid = normalizeUuid(serviceUuid);
  return initBluetooth()
    .then(() => callWx('startBluetoothDevicesDiscovery', {
      allowDuplicatesKey: true,
      interval: 500,
      services: expectedServiceUuid ? [serviceUuid] : undefined,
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
          const addressMatched = !expectedRawAddress || device.deviceId === expectedRawAddress || normalizeAddress(device.deviceId) === expectedAddress;
          const services = (device.advertisServiceUUIDs || device.advertisServiceUuids || []).map(normalizeUuid);
          const serviceMatched = !expectedServiceUuid || !services.length || services.some((uuid) => uuidMatches(uuid, expectedServiceUuid));
          if (nameMatched && addressMatched && serviceMatched) {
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
    ? (settings.vehicleName || settings.targetDeviceName)
    : (device.name || device.localName || settings.vehicleName || settings.targetDeviceName || '智慧钥匙设备');

  if (!deviceId) {
    return Promise.reject(new Error('缺少设备 ID'));
  }

  return initBluetooth()
    .then(() => stopScan())
    .then(() => callWx('createBLEConnection', { deviceId, timeout: 10000 }))
    .catch((error) => {
      if (`${error && error.message || error}`.toLowerCase().indexOf('already connect') >= 0) return true;
      throw error;
    })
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
      activeAckReadCharacteristicId = target.ackReadCharacteristicId || target.notifyCharacteristicId || '';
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
      return syncDeviceTime(Date.now()).catch(() => false).then(() => getConnectionInfo());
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
      activeAckReadCharacteristicId = '';
      timeServiceId = '';
      timeCharacteristicId = '';
      rejectPendingAck(new Error('蓝牙连接已断开'));
      notifyStatus(false);
    });
}

export function sendAdminCommand(command, settings = {}, options = {}) {
  const adminPassword = `${settings.password || ''}`.trim();
  if (!adminPassword) {
    return Promise.reject(new Error('请先配置管理员密码'));
  }
  const commandText = formatCommandPayload(command);
  const ackCommandName = normalizeCommandName(command);
  const reqId = createRequestId(ackCommandName);
  return writePayload(`A|${reqId}|${commandText}|${adminPassword}`, settings, Object.assign({}, options, { reqId, commandName: ackCommandName }));
}

export function onBleEvent(listener) {
  eventListener = listener;
}

export function sendTemporaryCommand(token, command, settings = {}, options = {}) {
  const text = `${token || ''}`.trim();
  if (!text) return Promise.reject(new Error('请先输入临时密钥'));
  const commandText = formatCommandPayload(command);
  const ackCommandName = normalizeCommandName(command);
  const reqId = createRequestId(ackCommandName);
  return writePayload(`U|${reqId}|${text}|${commandText}`, settings, Object.assign({}, options, { reqId, commandName: ackCommandName }));
}

export function createTemporaryToken(settings = {}, hours = 6) {
  const adminPassword = `${settings.password || ''}`.trim();
  if (!adminPassword) return null;
  const expiresAt = Date.now() + Math.max(1, Number(hours) || 6) * 60 * 60 * 1000;
  const nonce = randomNonce(8);
  const body = `temp|v1|${expiresAt}|${nonce}|开锁,锁车`;
  const signature = hmacSha256Hex(adminPassword, body).slice(0, 16);
  return {
    token: `TK1.${expiresAt}.${nonce}.${signature}`,
    expiresAt,
    permissions: ['开锁', '锁车'],
  };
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

  const commandName = options.commandName || extractCommandName(payload);
  const reqId = options.reqId || '';
  const shouldWaitAck = options.waitAck !== false && !isHexCommand(payload);
  console.log('[BLE][TX]', payload);
  if (shouldWaitAck && !activeNotifyCharacteristicId && !activeAckReadCharacteristicId) {
    return Promise.reject(new Error('未找到智慧钥匙确认回包特征 FFE2/FFE1'));
  }
  if (shouldWaitAck && reqId && pendingAcks.has(reqId)) {
    return Promise.reject(new Error('上一条同标识指令还在等待设备确认'));
  }
  let ackPromise = Promise.resolve({
      ok: true,
      type: 'WRITE_ONLY',
      command: commandName,
      message: '设备未提供回调，仅确认写入成功',
      raw: '',
    });
  if (shouldWaitAck && activeNotifyCharacteristicId) {
    ackPromise = waitForAck(reqId, commandName, getAckTimeout(commandName), options.onProgress);
  } else if (shouldWaitAck) {
    ackPromise = delay(250).then(() => readAckFallback(reqId, commandName));
  }

  return callWx('writeBLECharacteristicValue', {
    deviceId: connectedDeviceId,
    serviceId,
    characteristicId,
    value: commandToArrayBuffer(payload),
  })
    .then(() => ackPromise.catch((error) => readAckFallback(reqId, commandName).catch(() => {
      throw error;
    })))
    .catch((error) => {
      if (shouldWaitAck && reqId) clearPendingAck(reqId);
      throw error;
    });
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

export function readDeviceInfo(deviceId = connectedDeviceId) {
  return readCharacteristicText(deviceId, CONFIG_SERVICE_UUID, DEVICE_INFO_CHAR_UUID).then((text) => {
    const parts = `${text || ''}`.split('|');
    const type = `${parts[0] || ''}`.toUpperCase();
    return {
      raw: text,
      type,
      deviceName: parts[1] || '',
      adminConfigured: `${parts[2] || ''}`.toUpperCase() === 'ADMIN',
      firmwareVersion: parts[3] || '',
      hardwareModel: parts[4] || '',
      buildStamp: parts[5] || '',
    };
  });
}

export function readKeylessConfig(deviceId = connectedDeviceId) {
  return readCharacteristicText(deviceId, CONFIG_SERVICE_UUID, KEYLESS_CONFIG_CHAR_UUID).then((text) => {
    const parts = `${text || ''}`.split('|');
    return {
      raw: text,
      enabled: parts[0] === '1',
      autoLockEnabled: parts[1] === '1',
      powerOffEnabled: parts[2] === '1',
      rssiThreshold: Number(parts[3]),
    };
  });
}

function readCharacteristicText(deviceId, serviceUuid, charUuid) {
  if (!connectedDeviceId) {
    return Promise.reject(new Error('请先连接智慧钥匙设备'));
  }
  const targetDeviceId = deviceId || connectedDeviceId;
  return resolveReadableCharacteristic(targetDeviceId, serviceUuid, charUuid)
    .then((target) => {
      const valuePromise = waitForReadValue(targetDeviceId, target.characteristicId);
      return callWx('readBLECharacteristicValue', {
        deviceId: targetDeviceId,
        serviceId: target.serviceId,
        characteristicId: target.characteristicId,
      }).then(() => valuePromise);
    });
}

function resolveWritableCharacteristic(deviceId) {
  return callWx('getBLEDeviceServices', { deviceId })
    .then((res) => {
      const services = (res.services || []).filter((service) => service.isPrimary);
      const controlService = services.find((service) => uuidMatches(service.uuid, CONTROL_SERVICE_UUID));
      if (!controlService) {
        return Promise.reject(new Error('未找到智慧钥匙控制服务 FFE0'));
      }
      return callWx('getBLEDeviceCharacteristics', {
        deviceId,
        serviceId: controlService.uuid,
      }).then((charRes) => {
        const characteristics = charRes.characteristics || [];
        const writeCharacteristic = characteristics.find((item) => {
          const props = item.properties || {};
          return uuidMatches(item.uuid, WRITE_CHAR_UUID) && (props.write || props.writeNoResponse);
        });
        if (!writeCharacteristic) {
          return Promise.reject(new Error('未找到智慧钥匙写入特征 FFE1'));
        }
        const notifyCharacteristic = characteristics.find((item) => {
          const props = item.properties || {};
          return uuidMatches(item.uuid, NOTIFY_CHAR_UUID) && (props.notify || props.indicate);
        }) || characteristics.find((item) => {
          const props = item.properties || {};
          return uuidMatches(item.uuid, WRITE_CHAR_UUID) && (props.notify || props.indicate);
        });
        const ackReadCharacteristic = characteristics.find((item) => (
          uuidMatches(item.uuid, NOTIFY_CHAR_UUID) && ((item.properties || {}).read)
        )) || characteristics.find((item) => (
          uuidMatches(item.uuid, WRITE_CHAR_UUID) && ((item.properties || {}).read)
        )) || notifyCharacteristic;
        if (!notifyCharacteristic && !ackReadCharacteristic) {
          return Promise.reject(new Error('未找到智慧钥匙确认回包特征 FFE2/FFE1'));
        }
        return {
          serviceId: controlService.uuid,
          characteristicId: writeCharacteristic.uuid,
          notifyCharacteristicId: notifyCharacteristic ? notifyCharacteristic.uuid : '',
          ackReadCharacteristicId: ackReadCharacteristic ? ackReadCharacteristic.uuid : '',
        };
      });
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

function resolveReadableCharacteristic(deviceId, serviceUuid, charUuid) {
  return callWx('getBLEDeviceServices', { deviceId })
    .then((res) => {
      const service = (res.services || []).find((item) => uuidMatches(item.uuid, serviceUuid));
      if (!service) return Promise.reject(new Error('未找到智慧钥匙配置 BLE 服务'));
      return callWx('getBLEDeviceCharacteristics', {
        deviceId,
        serviceId: service.uuid,
      }).then((charRes) => {
        const characteristic = (charRes.characteristics || []).find((item) => uuidMatches(item.uuid, charUuid));
        if (!characteristic) return Promise.reject(new Error('未找到智慧钥匙配置 BLE 特征值'));
        return {
          serviceId: service.uuid,
          characteristicId: characteristic.uuid,
        };
      });
    });
}

function waitForReadValue(deviceId, characteristicId) {
  return new Promise((resolve, reject) => {
    const key = createReadKey(deviceId, characteristicId);
    const previous = pendingReads.get(key);
    if (previous) {
      clearTimeout(previous.timer);
      previous.reject(new Error('上一条读取请求已被新请求覆盖'));
      pendingReads.delete(key);
    }
    const timer = setTimeout(() => {
      pendingReads.delete(key);
      reject(new Error('读取智慧钥匙配置超时'));
    }, 3000);
    pendingReads.set(key, { resolve, reject, timer });
  });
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

function waitForAck(reqId, command, timeoutMs, onProgress) {
  if (!reqId) {
    return Promise.reject(new Error('缺少请求标识'));
  }
  if (pendingAcks.has(reqId)) {
    return Promise.reject(new Error('上一条同标识指令还在等待设备确认'));
  }

  return new Promise((resolve, reject) => {
    const entry = {
      reqId,
      command: normalizeAckCommand(command),
      resolve,
      reject,
      onProgress,
      timer: setTimeout(() => {
        pendingAcks.delete(reqId);
        console.warn('[BLE][ACK_TIMEOUT]', reqId, command);
        reject(new Error(`${command || '指令'} 未收到设备确认`));
      }, timeoutMs),
    };
    console.log('[BLE][ACK_WAIT]', reqId, command);
    pendingAcks.set(reqId, entry);
  });
}

function readAckFallback(reqId, command) {
  if (!connectedDeviceId || !activeServiceId || !activeAckReadCharacteristicId) {
    return Promise.reject(new Error('无法读取智慧钥匙确认回包'));
  }
  return readCharacteristicDirect(connectedDeviceId, activeServiceId, activeAckReadCharacteristicId)
    .then((text) => {
      console.warn('[BLE][ACK_FALLBACK]', reqId, command, text);
      const ack = parseAck(text);
      if (reqId && ack.reqId && ack.reqId !== reqId) {
        throw new Error('读到的智慧钥匙确认回包不匹配');
      }
      const expected = normalizeAckCommand(command);
      const current = normalizeAckCommand(ack.command);
      if (expected && current && expected !== current && current !== 'UNKNOWN') {
        throw new Error('读到的智慧钥匙确认回包不匹配');
      }
      if (ack.ok) return ack;
      throw new Error(formatAckError(ack.message) || `${ack.command || '指令'} 执行失败`);
    });
}

function readCharacteristicDirect(deviceId, serviceId, characteristicId) {
  const valuePromise = waitForReadValue(deviceId, characteristicId);
  return callWx('readBLECharacteristicValue', {
    deviceId,
    serviceId,
    characteristicId,
  }).then(() => valuePromise);
}

function rejectPendingAck(error, reqId = '') {
  if (reqId) {
    const entry = pendingAcks.get(reqId);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingAcks.delete(reqId);
    entry.reject(error);
    return;
  }
  pendingAcks.forEach((entry, key) => {
    clearTimeout(entry.timer);
    entry.reject(error);
    pendingAcks.delete(key);
  });
}

function clearPendingAck(reqId) {
  if (!reqId) return;
  const entry = pendingAcks.get(reqId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingAcks.delete(reqId);
}

function resolvePendingAck(ack) {
  if (!ack.reqId) return;
  const entry = pendingAcks.get(ack.reqId);
  if (!entry) return;
  const expected = entry.command;
  const current = normalizeAckCommand(ack.command);
  if (expected && current && expected !== current && current !== 'UNKNOWN') return;
  if (ack.type === 'ACK' || ack.type === 'PROGRESS') {
    if (typeof entry.onProgress === 'function') entry.onProgress(ack);
    return;
  }
  clearTimeout(entry.timer);
  pendingAcks.delete(ack.reqId);

  if (ack.ok) {
    entry.resolve(ack);
    return;
  }
  entry.reject(new Error(formatAckError(ack.message) || `${ack.command || '指令'} 执行失败`));
}

function createRequestId(command) {
  const head = normalizeAckCommand(command).slice(0, 2) || 'CMD';
  return `${head}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

function arrayBufferToHex(buffer) {
  return Array.prototype.map.call(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function createReadKey(deviceId, characteristicId) {
  return `${(deviceId || '').toUpperCase()}::${normalizeUuid(characteristicId)}`;
}

function looksLikeAck(text) {
  const head = `${text || ''}`.split('|')[0].toUpperCase();
  return ['ACK', 'OK', 'ERR', 'DONE', 'PROGRESS', 'EVT'].indexOf(head) >= 0;
}

function ensureNotifyListener() {
  if (notifyListenerReady) return;
  notifyListenerReady = true;
  wx.onBLECharacteristicValueChange((res) => {
    if (res.deviceId && connectedDeviceId && res.deviceId !== connectedDeviceId) return;
    const text = arrayBufferToString(res.value).trim();
    const readKey = createReadKey(res.deviceId || connectedDeviceId, res.characteristicId);
    console.log('[BLE][RX]', res.characteristicId, text);
    const readEntry = pendingReads.get(readKey);
    if (readEntry) {
      clearTimeout(readEntry.timer);
      pendingReads.delete(readKey);
      readEntry.resolve(text);
    }
    if (!text) return;
    if (looksLikeAck(text)) {
      const parsed = parseAck(text);
      if (parsed.type === 'EVT') {
        eventListener && eventListener(parsed);
      } else {
        resolvePendingAck(parsed);
      }
    }
  });
}

function parseAck(text) {
  const parts = `${text || ''}`.split('|');
  const type = `${parts[0] || ''}`.toUpperCase();
  if (type === 'EVT') {
    return {
      ok: false,
      type,
      reqId: `${parts[1] || ''}`.trim(),
      command: normalizeAckCommand(parts[1] || ''),
      message: normalizeAckMessage(parts.slice(2).join('|') || ''),
      raw: text,
    };
  }
  const reqId = `${parts[1] || ''}`.trim();
  const command = normalizeAckCommand(parts[2] || '');
  const message = normalizeAckMessage(parts.slice(3).join('|') || text);
  return {
    ok: type === 'OK' || type === 'DONE',
    type,
    reqId,
    command,
    message,
    raw: text,
  };
}

function formatAckError(message) {
  const text = `${message || ''}`.toUpperCase();
  const messages = {
    ADMIN_AUTH_FAILED: '管理员密码不对',
    AUTH_MISMATCH: '授权不匹配，请重新操作',
    AUTH_FORMAT: '授权格式不正确',
    TIME_NOSYNC: '智慧钥匙时间未同步，请重新连接后再试',
    AUTH_UNKNOWN: '授权无效',
    ADMIN: '需要管理员密码',
    UNKNOWN: '智慧钥匙不支持这个指令',
    Q: '指令已排队',
    LIVE: '设备在线',
    AP_ON: '已开启 WiFi AP 调试，请连接 SmartKey-Config，密码 12345678，访问 http://192.168.4.1',
    AUTH_SIGNATURE: '授权签名不匹配',
    AUTH_TOKEN_FORMAT: '授权格式不正确',
    AUTH_TOKEN_TIME: '授权时间字段无效',
    AUTH_TIME_NOT_SYNCED: '智慧钥匙时间未同步，请重新连接后再试',
    AUTH_EXPIRED: '授权已过期',
    AUTH_LOCAL_FORMAT: '本地授权格式不正确',
    AUTH_LOCAL_UNKNOWN: '本地授权无效',
    AUTH_LOCAL_EXPIRED: '本地授权已过期',
    AUTH_DYNAMIC_FORMAT: '授权格式不正确',
    AUTH_DYNAMIC_MISMATCH: '授权不匹配，请重新操作',
    BAD_CODE: '授权格式不正确',
    TIME_BACKWARD: '设备时间回退被拒绝',
    BAD_PAYLOAD: '蓝牙指令格式错误',
    UNKNOWN_COMMAND: '智慧钥匙不支持这个指令',
    BAD_GPIO: 'GPIO 配置无效',
    QUEUE_FULL: '设备指令队列已满',
  };
  return messages[text] || message || '';
}

function extractCommandName(payload) {
  const text = `${payload || ''}`.trim();
  const parts = text.split('|');
  if (/^A$/i.test(parts[0]) && parts.length >= 4) return normalizeAckCommand(parts[2]);
  if (/^U$/i.test(parts[0]) && parts.length >= 4) return normalizeAckCommand(parts.slice(3).join('|'));
  if (parts.length >= 8 && /^C$/i.test(parts[0])) {
    return normalizeAckCommand(parts[3]);
  }
  const command = parts.length >= 4 && /^(A|U)$/i.test(parts[0])
    ? (/^A$/i.test(parts[0]) ? parts.slice(2, 3).join('|') : parts.slice(3).join('|'))
    : (parts.length >= 2 ? parts.slice(1).join('|') : text);
  const colon = command.indexOf(':');
  return normalizeAckCommand(`${colon >= 0 ? command.slice(0, colon) : command}`.trim());
}

function normalizeCommandName(command) {
  const text = `${command || ''}`.trim();
  const colon = text.indexOf(':');
  return normalizeAckCommand(colon >= 0 ? text.slice(0, colon) : text);
}

function formatCommandPayload(command) {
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
    RECEIVED: 'RECEIVED',
    RUNNING: 'RUNNING',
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
    CLOUD_AUTH: 'CLOUD_AUTH',
    CLOUD_EXPIRED: 'CLOUD_EXPIRED',
    CLOUD_DEVICE: 'CLOUD_DEVICE',
    CLOUD_SIGNATURE: 'CLOUD_SIGNATURE',
  };
  return messages[upper] || text;
}

function normalizeAckCommand(command) {
  const raw = `${command || ''}`.trim();
  const upper = raw.toUpperCase();
  const compact = upper.replace(/[\s_-]/g, '');
  const aliases = {
    无感解锁解锁: '无感解锁解锁',
    KEYLESSUNLOCK: '无感解锁解锁',
    无感解锁锁车: '无感解锁锁车',
    KEYLESSLOCK: '无感解锁锁车',
    U: '开锁',
    UNLOCK: '开锁',
    开锁: '开锁',
    解锁: '开锁',
    解锁车辆: '开锁',
    L: '锁车',
    LOCK: '锁车',
    锁车: '锁车',
    锁定车辆: '锁车',
    T: '开后备箱',
    TRUNK: '开后备箱',
    TRUNKOPEN: '开后备箱',
    后备箱: '开后备箱',
    开后备箱: '开后备箱',
    O: '开窗',
    WINDOWOPEN: '开窗',
    WIDOWOPEN: '开窗',
    WINOPEN: '开窗',
    开窗: '开窗',
    C: '关窗',
    WINDOWCLOSE: '关窗',
    WINCLOSE: '关窗',
    关窗: '关窗',
    关窗户: '关窗',
    F: '寻车',
    FINDCAR: '寻车',
    LOCATE: '寻车',
    寻车: '寻车',
    E: '一键启动',
    ENGINESTART: '一键启动',
    START: '一键启动',
    一键启动: '一键启动',
    启动: '一键启动',
    H: '鸣笛',
    HORN: '鸣笛',
    鸣笛: '鸣笛',
    喇叭: '鸣笛',
    P: 'PING',
    PING: 'PING',
    PRESENCE: 'PING',
    心跳: 'PING',
    D: 'DEBUG_ON',
    DEBUG: 'DEBUG_ON',
    DEBUGON: 'DEBUG_ON',
    DEBUG_ON: 'DEBUG_ON',
    DEBUGAPON: 'DEBUG_ON',
    调试: 'DEBUG_ON',
    开启调试: 'DEBUG_ON',
    DEBUGOFF: 'DEBUG_OFF',
    DEBUG_OFF: 'DEBUG_OFF',
    关闭调试: 'DEBUG_OFF',
    A: 'CONFIG_AWAY',
    CONFIGAWAY: 'CONFIG_AWAY',
    CONFIG_AWAY: 'CONFIG_AWAY',
    AWAY: 'CONFIG_AWAY',
    离车锁车: 'CONFIG_AWAY',
    K: 'CONFIG_KEYLESS',
    KEYLESS: 'CONFIG_KEYLESS',
    CONFIGKEYLESS: 'CONFIG_KEYLESS',
    CONFIG_KEYLESS: 'CONFIG_KEYLESS',
    无感解锁: 'CONFIG_KEYLESS',
    时间同步: 'TIME_SYNC',
    恢复默认动作: 'RESET_ACTIONS',
    重启: 'REBOOT',
  };
  return aliases[raw] || aliases[compact] || upper;
}

function isActionCommand(command) {
  return [
    '无感解锁解锁',
    '无感解锁锁车',
    '开锁',
    '锁车',
    '开后备箱',
    '开窗',
    '关窗',
    '寻车',
    '一键启动',
    '鸣笛',
  ].indexOf(command) >= 0;
}

function getAckTimeout(command) {
  const name = normalizeAckCommand(command);
  if (name === '开窗' || name === '关窗') return 12000;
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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
