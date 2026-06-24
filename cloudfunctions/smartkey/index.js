const cloud = require('wx-server-sdk');
const crypto = require('crypto');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

const COLLECTIONS = {
  users: 'smartkey_users',
  vehicles: 'smartkey_vehicles',
  members: 'smartkey_vehicle_members',
  invites: 'smartkey_vehicle_invites',
  logs: 'smartkey_command_logs',
};

const ACTIONS = {
  UNLOCK: { code: 'U', name: '\u89e3\u9501' },
  LOCK: { code: 'L', name: '\u9501\u8f66' },
  TRUNK_OPEN: { code: 'T', name: '\u5f00\u540e\u5907\u7bb1' },
  WINDOW_OPEN: { code: 'O', name: '\u5f00\u7a97' },
  WINDOW_CLOSE: { code: 'C', name: '\u5173\u7a97' },
  FIND_CAR: { code: 'F', name: '\u5bfb\u8f66' },
  ENGINE_START: { code: 'E', name: '\u4e00\u952e\u542f\u52a8' },
  HORN: { code: 'H', name: '\u9e23\u7b1b' },
  PING: { code: 'P', name: '\u5fc3\u8df3' },
};

exports.main = async (event = {}) => {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  const action = trim(event.action);
  if (!openid) throw new Error('LOGIN_REQUIRED');

  if (action === 'login') return login(openid, event);
  if (action === 'updateProfile') return updateProfile(openid, event);
  if (action === 'listVehicles') return listVehicles(openid);
  if (action === 'bindVehicle') return bindVehicle(openid, event);
  if (action === 'unbindVehicle') return unbindVehicle(openid, event);
  if (action === 'createInvite') return createInvite(openid, event);
  if (action === 'acceptInvite') return acceptInvite(openid, event);
  if (action === 'listShares') return listShares(openid, event);
  if (action === 'revokeShare') return revokeShare(openid, event);
  if (action === 'issueTimeTicket') return issueTimeTicket(openid, event);
  if (action === 'issueCommandTicket') return issueCommandTicket(openid, event);
  throw new Error('UNKNOWN_ACTION');
};

async function login(openid, event = {}) {
  const now = Date.now();
  const patch = removeEmpty({
    openid,
    nickName: trim(event.nickName),
    avatarUrl: trim(event.avatarUrl),
    updatedAt: now,
    status: 'active',
  });
  const existed = await findUser(openid);
  if (existed) {
    await db.collection(COLLECTIONS.users).doc(existed._id).update({ data: patch });
    return { user: publicUser(Object.assign({}, existed, patch)) };
  }
  const data = Object.assign({}, patch, { createdAt: now });
  const res = await db.collection(COLLECTIONS.users).add({ data });
  return { user: publicUser(Object.assign({}, data, { _id: res._id })) };
}

async function updateProfile(openid, event = {}) {
  const user = await ensureUser(openid);
  const patch = removeEmpty({
    nickName: trim(event.nickName || event.name),
    phone: normalizePhone(event.phone),
    updatedAt: Date.now(),
  });
  await db.collection(COLLECTIONS.users).doc(user._id).update({ data: patch });
  return { user: publicUser(Object.assign({}, user, patch)) };
}

async function listVehicles(openid) {
  await ensureUser(openid);
  const owned = await db.collection(COLLECTIONS.vehicles)
    .where({ ownerOpenid: openid, status: _.neq('deleted') })
    .get();
  const memberRows = await db.collection(COLLECTIONS.members)
    .where({ guestOpenid: openid, status: 'active', expiresAt: _.gt(Date.now()) })
    .get();
  const vehicleIds = memberRows.data.map((row) => row.vehicleId).filter(Boolean);
  let shared = [];
  if (vehicleIds.length) {
    const res = await db.collection(COLLECTIONS.vehicles)
      .where({ _id: _.in(vehicleIds), status: _.neq('deleted') })
      .get();
    shared = res.data.map((vehicle) => {
      const member = memberRows.data.find((row) => row.vehicleId === vehicle._id);
      return publicVehicle(vehicle, Object.assign({}, member, { role: 'member' }));
    });
  }
  return { vehicles: owned.data.map((vehicle) => publicVehicle(vehicle, { role: 'owner' })).concat(shared) };
}

