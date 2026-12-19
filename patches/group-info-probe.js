export const ADMIN_PERMISSION_KEYS = ['remove_member', 'recall_others_message', 'at_all_members'];
export const ADMIN_PERMISSION_LABELS = {
  remove_member: '移除群成员',
  recall_others_message: '撤回他人消息',
  at_all_members: '@全体成员',
};
export const ANNOUNCES_DEFAULT_MAX_PAGES = 10;
export const ANNOUNCE_SUMMARY_MAX = 120;
export const GROUP_INFO_ENDPOINTS = {
  info: (gid) => '/v2/groups/' + gid + '/info',
  state: (gid) => '/v2/groups/' + gid + '/bot_state',
  announces: (gid) => '/v2/groups/' + gid + '/announces',
};

const clip = (s, n = 200) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const trimId = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
};
const textOrNull = (v) => {
  if (v == null) return null;
  const s = String(v).replace(/^\s+|\s+$/g, '');
  return s ? s : null;
};
const numberOrNull = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const tailId = (v) => {
  const s = trimId(v);
  return s ? s.slice(-6) : null;
};
const timeOrNull = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    try { return new Date(v).toISOString(); } catch { return null; }
  }
  const s = String(v).trim();
  return s || null;
};

export function resolveApi(source) {
  if (!source) return null;
  if (source.api && typeof source.api.get === 'function') return source.api;
  if (typeof source.get === 'function') return source;
  return null;
}

export function explainGroupApiError(err) {
  const msg = String((err && (err.message || err.bizMessage)) || err || '');
  const rawCode = err && (err.bizCode != null ? err.bizCode : (err.code != null ? err.code : err.err_code));
  let code = rawCode != null && rawCode !== '' && Number.isFinite(Number(rawCode)) ? Number(rawCode) : null;
  if (code == null) {
    const m = msg.match(/\b(11703|11293|11253|11001|429|400\d{2})\b/);
    if (m) code = Number(m[1]);
  }
  const rawStatus = err && (err.httpStatus != null ? err.httpStatus : (err.status != null ? err.status : err.statusCode));
  let httpStatus = rawStatus != null && rawStatus !== '' && Number.isFinite(Number(rawStatus)) ? Number(rawStatus) : null;
  if (httpStatus == null) {
    const m = msg.match(/HTTP\s*(\d{3})/i);
    if (m) httpStatus = Number(m[1]);
  }
  const name = String((err && err.name) || '');
  let why = 'platform-error';
  let label = '平台错误';
  let readable = '平台返回错误，原因未识别';
  if (code === 11703 || /11703|不是群管理员|not\s*(a\s*)?(group\s*)?admin/i.test(msg)) {
    why = 'bot-not-admin'; label = '机器人不是群管理员';
    readable = '机器人不是该群管理员（11703），平台拒绝读取该接口';
  } else if (code === 11293 || /11293|非群成员/.test(msg)) {
    why = 'bot-not-in-group'; label = '机器人不在群内';
    readable = '鉴权失败：机器人不在该群（11293），可能已被移出或群已解散';
  } else if (code === 11001 || /11001|不支持的调用/.test(msg)) {
    why = 'unsupported-api'; label = '接口不支持';
    readable = '平台不支持该调用（11001）：接口路径不存在或尚未对本应用开放';
  } else if (code === 11253 || /11253|无接口访问权限/.test(msg)) {
    why = 'app-not-whitelisted'; label = '应用无接口权限';
    readable = '应用无该接口访问权限（11253，应用级白名单/内邀）';
  } else if (httpStatus === 429 || code === 429 || /rate[\s_-]*limit|too\s+many\s+requests|请求过于频繁|已被限流|限流|频繁|429/i.test(msg)) {
    why = 'rate-limited'; label = '触发平台限流';
    readable = '触发平台限流（HTTP 429 / 请求过于频繁），请稍后重试，不要连打';
  } else if (name === 'AbortError' || name === 'TimeoutError' || /timeout|timed\s*out|aborted|超时/i.test(msg)) {
    why = 'timeout'; label = '请求超时';
    readable = '请求超时，平台未在时限内返回';
  } else if (/network\s*error|fetch\s*failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network/i.test(msg)) {
    why = 'network-error'; label = '网络异常';
    readable = '网络异常，未能连到 QQ 开放平台';
  }
  return { why, label, code, httpStatus, detail: clip(msg, 200), message: readable };
}

