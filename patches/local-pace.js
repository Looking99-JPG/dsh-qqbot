import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync, openSync, readSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { openState } from './state-store.js';
import { BOT } from './persona.js';
import { conflictDampForGate, noteColdReply } from './conflict-dampen.mjs';
import { classifyVisualOnly } from './inbound-gates.mjs';

const ROSTER = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const ATTEND = process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const QUOTA = process.env.QQBOT_QUOTA_FILE || 'D:/qqbot-data/QQ群数据/额度.json';
const GATE_LOG = process.env.QQBOT_REPLY_GATE_LOG || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'reply-gate.jsonl');
const GATE_LOG_MAX_DEFAULT = 8 * 1024 * 1024;
let gateLogWrites = 0;
export function rotateGateLogIfNeeded(force = false) {
  gateLogWrites += 1;
  if (!force && gateLogWrites !== 1 && gateLogWrites % 200 !== 0) return false;
  try {
    const max = Number(process.env.QQBOT_REPLY_GATE_MAX_BYTES) > 0 ? Number(process.env.QQBOT_REPLY_GATE_MAX_BYTES) : GATE_LOG_MAX_DEFAULT;
    if (!existsSync(GATE_LOG) || statSync(GATE_LOG).size <= max) return false;
    const old = GATE_LOG + '.1';
    try { if (existsSync(old)) unlinkSync(old); } catch {  }
    renameSync(GATE_LOG, old);
    return true;
  } catch { return false;  }
}
const GROUP_PARAMS = process.env.QQBOT_GROUP_PARAMS_FILE || 'D:/qqbot-data/QQ群数据/群参数.json';
let _gp = { mtime: -1, map: new Map() };
function groupParams() {
    if (String(process.env.QQBOT_GROUP_PARAMS ?? '').trim() === '0') return new Map();  
    try {
        if (!existsSync(GROUP_PARAMS)) return _gp.map;
        const st = statSync(GROUP_PARAMS);
        if (st.mtimeMs === _gp.mtime) return _gp.map;
        const j = JSON.parse(readFileSync(GROUP_PARAMS, 'utf8'));
        const map = new Map();
        for (const [k, v] of Object.entries(j ?? {})) {
            if (k.startsWith('_') || !v || typeof v !== 'object') continue;
            const f = Number(v.replyPFactor);
            if (Number.isFinite(f) && f >= 0 && f <= 2) map.set(String(k), f);
        }
        _gp = { mtime: st.mtimeMs, map };
        return map;
    } catch {
        return _gp.map;   
    }
}
export function groupReplyFactor(peerId) {
    try { return groupParams().get(String(peerId ?? '')) ?? 1; } catch { return 1; }
}

const num = (k, d) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v >= 0 ? v : d;
};

const nextAllowedAt = new Map();
const activeChat = new Map();
const imageMentions = new Map();

const TONE_WEIGHT = {
  亲昵傲娇: 1.25,
  熟客俏皮: 1.0,
  半熟客气: 0.8,
  冷淡克制: 0.35,
  陌生: 0.2,
};

function mentionsOtherFish(text) {
  try {
    const t = String(text ?? '');
    if (!t) return false;
    const SELF = /(鲸鱼娘|大肥鱼|本鲸|肥鱼|机器人)/;
    if (SELF.test(t)) return false;                 
    const mine = new Set([BOT.name, '鲸鱼', BOT.nickname, BOT.self, '肥鱼']);
    for (const m of loadRoster().values()) {
      for (const raw of [m?.call, m?.nick]) {
        const n = String(raw ?? '').trim();
        if (n.length < 2 || mine.has(n)) continue;
        if (!/[鱼鲸]/.test(n)) continue;
        if (t.includes(n)) return true;
      }
    }
    return false;
  } catch { return false; }
}

function loadRoster() {
  try {
    const p = process.env.QQBOT_ROSTER_FILE || ROSTER;
    if (!existsSync(p)) return new Map();
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return new Map(Object.entries(j?.members ?? {}));
  } catch {
    return new Map();
  }
}