async function bindVehicle(openid, event = {}) {
  await ensureUser(openid);
  const deviceId = normalizeDeviceId(event.deviceId);
  const deviceSecret = normalizeSecret(event.deviceSecret);
  const name = trim(event.name) || `\u8f66\u8f86 ${deviceId.slice(-4)}`;
  if (!deviceId || deviceId.length < 4) throw new Error('BAD_DEVICE_ID');
  if (!deviceSecret || deviceSecret.length < 12) throw new Error('BAD_DEVICE_SECRET');

  const now = Date.now();
  const existed = await db.collection(COLLECTIONS.vehicles)
    .where({ deviceId, status: 'active' })
    .limit(1)
    .get();
  if (existed.data.length && existed.data[0].ownerOpenid !== openid) throw new Error('VEHICLE_BOUND_BY_OTHER');

  const data = { name, deviceId, deviceSecret, ownerOpenid: openid, status: 'active', updatedAt: now };
  if (existed.data.length) {
    await db.collection(COLLECTIONS.vehicles).doc(existed.data[0]._id).update({ data });
    return { vehicle: publicVehicle(Object.assign({}, existed.data[0], data), { role: 'owner' }) };
  }

  const res = await db.collection(COLLECTIONS.vehicles).add({ data: Object.assign({}, data, { createdAt: now, lastCounter: 0 }) });
  return { vehicle: publicVehicle(Object.assign({}, data, { _id: res._id, lastCounter: 0 }), { role: 'owner' }) };
}

async function unbindVehicle(openid, event = {}) {
  const vehicle = await getOwnedVehicle(openid, event.vehicleId);
  const now = Date.now();
  await db.collection(COLLECTIONS.vehicles).doc(vehicle._id).update({ data: { status: 'deleted', deletedAt: now, updatedAt: now } });
  await db.collection(COLLECTIONS.members).where({ vehicleId: vehicle._id }).update({ data: { status: 'deleted', deletedAt: now } }).catch(() => null);
  await db.collection(COLLECTIONS.invites).where({ vehicleId: vehicle._id, status: 'pending' }).update({ data: { status: 'revoked', revokedAt: now } }).catch(() => null);
  return { ok: true };
}

async function createInvite(openid, event = {}) {
  const vehicle = await getOwnedVehicle(openid, event.vehicleId);
  const guestName = trim(event.guestName || event.name);
  const guestPhone = normalizePhone(event.guestPhone || event.phone);
  const permissions = normalizePermissions(event.permissions || ['UNLOCK', 'TRUNK_OPEN', 'LOCK']);
  const expiresAt = normalizeFutureTime(event.expiresAt, 7 * 24 * 60 * 60 * 1000);
  if (!guestName) throw new Error('BAD_MEMBER_NAME');
  if (!isPhone(guestPhone)) throw new Error('BAD_MEMBER_PHONE');
  if (!permissions.length) throw new Error('BAD_PERMISSIONS');

  const now = Date.now();
  const shareCode = await createUniqueShareCode();
  const data = {
    vehicleId: vehicle._id,
    deviceId: vehicle.deviceId,
    ownerOpenid: openid,
    guestName,
    guestPhone,
    guestNameKey: normalizeName(guestName),
    permissions,
    allowKeyless: Boolean(event.allowKeyless),
    shareCode,
    status: 'pending',
    expiresAt,
    createdAt: now,
  };
  const res = await db.collection(COLLECTIONS.invites).add({ data });
  return {
    invite: publicInvite(Object.assign({}, data, { _id: res._id })),
    shareCode,
    sharePath: `/pages/members/members?shareCode=${encodeURIComponent(shareCode)}`,
  };
}

async function acceptInvite(openid, event = {}) {
  await ensureUser(openid);
  const shareCode = normalizeShareCode(event.shareCode || event.inviteCode || event.code);
  const guestName = trim(event.guestName || event.name);
  const guestPhone = normalizePhone(event.guestPhone || event.phone);
  if (!shareCode) throw new Error('BAD_SHARE_CODE');
  if (!guestName) throw new Error('BAD_MEMBER_NAME');
  if (!isPhone(guestPhone)) throw new Error('BAD_MEMBER_PHONE');

  const inviteRes = await db.collection(COLLECTIONS.invites)
    .where({ shareCode, status: 'pending' })
    .limit(1)
    .get();
  const invite = inviteRes.data[0];
  if (!invite) throw new Error('INVITE_INVALID');
  if (invite.expiresAt <= Date.now()) throw new Error('INVITE_EXPIRED');
  if (normalizeName(invite.guestName || invite.name) !== normalizeName(guestName)) throw new Error('INVITE_NOT_MATCH');
  if (normalizePhone(invite.guestPhone || invite.phone) !== guestPhone) throw new Error('INVITE_NOT_MATCH');

  const memberData = {
    vehicleId: invite.vehicleId,
    deviceId: invite.deviceId,
    ownerOpenid: invite.ownerOpenid,
    guestOpenid: openid,
    guestName: invite.guestName || guestName,
    guestPhone: invite.guestPhone || guestPhone,
    permissions: invite.permissions || ['UNLOCK', 'TRUNK_OPEN', 'LOCK'],
    allowKeyless: Boolean(invite.allowKeyless),
    shareCode,
    status: 'active',
    expiresAt: invite.expiresAt,
    updatedAt: Date.now(),
  };
  const existed = await db.collection(COLLECTIONS.members)
    .where({ vehicleId: invite.vehicleId, guestOpenid: openid })
    .limit(1)
    .get();
  if (existed.data.length) {
    await db.collection(COLLECTIONS.members).doc(existed.data[0]._id).update({ data: memberData });
  } else {
    await db.collection(COLLECTIONS.members).add({ data: Object.assign({}, memberData, { createdAt: Date.now() }) });
  }
  await db.collection(COLLECTIONS.invites).doc(invite._id).update({ data: { status: 'accepted', acceptedBy: openid, acceptedAt: Date.now() } });
  const vehicle = await getDoc(COLLECTIONS.vehicles, invite.vehicleId);
  return { vehicle: publicVehicle(vehicle, Object.assign({}, memberData, { role: 'member' })) };
}

