const SMARTKEY_FUNCTION = 'smartkey';
const STORAGE_KEYS = {
  user: 'smartkey_cloud_user',
  vehicles: 'smartkey_cloud_vehicles',
  selectedVehicleId: 'smartkey_selected_vehicle_id',
};

export function isCloudReady() {
  return Boolean(wx.cloud && wx.cloud.callFunction);
}

export function loginCloudUser(profile = {}) {
  return callSmartKey('login', profile).then((res) => {
    const user = res.user || null;
    if (user) wx.setStorageSync(STORAGE_KEYS.user, user);
    return user;
  });
}

export function updateCloudProfile(profile = {}) {
  return callSmartKey('updateProfile', profile).then((res) => {
    const user = res.user || null;
    if (user) wx.setStorageSync(STORAGE_KEYS.user, user);
    return user;
  });
}

export function logoutCloudUser() {
  wx.removeStorageSync(STORAGE_KEYS.user);
  wx.removeStorageSync(STORAGE_KEYS.vehicles);
  wx.removeStorageSync(STORAGE_KEYS.selectedVehicleId);
}

export function loadCachedCloudUser() {
  return safeGet(STORAGE_KEYS.user, null);
}

export function listCloudVehicles() {
  return callSmartKey('listVehicles').then((res) => {
    const vehicles = Array.isArray(res.vehicles) ? res.vehicles : [];
    wx.setStorageSync(STORAGE_KEYS.vehicles, vehicles);
    const selected = getSelectedVehicle(vehicles);
    if (selected) wx.setStorageSync(STORAGE_KEYS.selectedVehicleId, selected._id);
    return vehicles;
  });
}

export function loadCachedVehicles() {
  return safeGet(STORAGE_KEYS.vehicles, []);
}

export function getSelectedVehicle(vehicles = loadCachedVehicles()) {
  const selectedId = wx.getStorageSync(STORAGE_KEYS.selectedVehicleId);
  if (selectedId) {
    const matched = (vehicles || []).find((vehicle) => vehicle._id === selectedId);
    if (matched) return matched;
  }
  return (vehicles || [])[0] || null;
}

export function setSelectedVehicleId(vehicleId) {
  wx.setStorageSync(STORAGE_KEYS.selectedVehicleId, vehicleId || '');
}

export function bindCloudVehicle(data) {
  return callSmartKey('bindVehicle', data).then((res) => res.vehicle);
}

export function unbindCloudVehicle(vehicleId) {
  return callSmartKey('unbindVehicle', { vehicleId });
}

export function createVehicleInvite(data) {
  return callSmartKey('createInvite', data);
}

export function acceptVehicleInvite(data) {
  return callSmartKey('acceptInvite', data).then((res) => res.vehicle);
}

export function listVehicleShares(vehicleId) {
  return callSmartKey('listShares', { vehicleId }).then((res) => (Array.isArray(res.members) ? res.members : []));
}

export function revokeVehicleShare(vehicleId, shareId, shareType) {
  return callSmartKey('revokeShare', { vehicleId, shareId, shareType });
}

export function issueTimeTicket(vehicleId) {
  return callSmartKey('issueTimeTicket', { vehicleId });
}

export function issueCommandTicket(vehicleId, command) {
  return callSmartKey('issueCommandTicket', { vehicleId, command });
}

export function normalizeCloudError(error) {
  const message = `${error && error.message ? error.message : error || ''}`;
  const map = {
    LOGIN_REQUIRED: '请先打开小程序完成云端登录',
    UNKNOWN_ACTION: '云函数动作不存在',
    BAD_DEVICE_ID: '设备编号无效',
    BAD_DEVICE_SECRET: '设备密钥至少 12 位',
    VEHICLE_BOUND_BY_OTHER: '这台设备已被其他车主绑定',
    VEHICLE_NOT_OWNED: '只有车主可以管理这台车',
    VEHICLE_NOT_FOUND: '车辆不存在',
    NO_PERMISSION: '没有这台车的使用权限',
    ACTION_NOT_ALLOWED: '当前分享权限不允许这个操作',
    BAD_MEMBER_NAME: '请填写用车人姓名',
    BAD_MEMBER_PHONE: '请输入正确手机号',
    BAD_PERMISSIONS: '请至少选择一个允许操作',
    BAD_SHARE_CODE: '请输入分享码',
    BAD_INVITE: '分享邀请无效',
    INVITE_INVALID: '分享码无效或已被使用',
    INVITE_EXPIRED: '分享邀请已过期',
    INVITE_NOT_MATCH: '姓名或手机号与车主分享信息不匹配',
    BAD_MEMBER: '用车人记录无效',
    BAD_ACTION: '车辆操作无效',
  };
  const key = Object.keys(map).find((item) => message.indexOf(item) >= 0);
  return new Error(key ? map[key] : (message || '云端请求失败'));
}

function callSmartKey(action, data = {}) {
  if (!isCloudReady()) return Promise.reject(new Error('当前小程序未启用云开发'));
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: SMARTKEY_FUNCTION,
      data: Object.assign({}, data, { action }),
      success: (res) => {
        if (res.result && res.result.errCode) {
          reject(new Error(res.result.errMsg || res.result.errCode));
          return;
        }
        resolve(res.result || {});
      },
      fail: (error) => reject(normalizeCloudError(error)),
    });
  }).catch((error) => Promise.reject(normalizeCloudError(error)));
}

function safeGet(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value === '' || value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
}