export function readAdminPermissions(raw) {
  const permissions = { remove_member: false, recall_others_message: false, at_all_members: false };
  const known = [];
  const unknown = [];
  let present = false;
  if (Array.isArray(raw)) {
    present = true;
    for (const entry of raw) {
      if (entry == null) continue;
      if (typeof entry === 'string') {
        if (ADMIN_PERMISSION_KEYS.includes(entry)) {
          permissions[entry] = true;
          if (!known.includes(entry)) known.push(entry);
        } else if (entry.trim()) {
          unknown.push(entry.trim());
        }
        continue;
      }
      if (typeof entry !== 'object') continue;
      const name = String(entry.permission != null ? entry.permission : (entry.name != null ? entry.name : (entry.key != null ? entry.key : ''))).trim();
      if (!name) continue;
      if (!ADMIN_PERMISSION_KEYS.includes(name)) {
        if (!unknown.includes(name)) unknown.push(name);
        continue;
      }
      const v = entry.group_authorized !== undefined ? entry.group_authorized
        : (entry.authorized !== undefined ? entry.authorized
          : (entry.enabled !== undefined ? entry.enabled : (entry.allowed !== undefined ? entry.allowed : entry.value)));
      permissions[name] = v === true;
      if (!known.includes(name)) known.push(name);
    }
  } else if (raw && typeof raw === 'object') {
    present = true;
    for (const k of Object.keys(raw)) {
      if (!ADMIN_PERMISSION_KEYS.includes(k)) {
        if (!unknown.includes(k)) unknown.push(k);
        continue;
      }
      permissions[k] = raw[k] === true;
      if (!known.includes(k)) known.push(k);
    }
  }
  return {
    admin_permissions: permissions,
    admin_permissions_present: present,
    admin_permissions_known: known,
    admin_permissions_unknown: unknown,
  };
}

export function normalizeGroupInfo(raw, groupId) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    groupId: String(groupId == null ? '' : groupId),
    api_group_openid: trimId(r.group_openid),
    name: textOrNull(r.group_name !== undefined ? r.group_name : r.name),
    owner_openid: trimId(r.owner_openid),
    owner_union_openid: trimId(r.owner_union_openid),
    union_group_openid: trimId(r.union_group_openid),
    member_count: numberOrNull(r.group_member_num),
  };
}

export function normalizeBotState(raw, groupId) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const pm = readAdminPermissions(r.admin_permissions);
  return {
    groupId: String(groupId == null ? '' : groupId),
    member_openid: trimId(r.member_openid),
    member_role: textOrNull(r.member_role),
    recv_msg_setting: textOrNull(r.recv_msg_setting),
    allow_proactive_msg: typeof r.allow_proactive_msg === 'boolean' ? r.allow_proactive_msg : null,
    joined_at: timeOrNull(r.joined_at),
    admin_permissions: pm.admin_permissions,
    admin_permissions_present: pm.admin_permissions_present,
    admin_permissions_known: pm.admin_permissions_known,
    admin_permissions_unknown: pm.admin_permissions_unknown,
  };
}