async function listShares(openid, event = {}) {
  const vehicle = await getOwnedVehicle(openid, event.vehicleId);
  const members = await db.collection(COLLECTIONS.members)
    .where({ vehicleId: vehicle._id, status: _.neq('deleted') })
    .get();
  const invites = await db.collection(COLLECTIONS.invites)
    .where({ vehicleId: vehicle._id, status: 'pending' })
    .get();
  return {
    members: members.data.map(publicMember).concat(invites.data.map((invite) => publicInvite(Object.assign({}, invite, {
      shareType: 'invite',
      status: invite.expiresAt <= Date.now() ? 'expired' : 'pending',
    })))),
  };
}

async function revokeShare(openid, event = {}) {
  await getOwnedVehicle(openid, event.vehicleId);
  const shareId = trim(event.shareId || event.memberId);
  const shareType = trim(event.shareType || event.type || 'member');
  if (!shareId) throw new Error('BAD_MEMBER');
  if (shareType === 'invite') {
    await db.collection(COLLECTIONS.invites).doc(shareId).update({ data: { status: 'revoked', revokedAt: Date.now() } });
    return { ok: true };
  }
  await db.collection(COLLECTIONS.members).doc(shareId).update({ data: { status: 'revoked', revokedAt: Date.now() } });
  return { ok: true };
}

async function issueTimeTicket(openid, event = {}) {
  const vehicle = await getAllowedVehicle(openid, event.vehicleId, 'PING');
  const epoch = Date.now();
  const nonce = randomText(6);
  const body = ['time', 'v1', vehicle.deviceId, epoch, nonce].join('|');
  const signature = hmac(vehicle.deviceSecret, body).slice(0, 12);
  return { epoch, payload: ['T', 'v1', vehicle.deviceId, epoch, nonce, signature].join('|') };
}

async function issueCommandTicket(openid, event = {}) {
  const action = normalizeAction(event.command || event.action);
  if (!ACTIONS[action]) throw new Error('BAD_ACTION');
  const vehicle = await getAllowedVehicle(openid, event.vehicleId, action);
  const now = Date.now();
  const expiresAt = now + 30000;
  const counter = now;
  const nonce = randomText(6);
  const actionCode = ACTIONS[action].code;
  const body = ['v1', vehicle.deviceId, actionCode, expiresAt, counter, nonce].join('|');
  const signature = hmac(vehicle.deviceSecret, body).slice(0, 12);
  const payload = ['C', 'v1', vehicle.deviceId, actionCode, expiresAt, counter, nonce, signature].join('|');
  await db.collection(COLLECTIONS.logs).add({ data: { vehicleId: vehicle._id, deviceId: vehicle.deviceId, openid, action, actionName: ACTIONS[action].name, issuedAt: now, expiresAt, counter, status: 'issued' } });
  return { action, actionName: ACTIONS[action].name, payload, expiresAt, counter };
}

async function getAllowedVehicle(openid, vehicleId, action) {
  const vehicle = await getDoc(COLLECTIONS.vehicles, trim(vehicleId));
  if (!vehicle || vehicle.status !== 'active') throw new Error('VEHICLE_NOT_FOUND');
  if (vehicle.ownerOpenid === openid) return vehicle;
  const members = await db.collection(COLLECTIONS.members)
    .where({ vehicleId: vehicle._id, guestOpenid: openid, status: 'active', expiresAt: _.gt(Date.now()) })
    .limit(1)
    .get();
  if (!members.data.length) throw new Error('NO_PERMISSION');
  const member = members.data[0];
  if (action !== 'PING' && (member.permissions || []).indexOf(action) < 0 && (member.permissions || []).indexOf('ALL') < 0) throw new Error('ACTION_NOT_ALLOWED');
  return vehicle;
}