let inboundSeq = 0;
const triggerSeq = new Map();
const normPeer = (p) => String(p ?? '').replace(/^(group|c2c):/, '');
export function markTrigger(peerId) { triggerSeq.set(normPeer(peerId), inboundSeq); }
export function staleCount(peerId) {
  const t = triggerSeq.get(normPeer(peerId));
  return t === undefined ? 0 : inboundSeq - t;
}
export function clearTrigger(peerId) { triggerSeq.delete(normPeer(peerId)); }

const recentSenders = new Map();
function noteSender(peerId, senderId) {
  if (!peerId || !senderId) return;
  const key = String(peerId);
  const arr = recentSenders.get(key) ?? [];
  arr.push({ id: String(senderId), t: Date.now() });
  while (arr.length > 12) arr.shift();
  recentSenders.set(key, arr);
}

export function parseForwardSegments(raw) {
  const s = String(raw ?? '');
  if (!/的聊天记录/.test(s) || !/===\s*消息\s*\d+\s*===/.test(s)) return null;
  const parts = s.split(/===\s*消息\s*\d+\s*===/).slice(1);
  const out = [];
  for (const p of parts) {
    const seg = p.trim();
    if (!seg) continue;
    const m = seg.match(/\[发送者\]\s*([^\s[\]]+)/);
    const who = m ? m[1] : '';
    const body = seg
      .replace(/\[消息内容\]/g, '')
      .replace(/\[发送者\]\s*[^\s[\]]+/g, '')
      .replace(/类型[:：]\s*\S+/g, '')
      .replace(/文件名[:：]\s*\S+/g, '')
      .replace(/尺寸[:：]\s*\S+/g, '')
      .replace(/大小[:：]\s*\S+/g, '')
      .replace(/URL[:：]\s*\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    if (body || who) out.push({ s: who.slice(0, 40), t: body });
    if (out.length >= 20) break;
  }
  return out.length ? out : null;
}

export function splitAttendanceSegments(text, fallbackName = '') {
  const s = String(text ?? '');
  if (!/〔[^〕]+〕/.test(s)) return [];
  const parts = s.split(/(?=〔)/).map((x) => x.trim()).filter(Boolean);
  const segs = [];
  for (const part of parts) {
    const m = part.match(/^〔([^〕]+)〕([\s\S]*)$/);
    if (m) segs.push({ name: String(m[1]).slice(0, 40), text: String(m[2]).trim() });
    else if (segs.length) segs[segs.length - 1].text += ' ' + part;
    else segs.push({ name: String(fallbackName ?? ''), text: part });
  }
  return segs.filter((x) => x.text);
}

export function recordAttendance({ scope, peerId, senderId, senderName, text, rawEventType, attachments = [], mixed = false }) {
  const nowMs = Date.now();                    
  try { noteSender(peerId, senderId); } catch {  }
  try { inboundSeq += 1; } catch {  }
  try {
    const norm = String(text ?? '')
      .replace(/\[Chat history begins\][\s\S]*?\[Chat history ends\]\s*/g, '')
      .replace(/\[Current message\]\s*/g, '')
      .replace(/^\[[^\]]*\]\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    const segs = splitAttendanceSegments(norm, String(senderName ?? ''));
    if (segs.length >= 2) {
      for (const seg of segs) {
        const same = String(seg.name) === String(senderName ?? '');
        appendFileSync(ATTEND, JSON.stringify({
          t: new Date(nowMs).toISOString(),
          scope, rawEventType: String(rawEventType ?? ''),
          peerId: String(peerId ?? ''),
          senderId: same ? String(senderId ?? '') : '',
          nick: seg.name,
          text: seg.text.slice(0, 200),   
          mixed: true,
        }) + '\n', 'utf8');
      }
      return true;
    }
    const raw = norm.slice(0, 200);
    const line = JSON.stringify({
      t: new Date(nowMs).toISOString(),
      scope,
      rawEventType: String(rawEventType ?? ''),
      peerId: String(peerId ?? ''),
      senderId: String(senderId ?? ''),
      nick: String(senderName ?? '').slice(0, 40),
      text: raw,
      mixed: mixed ? true : undefined,
      fwd: parseForwardSegments(raw) || undefined,
      img: Array.isArray(attachments) ? attachments.slice(0, 3).map((a) => ({ ct: String(a?.content_type ?? a?.contentType ?? '').slice(0, 40), url: String(a?.url ?? a?.proxyUrl ?? '').slice(0, 300) })).filter((x) => x.url) : [],
    });
    rollAttend(nowMs);
    appendFileSync(ATTEND, line + '\n', 'utf8');
    attendTick = (attendTick + 1) % 500;
    if (attendTick === 0) rollAttend(nowMs);
  } catch {
  }
}

let attendTick = 0;

function localDay(ms = Date.now()) {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function lastAttendDay() {
  try {
    const st = statSync(ATTEND);
    if (!st.size) return '';
    const len = Math.min(16384, st.size);
    const buf = Buffer.alloc(len);
    const fd = openSync(ATTEND, 'r');
    try { readSync(fd, buf, 0, len, st.size - len); } finally { closeSync(fd); }
    const lines = buf.toString('utf8').split('\n').filter(Boolean);
    const last = lines[lines.length - 1];
    if (!last) return '';
    const o = JSON.parse(last);
    const t = Date.parse(o?.t);
    return Number.isFinite(t) ? localDay(t) : '';
  } catch { return ''; }
}

function archiveAttend(day) {
  try {
    const dir = join(dirname(ATTEND), '归档', '出勤');
    mkdirSync(dir, { recursive: true });
    let to = join(dir, `出勤-${day}.jsonl`);
    for (let i = 2; existsSync(to); i += 1) to = join(dir, `出勤-${day}-p${i}.jsonl`);
    const body = readFileSync(ATTEND, 'utf8');
    writeFileSync(to, body, 'utf8');
    const n1 = body.split('\n').filter(Boolean).length;
    const n2 = readFileSync(to, 'utf8').split('\n').filter(Boolean).length;
    if (n1 !== n2) return false;
    writeFileSync(ATTEND, '', 'utf8');
    return true;
  } catch { return false; }
}

let attendDay = '';
export function _attendDay() { return attendDay; }
export function _resetAttendDay() { attendDay = ''; }

export function rollAttend(dayMs = Date.now()) {
  try {
    const day = localDay(dayMs);
    if (!attendDay) attendDay = lastAttendDay() || day;   
    if (day !== attendDay) {                              
      if (!archiveAttend(attendDay)) return;              
      attendDay = day;
      return;                                             
    }
    attendTickSize = (attendTickSize + 1) % 500;          
    if (attendTickSize) return;
    const maxMB = Number(process.env.QQBOT_ATTEND_MAX_MB) > 0 ? Number(process.env.QQBOT_ATTEND_MAX_MB) : 8;
    if (statSync(ATTEND).size < maxMB * 1024 * 1024) return;
    archiveAttend(attendDay);
  } catch {
  }
}

let attendTickSize = 0;


export function noteImageMention({ senderId, now = Date.now() }) {
  try {
    const n = num('QQBOT_IMAGE_SPAM_N', 3);
    const win = num('QQBOT_IMAGE_SPAM_MS', 600_000);
    const key = String(senderId ?? '');
    const arr = (imageMentions.get(key) ?? []).filter((t) => now - t < win);
    arr.push(now);
    imageMentions.set(key, arr);
    return { ignoreImages: arr.length > n, count: arr.length };
  } catch {
    return { ignoreImages: false, count: 0 };
  }
}


function hourWeight(h) {
  if (h >= 2 && h < 7) return 0.15;
  if (h >= 7 && h < 10) return 0.8;
  if (h >= 10 && h < 18) return 1.0;
  if (h >= 18 && h < 24) return 1.25;
  return 0.4; 
}

function loadQuota(today) {
  try {
    if (existsSync(QUOTA)) {
      const j = JSON.parse(readFileSync(QUOTA, 'utf8'));
      if (j?.date === today) return j;
    }
  } catch {
  }
  return { date: today, used: 0, byHour: {} };
}

function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function saveQuota(q) {
  try {
    writeFileSync(QUOTA, JSON.stringify(q, null, 2) + '\n', 'utf8');
  } catch {
  }
}

export function quotaGate({ now = new Date() } = {}) {
  try {
    const total = num('QQBOT_DAILY_QUOTA', 2000);
    const today = todayKey(now);   
    const q = loadQuota(today);
    const h = now.getHours();
    const usedHour = q.byHour?.[String(h)] ?? 0;
    let weightLeft = 0;
    for (let i = h; i < 24; i += 1) weightLeft += hourWeight(i);
    const quotaLeft = Math.max(0, total - (q.used ?? 0));
    const allow = Math.max(1, Math.floor((quotaLeft * hourWeight(h)) / Math.max(0.0001, weightLeft)));
    if (usedHour >= allow) return { ok: false, allow, usedHour, reason: `hour-quota ${usedHour}/${allow}` };
    return { ok: true, allow, usedHour, reason: `ok ${usedHour}/${allow}` };
  } catch {
    return { ok: true, allow: 0, usedHour: 0, reason: 'quota-fail-open' };
  }
}

export function noteReplySent({ now = new Date() } = {}) {
  try {
    const today = todayKey(now);   
    const q = loadQuota(today);
    const h = String(now.getHours());
    q.used = (q.used ?? 0) + 1;
    q.byHour[h] = (q.byHour[h] ?? 0) + 1;
    saveQuota(q);
  } catch {
  }
}

export const PEAK_DEFAULTS = { hours: '9-17', factor: 0.5, days: '1-5' };

export function parsePeakHours(spec = PEAK_DEFAULTS.hours) {
  try {
    const set = new Set();
    for (const part of String(spec).split(/[,，\s]+/)) {
      if (!part) continue;
      const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(part);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (!(a >= 0 && b <= 23 && a <= b)) continue;
        for (let h = a; h <= b; h += 1) set.add(h);
        continue;
      }
      const h = Number(part);
      if (Number.isInteger(h) && h >= 0 && h <= 23) set.add(h);
    }
    return set.size ? set : null;
  } catch { return null; }
}

export function peakReplyFactor(now = Date.now()) {
  try {
    if (/^(0|off|false|no)$/i.test(String(process.env.QQBOT_PEAK ?? '1').trim())) return 1;
    const f = Number(process.env.QQBOT_PEAK_FACTOR);
    const factor = Number.isFinite(f) && f > 0 && f < 1 ? f : PEAK_DEFAULTS.factor;
    const days = parsePeakHours(process.env.QQBOT_PEAK_DAYS || PEAK_DEFAULTS.days);
    if (!days || !days.has(new Date(now).getDay())) return 1;
    const hours = parsePeakHours(process.env.QQBOT_PEAK_HOURS || PEAK_DEFAULTS.hours);
    if (!hours || !hours.has(new Date(now).getHours())) return 1;
    return factor;
  } catch { return 1; }
}


export function shouldReplyGroup(args) {
  const d = _decideReplyGroup(args);
  try {
    const rec = {
      t: new Date().toISOString(),
      peer: String(args?.peerId ?? '').slice(-8),
      sender: String(args?.senderId ?? '').slice(-8),
      mentioned: args?.wasMentioned === true,
      reply: d.reply === true,
      reason: String(d.reason ?? ''),
    };
    rotateGateLogIfNeeded();
    appendFileSync(GATE_LOG, JSON.stringify(rec) + '\n', 'utf8');
  } catch {  }
  return d;
}

const PRIVATE_MATTER_RE = /(加班|熬夜|上到|上班|找了个|找班|工时|生病|发烧|住院|结婚|婚礼|离婚|分手|怀孕|体检|工资|辞职|离职|考试|面试|搬走|搬去)/;
const OTHER_REF_RE = /(他|她|朋友|舍友|室友|同事|同学|老板|领导|我妈|我爸|我哥|我姐|我弟|我妹|别人|人家)/;
const NAME_LIKE_RE = /(^|[\s，。、])([\u4e00-\u9fa5]{2,3})(最近|这两天|昨天|今天|刚才|刚|在|又|已经)?(找了|找|上班|加班|生病|发烧|住院|结婚|婚礼|离婚|分手|怀孕|体检|辞职|离职|考试|面试|搬)/;
let __gateNames = { at: 0, list: [] };
function gateRosterNames() {
  try {
    const mt = existsSync(ROSTER) ? statSync(ROSTER).mtimeMs : 0;
    if (__gateNames.at === mt) return __gateNames.list;
    const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
    const list = [];
    for (const v of Object.values(j.members || {})) {
      for (const k of [v.call, v.nick]) { const n = String(k || '').trim(); if (n.length >= 2 && n.length <= 12) list.push(n); }
    }
    __gateNames = { at: mt, list };
    return list;
  } catch { return []; }
}
export function thirdPartyPrivate(text = '', names = null) {
  const t = String(text || '');
  if (!PRIVATE_MATTER_RE.test(t)) return false;
  const list = Array.isArray(names) ? names : gateRosterNames();
  const nm = NAME_LIKE_RE.exec(t);
  const named = list.some((n) => n && t.includes(n)) || !!(nm && nm[2] && !/^(我|你|他|她|它|我们|你们|他们)/.test(nm[2]));
  const otherRef = OTHER_REF_RE.test(t);
  if (!named && !otherRef) return false;
  if (/^\s*(我|咱|本鲸)/.test(t) && !otherRef && !named) return false;
  return true;
}

function _decideReplyGroup({ peerId, senderId, wasMentioned = false, now = Date.now(), text = '', attachments = [] }) {
  if (wasMentioned !== true && !/^(0|off|false|no)$/i.test(String(process.env.QQBOT_VISUAL_GATE ?? '1').trim())) {
    try {
      const __vis = classifyVisualOnly({ text, attachments });
      if (__vis.only) return { reply: false, reason: `visual-only ${__vis.kind} non-mention` };
    } catch {  }
  }
  if (process.env.QQBOT_PACE === '0') return { reply: true, reason: 'pace-off' };
  let __conf = null;
  try { __conf = conflictDampForGate({ peerId, senderId, mentioned: wasMentioned === true, now }); } catch { __conf = null; }
  const __cw = Number.isFinite(Number(__conf?.userWeight)) ? Math.max(0, Math.min(1, Number(__conf.userWeight))) : 1;
  const __gf = Number.isFinite(Number(__conf?.groupFactor)) ? Math.max(0, Math.min(1, Number(__conf.groupFactor))) : 1;
  const __cold = __conf?.active === true;
  if (wasMentioned) {
    if (__cold) {
      try { noteColdReply({ peerId, senderId, now, state: __conf?.state }); } catch {  }
      return { reply: true, reason: `mentioned conflict-cold u=${__cw.toFixed(2)} g=${__gf.toFixed(2)}`, conflictCold: true };
    }
    return { reply: true, reason: 'mentioned' };
  }
  try { if (thirdPartyPrivate(String(text || ''))) return { reply: false, reason: 'third-party-private' }; } catch {  }

  try {
    const cw = num('QQBOT_CHAT_WINDOW_MS', 180_000);
    const last = activeChat.get(String(senderId ?? '')) ?? 0;
    if (!__cold && cw > 0 && last > 0 && now - last < cw) {
      const pf = peakReplyFactor(now);
      if (pf < 1 && Math.random() >= pf) {
        return { reply: false, reason: `peak-thin active-chat p=${pf.toFixed(2)}` };
      }
      return { reply: true, reason: `active-chat ${Math.round((now - last) / 1000)}s<${Math.round(cw / 1000)}s` };
    }
  } catch {  }
  try {
    const key = String(peerId ?? '');
    const until = nextAllowedAt.get(key) ?? 0;
    if (now < until) {
      return { reply: false, reason: `cooldown ${Math.round((until - now) / 1000)}s` };
    }
    if (PER_SENDER_ON()) {
      const floor = replyFloorBlocked(now);
      if (floor !== null) {
        return { reply: false, reason: `reply-floor ${floor}s` };
      }
      const senderUntil = senderId ? (nextAllowedAt.get(personKey(peerId, senderId)) ?? 0) : 0;
      if (now < senderUntil) {
        return { reply: false, reason: `cooldown-person ${Math.round((senderUntil - now) / 1000)}s` };
      }
    }
    {
      const t = String(text ?? '').trim();
      const endsQ = /[？?]\s*$/.test(t);
      const otherFish = mentionsOtherFish(t);
      const askMe = /(你|本鲸|机器人|大肥鱼|肥鱼|鲸)/.test(t) && /(吗|什么|怎么|多少|哪|谁|为什么|能不能|有没有|咋|是不是)/.test(t);
      if (!__cold && t.length >= 4 && !otherFish && (endsQ || askMe)) return { reply: true, reason: 'question' };
      if (t.length >= 4 && otherFish) return { reply: false, reason: 'other-fish-name' };
    }
    const q = quotaGate({ now: new Date(now) });
    if (!q.ok) return { reply: false, reason: q.reason };
    const baseP = num('QQBOT_GROUP_REPLY_P', 0.62) * groupReplyFactor(peerId);
    const stranger = num('QQBOT_STRANGER_FACTOR', 0.3);
    const member = loadRoster().get(String(senderId ?? ''));
    const weight0 = member
      ? (Number.isFinite(Number(member.weight)) ? Number(member.weight) : (TONE_WEIGHT[member.tone] ?? 0.6))
      : stranger;
    let weight = weight0;
    let fitTag = '';
    if (__cw < 1) { weight *= __cw; fitTag += ` conflict×${__cw.toFixed(2)}`; }
    try {
      const ring = recentSenders.get(String(peerId ?? '')) ?? [];
      const last4 = ring.slice(-4).map((x) => x.id);        
      if (last4.length >= 3 && new Set(last4).size <= 2) { weight *= 0.35; fitTag += ' duo×0.35'; }
      const burst = ring.filter((x) => now - x.t <= 20_000).length;
      if (burst >= 6) { weight *= 0.5; fitTag += ` burst${burst}×0.5`; }
      const rawText = String(text ?? '').trim();
      if (/^(哈|草|6|？|\?|嗯|行|好|啊|哦|这|我|你)[哈草嗯行好？?！!。~～\s]{0,6}$/.test(rawText) && rawText.length <= 8) {
        weight *= 0.5; fitTag += ' echo×0.5';
      }
    } catch {  }
    const pf = peakReplyFactor(now);
    const p = Math.max(0, Math.min(1, baseP * weight * pf * __gf));
    const tag = (member ? `known tone=${member.tone ?? '?'} w=${weight.toFixed(2)}` : `stranger w=${weight.toFixed(2)}`) + fitTag
      + (pf < 1 ? ` peak×${pf.toFixed(2)}` : '')
      + (__gf < 1 ? ` conflict-group×${__gf.toFixed(2)}` : '');
    if (Math.random() >= p) return { reply: false, reason: `dice<${p.toFixed(2)} ${tag}` };
    return { reply: true, reason: `hit p=${p.toFixed(2)} ${tag}` };
  } catch (e) {
    return { reply: true, reason: 'pace-fail-open' };
  }
}

export const HOT_DEFAULTS = { n: 60, hotScale: 0.4, hotMinMs: 8_000 };

export function hotPaceScale(volume = 0) {
    try {
        if (/^(0|off|false|no)$/i.test(String(process.env.QQBOT_HOT_PACE ?? '1').trim())) return 1;
        const n = num('QQBOT_HOT_CHAT_N', HOT_DEFAULTS.n);
        const scale = num('QQBOT_HOT_SCALE', HOT_DEFAULTS.hotScale);
        const v = Number(volume) || 0;
        if (!(n > 0) || !Number.isFinite(scale) || scale <= 0 || scale >= 1) return 1;
        if (v < n) return 1;
        const t = Math.min(1, (v - n) / n);          
        return 1 - (1 - scale) * t;
    } catch {
        return 1;
    }
}

function rollCooldown(volume = 0) {
    const min = num('QQBOT_GROUP_COOLDOWN_MIN_MS', 30_000);
    const max = Math.max(min, num('QQBOT_GROUP_COOLDOWN_MAX_MS', 120_000));
    const base = min + Math.floor(Math.random() * (max - min + 1));
    const s = hotPaceScale(volume);
    if (s >= 1) return base;
    const hotMin = Math.max(0, num('QQBOT_GROUP_COOLDOWN_HOT_MIN_MS', HOT_DEFAULTS.hotMinMs));
    return Math.max(hotMin, Math.round(base * s));
}

const PER_SENDER_ON = () => /^(1|on|true|yes)$/i.test(String(process.env.QQBOT_PACE_PER_SENDER ?? '').trim());
const personKey = (peerId, senderId) => `${String(peerId ?? '')}|${String(senderId ?? '')}`;
let lastReplyAtAll = 0;
const replyCounts = openState('pace-reply-counts');
export const PER_SENDER_DEFAULTS = { floorMs: 8_000, cap: 6, capWinMs: 600_000 };

export function replyFloorBlocked(now = Date.now()) {
    try {
        const floor = num('QQBOT_REPLY_FLOOR_MS', PER_SENDER_DEFAULTS.floorMs);
        if (!(floor > 0) || !lastReplyAtAll) return null;
        const left = floor - (now - lastReplyAtAll);
        return left > 0 ? Math.round(left / 1000) : null;
    } catch {
        return null;
    }
}

function perSenderCapped(peerId, senderId, now = Date.now()) {
    try {
        const cap = num('QQBOT_PER_SENDER_CAP', PER_SENDER_DEFAULTS.cap);
        if (!(cap > 0) || !senderId) return false;
        const win = num('QQBOT_PER_SENDER_CAP_MS', PER_SENDER_DEFAULTS.capWinMs);
        const k = personKey(peerId, senderId);
        const arr = (replyCounts.get(k) ?? []).filter((t) => now - t < win);
        replyCounts.set(k, arr);
        return arr.length >= cap;
    } catch {
        return false;
    }
}

export function resetPaceState() {
    try {
        nextAllowedAt.clear();
        replyCounts.clear();
        lastReplyAtAll = 0;
        activeChat.clear();
        imageMentions.clear();
    } catch {  }
}

export function markGroupReplied(peerId, now = Date.now(), senderId = '', volume = 0) {
  try {
    const base = rollCooldown(volume);
    const perOn = PER_SENDER_ON();
    const capped = perOn && senderId ? perSenderCapped(peerId, senderId, now) : false;
    const ms = capped ? base * 3 : base;
    const key = perOn && senderId ? personKey(peerId, senderId) : String(peerId ?? '');
    nextAllowedAt.set(key, now + ms);
    lastReplyAtAll = now;
    if (perOn && senderId) {
      const k = personKey(peerId, senderId);
      const arr = replyCounts.get(k) ?? [];
      arr.push(now);
      const win = num('QQBOT_PER_SENDER_CAP_MS', PER_SENDER_DEFAULTS.capWinMs);
      replyCounts.set(k, arr.filter((t) => now - t < win));
    if (replyCounts.size > 512) replyCounts.delete(replyCounts.keys()[0]);
    }
    return ms;
  } catch {
    return 0;
  }
}

export function noteDirectReply(senderId, now = Date.now()) {
  try {
    if (senderId) activeChat.set(String(senderId), now);
  } catch {  }
}

if (process.argv[1] && /local-pace\.js$/.test(process.argv[1]) && process.argv.includes('--selftest') && !process.env.P0_SELFTEST_CHILD) {
  process.env.P0_SELFTEST_CHILD = '1';       
  const fs = await import('node:fs');
  const os = await import('node:os');
  const p = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const self = pathToFileURL(p.join(import.meta.dirname, 'local-pace.js')).href;
  const D = 86400000;
  const cases = [];
  const ok = (name, cond, got) => cases.push({ name, pass: !!cond, got });

  const iso = (off) => new Date(Date.now() - off * D).toISOString();
  const dayOf = (off) => new Date(Date.now() - off * D + 8 * 3600000).toISOString().slice(0, 10);
  const row = (off, id = 'U1') => JSON.stringify({ t: iso(off), scope: 'group', peerId: 'G', senderId: id, nick: id, text: 'x' }) + '\n';
  const lines = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0;
  const arcFiles = (root) => { const d = p.join(root, '归档', '出勤'); return fs.existsSync(d) ? fs.readdirSync(d).sort() : []; };

  const fresh = async (seed, extraEnv = {}) => {
    const root = fs.mkdtempSync(p.join(os.tmpdir(), 'p0-pace-'));
    const attend = p.join(root, '出勤.jsonl');
    fs.writeFileSync(attend, seed);
    process.env.QQBOT_ATTEND_FILE = attend;
    for (const k of ['QQBOT_ATTEND_MAX_MB']) delete process.env[k];
    Object.assign(process.env, extraEnv);
    const mod = await import(self + '?st=' + Math.random());
    return { root, attend, mod };
  };
  const mk = (mod, id = 'U9') => mod.recordAttendance({ scope: 'group', peerId: 'G', senderId: id, senderName: id, text: 'hi', rawEventType: 'GROUP_MESSAGE_CREATE' });

  {
    const { root, attend, mod } = await fresh(row(1) + row(1) + row(1));
    mk(mod);
    const arc = arcFiles(root);
    const arcPath = arc.length ? p.join(root, '归档', '出勤', arc[0]) : '';
    ok('①日切：旧档落到 出勤-<昨天>.jsonl 且行数=3', arc.length === 1 && arc[0] === `出勤-${dayOf(1)}.jsonl` && lines(arcPath) === 3, `${arc[0] || '无'} / ${lines(arcPath)} 行`);
    ok('②不丢不双写：现档只剩今天这 1 行，总数 3+1=4', lines(attend) === 1 && lines(arcPath) + lines(attend) === 4, `现档 ${lines(attend)} + 归档 ${lines(arcPath)}`);
    mk(mod);
    ok('③同日不重复切（归档目录仍 1 件，现档 2 行）', arcFiles(root).length === 1 && lines(attend) === 2, `${arcFiles(root).length} 件 / 现档 ${lines(attend)} 行`);
    fs.rmSync(root, { recursive: true, force: true });
  }

  {
    const { root, mod } = await fresh('');
    mk(mod);
    ok('④空档不造空归档（归档目录 0 件）', arcFiles(root).length === 0, `${arcFiles(root).length} 件`);
    fs.rmSync(root, { recursive: true, force: true });
  }

  {
    const { root, attend, mod } = await fresh(row(2) + row(2) + row(1));
    mk(mod);
    const arc = arcFiles(root);
    ok('⑤混日旧档整份搬走（归档 3 行 / 现档 1 行）',
      arc.length === 1 && arc[0] === `出勤-${dayOf(1)}.jsonl` && lines(p.join(root, '归档', '出勤', arc[0])) === 3 && lines(attend) === 1,
      `${arc[0] || '无'} ${arc.length ? lines(p.join(root, '归档', '出勤', arc[0])) : 0} 行`);
    fs.rmSync(root, { recursive: true, force: true });
  }

  {
    const big = Array.from({ length: 40 }, () => row(0)).join('');
    const { root, attend, mod } = await fresh(big, { QQBOT_ATTEND_MAX_MB: '0.001' });
    for (let i = 0; i < 500; i += 1) mod.rollAttend(Date.now());   
    const first = arcFiles(root);
    const p1 = first.length ? p.join(root, '归档', '出勤', first[0]) : '';
    ok('⑥同日写爆落 出勤-<今天>.jsonl（40 行全在）',
      first.length === 1 && first[0] === `出勤-${dayOf(0)}.jsonl` && lines(p1) >= 40 && lines(attend) === 0,
      `${first[0] || '无'} ${first.length ? lines(p1) : 0} 行 / 现档 ${lines(attend)}`);
    fs.appendFileSync(attend, big);
    for (let i = 0; i < 500; i += 1) mod.rollAttend(Date.now());
    const arc = arcFiles(root);
    ok('⑦再爆一次 ⇒ 出勤-<今天>-p2.jsonl（不覆盖已有当日件）',
      arc.length === 2 && arc.includes(`出勤-${dayOf(0)}.jsonl`) && arc.includes(`出勤-${dayOf(0)}-p2.jsonl`), arc.join(','));
    fs.rmSync(root, { recursive: true, force: true });
  }

  {
    const { root, attend, mod } = await fresh(row(1) + row(1));
    fs.writeFileSync(p.join(root, '归档'), 'blocker');            
    mk(mod);
    ok('⑧归档失败不丢行（旧 2 行 + 新 1 行都在现档）', lines(attend) === 3, `现档 ${lines(attend)} 行`);
    ok('⑨归档失败时仍认旧日（下一步还会重试切）', mod._attendDay() === dayOf(1), mod._attendDay());
    fs.rmSync(root, { recursive: true, force: true });
  }

  {
    const { root, attend, mod } = await fresh(row(1) + '{broken json\n');
    mk(mod);
    ok('⑩尾行坏掉不炸（认领今天、不切档、行全在）', arcFiles(root).length === 0 && lines(attend) === 3, `归档 ${arcFiles(root).length} 件 / 现档 ${lines(attend)} 行`);
    fs.rmSync(root, { recursive: true, force: true });
  }

  let bad = 0;
  for (const c of cases) { if (!c.pass) bad += 1; console.log(`${c.pass ? '✅' : '❌'} ${c.name} —— ${c.got}`); }
  console.log(`\nP0-4 自检：${cases.length - bad}/${cases.length} 绿`);
  process.exit(bad ? 1 : 0);
}