export function normalizeAnnouncement(item, seq = 1, opts = {}) {
  const r = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
  const max = Number.isFinite(Number(opts.maxSummary)) && Number(opts.maxSummary) > 0 ? Math.trunc(Number(opts.maxSummary)) : ANNOUNCE_SUMMARY_MAX;
  const rawContent = typeof r.content === 'string' ? r.content : (typeof r.text === 'string' ? r.text : '');
  const flat = rawContent.replace(/\s+/g, ' ').trim();
  const summary = flat.length > max ? flat.slice(0, max) + '…' : flat;
  return {
    seq,
    type: textOrNull(r.type !== undefined ? r.type : r.announce_type),
    pinned: r.pinned === true || r.is_pinned === true,
    publish_time: timeOrNull(r.publish_time !== undefined ? r.publish_time : (r.publishTime !== undefined ? r.publishTime : (r.publish_at !== undefined ? r.publish_at : (r.create_time !== undefined ? r.create_time : r.created_at)))),
    publisher_name: textOrNull(r.publisher_name !== undefined ? r.publisher_name : (r.publisher && r.publisher.name)),
    publisher_openid_tail: tailId(r.publisher_openid !== undefined ? r.publisher_openid : (r.publisher && r.publisher.openid)),
    summary,
    content_length: rawContent.length,
    read_count: numberOrNull(r.read_count),
    images_count: Array.isArray(r.images) ? r.images.length : (numberOrNull(r.images_count) || 0),
  };
}

export function extractAnnounceList(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];
  for (const k of ['announces', 'list', 'items', 'data']) {
    if (Array.isArray(raw[k])) return raw[k];
  }
  return [];
}

export function extractNextCursor(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const v = raw.next_cursor !== undefined ? raw.next_cursor : (raw.nextCursor !== undefined ? raw.nextCursor : raw.cursor);
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v) && v !== 0) return String(v);
  return '';
}

function noApiResult(groupId) {
  return { ok: false, groupId, why: 'no-api', code: null, httpStatus: null, message: 'bot.api 还没就绪（拿不到 bot.api.get），等下一轮再试' };
}
function badGidResult(groupId) {
  return { ok: false, groupId, why: 'bad-group-id', code: null, httpStatus: null, message: '群 openid 为空，拒绝调用' };
}

export async function probeGroupInfo(apiSource, groupId) {
  const gid = String(groupId == null ? '' : groupId).trim();
  const api = resolveApi(apiSource);
  if (!gid) return badGidResult(gid);
  if (!api) return noApiResult(gid);
  try {
    const raw = await api.get(GROUP_INFO_ENDPOINTS.info(encodeURIComponent(gid)));
    return Object.assign({ ok: true }, normalizeGroupInfo(raw, gid));
  } catch (e) {
    const x = explainGroupApiError(e);
    return { ok: false, groupId: gid, why: x.why, code: x.code, httpStatus: x.httpStatus, detail: x.detail, message: '群信息读取失败：' + x.message };
  }
}

export async function probeBotState(apiSource, groupId) {
  const gid = String(groupId == null ? '' : groupId).trim();
  const api = resolveApi(apiSource);
  if (!gid) return badGidResult(gid);
  if (!api) return noApiResult(gid);
  try {
    const raw = await api.get(GROUP_INFO_ENDPOINTS.state(encodeURIComponent(gid)));
    return Object.assign({ ok: true }, normalizeBotState(raw, gid));
  } catch (e) {
    const x = explainGroupApiError(e);
    return { ok: false, groupId: gid, why: x.why, code: x.code, httpStatus: x.httpStatus, detail: x.detail, message: '机器人群内状态读取失败：' + x.message };
  }
}