async function getOwnedVehicle(openid, vehicleId) {
  const vehicle = await getDoc(COLLECTIONS.vehicles, trim(vehicleId));
  if (!vehicle || vehicle.ownerOpenid !== openid || vehicle.status !== 'active') throw new Error('VEHICLE_NOT_OWNED');
  return vehicle;
}

async function ensureUser(openid) {
  const user = await findUser(openid);
  if (user) return user;
  const res = await login(openid, {});
  return res.user;
}

async function findUser(openid) {
  const res = await db.collection(COLLECTIONS.users).where({ openid }).limit(1).get();
  return res.data[0] || null;
}

async function getDoc(collection, id) {
  if (!id) return null;
  try {
    const res = await db.collection(collection).doc(id).get();
    return res.data || null;
  } catch (error) {
    return null;
  }
}

async function createUniqueShareCode() {
  for (let i = 0; i < 8; i += 1) {
    const shareCode = randomText(6);
    const existed = await db.collection(COLLECTIONS.invites).where({ shareCode, status: 'pending' }).limit(1).get();
    if (!existed.data.length) return shareCode;
  }
  return randomText(8);
}

function publicUser(user = {}) {
  return { _id: user._id, openid: user.openid, nickName: user.nickName || '', phone: user.phone || '', status: user.status || 'active' };
}

function publicVehicle(vehicle, member = {}) {
  if (!vehicle) return null;
  return { _id: vehicle._id, name: vehicle.name, deviceId: vehicle.deviceId, role: member.role || 'member', permissions: member.permissions || ['ALL'], expiresAt: member.expiresAt || 0, allowKeyless: Boolean(member.allowKeyless) };
}

function publicMember(member = {}) {
  return { _id: member._id, id: member._id, shareType: 'member', name: member.guestName || member.name || '', phone: member.guestPhone || member.phone || '', guestOpenid: member.guestOpenid || member.openid || '', permissions: member.permissions || [], status: member.status || 'active', expiresAt: member.expiresAt || 0, createdAt: member.createdAt || 0 };
}

function publicInvite(invite = {}) {
  return { _id: invite._id, id: invite._id, shareType: 'invite', name: invite.guestName || invite.name || '', phone: invite.guestPhone || invite.phone || '', shareCode: invite.shareCode || '', permissions: invite.permissions || [], status: invite.status || 'pending', expiresAt: invite.expiresAt || 0, createdAt: invite.createdAt || 0 };
}

function normalizePermissions(value) {
  const source = Array.isArray(value) ? value : `${value || ''}`.split(',');
  return Array.from(new Set(source.map(normalizeAction).filter((item) => item && ACTIONS[item])));
}

function normalizeAction(value) {
  const text = `${value || ''}`.trim().toUpperCase();
  const compact = text.replace(/[\s_-]/g, '');
  const map = { U: 'UNLOCK', UNLOCK: 'UNLOCK', L: 'LOCK', LOCK: 'LOCK', T: 'TRUNK_OPEN', TRUNKOPEN: 'TRUNK_OPEN', O: 'WINDOW_OPEN', WINDOWOPEN: 'WINDOW_OPEN', C: 'WINDOW_CLOSE', WINDOWCLOSE: 'WINDOW_CLOSE', F: 'FIND_CAR', FINDCAR: 'FIND_CAR', E: 'ENGINE_START', ENGINESTART: 'ENGINE_START', H: 'HORN', HORN: 'HORN', P: 'PING', PING: 'PING' };
  return map[text] || map[compact] || '';
}

function normalizeFutureTime(value, fallbackDelta) {
  const time = Number(value);
  return Number.isFinite(time) && time > Date.now() ? time : Date.now() + fallbackDelta;
}

function normalizeDeviceId(value) { return `${value || ''}`.trim().toUpperCase().replace(/[^0-9A-Z]/g, ''); }
function normalizeSecret(value) { return `${value || ''}`.trim().toUpperCase().replace(/\s+/g, ''); }
function normalizePhone(value) { return `${value || ''}`.trim().replace(/[^\d]/g, ''); }
function normalizeName(value) { return trim(value).replace(/\s+/g, '').toLowerCase(); }
function normalizeShareCode(value) { return `${value || ''}`.trim().toUpperCase().replace(/[^0-9A-Z]/g, ''); }
function isPhone(value) { return /^1\d{10}$/.test(normalizePhone(value)); }
function trim(value) { return `${value || ''}`.trim(); }
function removeEmpty(value) { return Object.keys(value).reduce((result, key) => { if (value[key] !== '' && value[key] !== undefined && value[key] !== null) result[key] = value[key]; return result; }, {}); }
function randomText(length) { const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let text = ''; for (let i = 0; i < length; i += 1) text += chars[Math.floor(Math.random() * chars.length)]; return text; }
function hmac(secret, message) { return crypto.createHmac('sha256', secret).update(message).digest('hex').toUpperCase(); }