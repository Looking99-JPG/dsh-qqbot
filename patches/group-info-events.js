import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { readAdminPermissions } from './group-info-probe.js';

export const NEW_GROUP_EVENTS = [
  'GROUP_BOT_PROACTIVE_MSG_CHANGE',
  'GROUP_BOT_RECV_SCOPE_CHANGE',
  'GROUP_MEMBER_ROLE_CHANGE',
  'GROUP_BOT_PERMISSION_CHANGE',
];
export const GROUP_INFO_EVENTS = NEW_GROUP_EVENTS;
const EVENT_SET = new Set(NEW_GROUP_EVENTS);
const MAX_LINE = 4000;

export function eventsFile() {
  return process.env.QQBOT_GROUP_INFO_EVENTS_FILE || join(homedir(), '.dsh-qqbot', 'group-info-events.jsonl');
}
export function eventsEnabled() {
  return String(process.env.QQBOT_GROUP_INFO_EVENTS ?? '1') !== '0';
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
function rootsOf(data) {
  const out = [];
  const push = (v) => { if (isObj(v) && !out.includes(v)) out.push(v); };
  push(data);
  if (isObj(data)) {
    push(data.group); push(data.scene); push(data.payload); push(data.data); push(data.change); push(data.detail);
    if (isObj(data.bot)) push(data.bot);
  }
  return out;
}
function firstString(roots, keys) {
  for (const r of roots) {
    for (const k of keys) {
      const v = r[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return null;
}
function firstBoolean(roots, keys) {
  for (const r of roots) {
    for (const k of keys) {
      const v = r[k];
      if (typeof v === 'boolean') return v;
    }
  }
  return null;
}
function firstValue(roots, keys) {
  for (const r of roots) {
    for (const k of keys) {
      if (r[k] !== undefined && r[k] !== null) return r[k];
    }
  }
  return null;
}
function extractGroupId(roots) {
  return firstString(roots, ['group_openid', 'groupOpenid', 'group_id', 'groupId']);
}

export function parseGroupEvent(eventType, data, meta = {}) {
  if (!EVENT_SET.has(eventType)) return null;
  const receivedAt = Number.isFinite(Number(meta.receivedAt)) ? Number(meta.receivedAt) : Date.now();
  const roots = rootsOf(data);
  const base = {
    t: new Date(receivedAt).toISOString(),
    event: eventType,
    groupId: extractGroupId(roots),
    kind: eventType.replace(/^GROUP_/, '').toLowerCase(),
  };
  if (eventType === 'GROUP_BOT_PROACTIVE_MSG_CHANGE') {
    const v = firstBoolean(roots, ['allow_proactive_msg', 'proactive_msg_allowed', 'allow_proactive', 'proactive_enabled', 'proactive_msg', 'enabled']);
    base.allow_proactive_msg = v; 
    const status = firstString(roots, ['status', 'change_type', 'op']);
    if (status) base.status = status;
    return base;
  }
  if (eventType === 'GROUP_BOT_RECV_SCOPE_CHANGE') {
    base.recv_msg_setting = firstString(roots, ['recv_msg_setting', 'recv_scope', 'recv_msg_scope', 'msg_setting', 'scope', 'setting']);
    return base;
  }
  if (eventType === 'GROUP_MEMBER_ROLE_CHANGE') {
    const memberId = firstString(roots, ['member_openid', 'user_openid', 'member_id']);
    base.member_openid = memberId;
    base.member_openid_tail = memberId ? memberId.slice(-6) : null;
    base.old_role = firstString(roots, ['old_role', 'old_member_role', 'from_role', 'previous_role']);
    base.new_role = firstString(roots, ['new_role', 'new_member_role', 'to_role', 'member_role', 'role']);
    const operator = firstString(roots, ['operator_openid', 'operator_id', 'operator']);
    base.operator_openid_tail = operator ? operator.slice(-6) : null;
    return base;
  }
  let rawPerm = firstValue(roots, ['admin_permissions', 'permissions']);
  if (rawPerm == null) {
    const name = firstString(roots, ['permission', 'permission_name', 'perm']);
    if (name) {
      const auth = firstBoolean(roots, ['group_authorized', 'authorized', 'enabled', 'allowed']);
      rawPerm = [{ permission: name, group_authorized: auth === true }];
    }
  }
  const pm = readAdminPermissions(rawPerm);
  base.admin_permissions = pm.admin_permissions;
  base.admin_permissions_present = pm.admin_permissions_present;
  if (pm.admin_permissions_unknown.length) base.admin_permissions_unknown = pm.admin_permissions_unknown;
  return base;
}

export function buildGroupEventLine(eventType, data, meta = {}, now = Date.now()) {
  const receivedAt = Number.isFinite(Number(meta.receivedAt)) ? Number(meta.receivedAt) : now;
  const parsed = parseGroupEvent(eventType, data, { receivedAt }) || { t: new Date(receivedAt).toISOString(), event: String(eventType), groupId: null };
  const withMeta = Object.assign({}, parsed);
  if (meta.eventId != null) withMeta.eventId = String(meta.eventId);
  let rawStr = '';
  try { rawStr = JSON.stringify(data ?? null); } catch { rawStr = String(data); }
  let line;
  try { line = JSON.stringify(Object.assign({}, withMeta, { raw: data ?? null })); } catch { line = JSON.stringify(Object.assign({}, withMeta, { raw: rawStr })); }
  if (line.length > MAX_LINE) {
    let keep = Math.max(0, MAX_LINE - 500);
    for (let i = 0; i < 14; i += 1) {
      line = JSON.stringify(Object.assign({}, withMeta, { raw: rawStr.slice(0, keep), raw_trunc: true, origLen: rawStr.length }));
      if (line.length <= MAX_LINE || keep === 0) break;
      keep = Math.floor(keep * 0.75);
      if (keep < 8) keep = 0;
    }
  }
  return line;
}

export function startGroupInfoEvents(bot, logger, opts = {}) {
  const log = logger || console;
  const enabled = opts.enabled !== undefined ? opts.enabled === true : eventsEnabled();
  try {
    if (!enabled) { log.info && log.info('group-info-events: 已关闭（QQBOT_GROUP_INFO_EVENTS=0）'); return false; }
    if (!bot || typeof bot.on !== 'function') { log.warn && log.warn('group-info-events: 无 bot 实例，跳过'); return false; }
    if (bot.__groupInfoEventsHooked) return true;
    bot.__groupInfoEventsHooked = true;
    const file = opts.file || eventsFile();
    try { mkdirSync(dirname(file), { recursive: true }); } catch {  }
    const seen = new Set();
    bot.on('rawEvent', (rCtx) => {
      try {
        const ev = rCtx && rCtx.eventType;
        if (!ev || !EVENT_SET.has(ev)) return; 
        const line = buildGroupEventLine(ev, rCtx.data, { receivedAt: rCtx.receivedAt, eventId: rCtx.eventId });
        appendFileSync(file, line + '\n', 'utf8');
        if (!seen.has(ev)) {
          seen.add(ev);
          log.info && log.info('group-info-events: 首次收到新事件 ' + ev + '（已解析落盘；TODO 待实测字段）');
        }
      } catch (e) {
        try { log.warn && log.warn('group-info-events 写失败：' + String((e && e.message) || e).slice(0, 120)); } catch {  }
      }
    });
    log.info && log.info('group-info-events: rawEvent 已挂（新事件 ' + NEW_GROUP_EVENTS.length + ' 类 · 只记不动作 · 平台推送待实测）');
    return true;
  } catch (e) {
    try { log.warn && log.warn('group-info-events 启动失败：' + String((e && e.message) || e).slice(0, 120)); } catch {  }
    return false;
  }
}