export async function listAnnounces(apiSource, groupId, opts = {}) {
  const gid = String(groupId == null ? '' : groupId).trim();
  const api = resolveApi(apiSource);
  if (!gid) return Object.assign(badGidResult(gid), { announcements: [], count: 0, pages: 0, next_cursor: '', truncated: false });
  if (!api) return Object.assign(noApiResult(gid), { announcements: [], count: 0, pages: 0, next_cursor: '', truncated: false });
  const maxPagesRaw = Number(opts.maxPages);
  const maxPages = Number.isFinite(maxPagesRaw) && maxPagesRaw >= 1 ? Math.min(100, Math.trunc(maxPagesRaw)) : ANNOUNCES_DEFAULT_MAX_PAGES;
  const maxSummary = Number.isFinite(Number(opts.maxSummary)) && Number(opts.maxSummary) > 0 ? Math.trunc(Number(opts.maxSummary)) : ANNOUNCE_SUMMARY_MAX;
  const path = GROUP_INFO_ENDPOINTS.announces(encodeURIComponent(gid));
  let cursor = typeof opts.cursor === 'string' ? opts.cursor : '';
  const seen = new Set(cursor ? [cursor] : []);
  let pages = 0;
  let next = '';
  let truncated = false;
  const items = [];
  try {
    while (pages < maxPages) {
      const raw = cursor ? await api.get(path, { cursor }) : await api.get(path);
      pages += 1;
      for (const it of extractAnnounceList(raw)) items.push(normalizeAnnouncement(it, items.length + 1, { maxSummary }));
      next = extractNextCursor(raw);
      if (!next) { cursor = ''; break; }
      if (seen.has(next)) { truncated = true; break; } 
      seen.add(next);
      cursor = next;
      if (pages >= maxPages) { truncated = true; break; }
    }
    return { ok: true, groupId: gid, announcements: items, count: items.length, pages, next_cursor: next, truncated };
  } catch (e) {
    const x = explainGroupApiError(e);
    return {
      ok: false, groupId: gid, announcements: items, count: items.length, pages, next_cursor: next, truncated,
      why: x.why, code: x.code, httpStatus: x.httpStatus, detail: x.detail,
      message: '群公告读取失败：' + x.message,
    };
  }
}

export async function fetchGroupSnapshot(apiSource, groupId, opts = {}) {
  const gid = String(groupId == null ? '' : groupId).trim();
  const fetchedAt = new Date(Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now()).toISOString();
  const info = await probeGroupInfo(apiSource, gid);
  const botState = await probeBotState(apiSource, gid);
  const ann = await listAnnounces(apiSource, gid, opts);
  const brief = (r, extra = {}) => Object.assign({ ok: r.ok === true }, r.ok ? {} : { why: r.why, code: r.code == null ? null : r.code, httpStatus: r.httpStatus == null ? null : r.httpStatus, message: r.message }, extra);
  const checks = {
    info: brief(info),
    bot_state: brief(botState),
    announces: brief(ann, { pages: ann.pages || 0, truncated: ann.truncated === true }),
  };
  const errors = [];
  if (!info.ok) errors.push({ api: 'info', why: info.why, code: info.code, httpStatus: info.httpStatus, message: info.message });
  if (!botState.ok) errors.push({ api: 'bot_state', why: botState.why, code: botState.code, httpStatus: botState.httpStatus, message: botState.message });
  if (!ann.ok) errors.push({ api: 'announces', why: ann.why, code: ann.code, httpStatus: ann.httpStatus, message: ann.message });
  const allOk = info.ok && botState.ok && ann.ok;
  const anyOk = info.ok || botState.ok || ann.ok;
  const emptyPermissions = { remove_member: false, recall_others_message: false, at_all_members: false };
  return {
    ok: allOk,
    partial: anyOk && !allOk,
    groupId: gid,
    fetchedAt,
    name: info.ok ? info.name : null,
    owner_openid: info.ok ? info.owner_openid : null,
    owner_union_openid: info.ok ? info.owner_union_openid : null,
    member_count: info.ok ? info.member_count : null,
    member_role: botState.ok ? botState.member_role : null,
    admin_permissions: botState.ok ? botState.admin_permissions : emptyPermissions,
    admin_permissions_present: botState.ok ? botState.admin_permissions_present === true : false,
    recv_msg_setting: botState.ok ? botState.recv_msg_setting : null,
    allow_proactive_msg: botState.ok ? botState.allow_proactive_msg : null,
    joined_at: botState.ok ? botState.joined_at : null,
    announcements: ann.ok ? ann.announcements : [],
    announcements_count: ann.ok ? ann.count : 0,
    announcements_pages: ann.pages || 0,
    announcements_truncated: ann.truncated === true,
    next_cursor: ann.next_cursor || '',
    checks,
    errors,
  };
}

export function formatAdminPermissions(p) {
  const x = p && typeof p === 'object' ? p : {};
  return ADMIN_PERMISSION_KEYS.map((k) => ADMIN_PERMISSION_LABELS[k] + '=' + (x[k] === true ? '是' : '否')).join('、');
}

export function maskId(v) {
  const s = trimId(v);
  return s ? '…' + s.slice(-6) : '无';
}
