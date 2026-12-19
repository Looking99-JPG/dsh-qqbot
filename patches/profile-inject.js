import { readFileSync, statSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, openSync, readSync, closeSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import * as attendanceIo from './attendance-io.mjs';
import { LINES } from './persona.js';

const _cleanField = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]/g, ' ').replace(/[〔〕｜（）\[\]]/g, ' ').trim();

export function stripCitations(s) {
    let t = String(s ?? '');
    t = t.replace(/⟪[^⟪⟫]*⟫/g, ' ');
    t = t.replace(/⟪[^⟪⟫]*(?=$|[，,。；;、\n])/g, ' ');
    t = t.replace(/⟪/g, ' ');
    t = t.replace(/[（(]\s*[)）]/g, ' ');
    t = t.replace(/\s*｜\s*(?:｜\s*)+/g, '｜');
    t = t.replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/\s+([，,。；;、！!？?）)])/g, '$1');
    t = t.replace(/^[\s｜]+|[\s｜]+$/g, '');
    return t;
}

export const KEEP_CITE_MIN_CHARS = 4;
export const KEEP_CITE_MAX_CHARS = 12;
export const KEEP_CITE_MAX_ITEMS = 2;
const CITE_FRAG_RE = /⟪([^⟪⟫]{0,200})⟫/g;

export function keepCitationsOn() {
    return String(process.env.QQBOT_PROFILE_KEEP_CITE ?? '1') !== '0';
}

export function verbatimCitations(c) {
    const out = [];
    const seen = new Set();
    const add = (raw) => {
        const clean = String(raw ?? '')
            .replace(/[\r\n\u2028\u2029]/g, ' ')
            .replace(/[｜；。「」]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const cps = Array.from(clean);
        if (cps.length < KEEP_CITE_MIN_CHARS) return;
        if (seen.has(clean)) return;
        seen.add(clean);
        out.push(cps.length > KEEP_CITE_MAX_CHARS
            ? cps.slice(0, KEEP_CITE_MAX_CHARS - 1).join('') + '…'
            : clean);
    };
    if (Array.isArray(c?.quotes)) {
        for (const q of c.quotes) {
            if (out.length >= KEEP_CITE_MAX_ITEMS) break;
            add(q);
        }
    }
    for (const field of ['role', 'topics']) {
        if (out.length >= KEEP_CITE_MAX_ITEMS) break;
        const text = typeof c?.[field] === 'string' ? c[field] : '';
        for (const m of text.matchAll(CITE_FRAG_RE)) {
            if (out.length >= KEEP_CITE_MAX_ITEMS) break;
            const raw = String(m[1] ?? '').trim();
            if (!raw) continue;
            if (/^#/.test(raw) || /^ev:/i.test(raw)) continue;      
            add(raw);
        }
    }
    return out;
}

const ROSTER = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';

const TOPIC_ZH = { wf: '战甲', life: '生活', tech: '技术', gacha: '抽卡', gossip: '八卦', fps: '射击', delta: '三角洲', soul: '魂系', lol: 'LOL' };

let cache = { mtime: -1, members: new Map(), tones: {} };

function load() {
    try {
        const st = statSync(ROSTER);
        if (st.mtimeMs === cache.mtime) return cache;
        const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
        cache = {
            mtime: st.mtimeMs,
            members: new Map(Object.entries(j?.members ?? {})),
            tones: j?.tones ?? {},
        };
        return cache;
    } catch {
        return cache;
    }
}

export function _akaSuffix(m) {
    const aka = Array.isArray(m?.aka)
        ? m.aka.map((s) => String(s ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3)
        : [];
    return aka.length ? `｜曾用名：${aka.join('、')}` : '';
}

export function _sameAsSuffix(m, members) {
    try {
        const ids = Array.isArray(m?.sameAs) ? m.sameAs.map((s) => String(s ?? '').trim()).filter(Boolean) : [];
        if (!ids.length || !members) return '';
        const get = (k) => (typeof members.get === 'function' ? members.get(k) : members[k]);
        const seen = new Set();
        const parts = [];
        for (const pid of ids.slice(0, 2)) {
            const p = get(pid);
            if (!p || p === m) continue;
            const nick = String(p.nick || p.call || pid.slice(-8)).replace(/\s+/g, ' ').trim();
            const bits = [];
            if (p.who) bits.push(`是谁：${p.who}`);
            if (p.likes) bits.push(`爱干：${p.likes}`);
            if (p.accountNote) bits.push(String(p.accountNote));
            let text = bits.length ? bits.join('；') : _portraitClip(p, 80);
            if (!text) continue;
            text = String(text).replace(/\s+/g, ' ').trim();
            const segs = text.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
            const uniq = segs.filter((s) => { if (seen.has(s)) return false; seen.add(s); return true; });
            if (!uniq.length) continue;
            parts.push(`${nick}：${uniq.join('；')}`);
        }
        if (!parts.length) return '';
        let out = parts.join('｜');
        if (out.length > 200) out = out.slice(0, 199) + '…';
        return `｜同一人的另一个号：${out}`;
    } catch { return ''; }
}

export function profileLine(senderId, { maxStyle = 2, maxChars = 400, gid = '' } = {}) {
    if (process.env.QQBOT_PROFILE_INJECT === '0') return '';
    const id = String(senderId ?? '');
    if (!id) return '';
    const { members, tones } = load();
    const m = members.get(id);
    if (!m) return '';

    const who = m.call && m.call !== '待确认' ? m.call : (m.nick || id.slice(-8));

    if (m.kind === 'bot') {
        const what = m.role || '机器人';
        const use = m.use ? `；能干什么：${m.use}` : '';
        return `〔档案〕${who}（#${id.slice(-8)}）｜**是机器人不是群友**（${what}${use}）｜别跟它寒暄、别把它当人聊\n`;
    }

    const lifeStatus = String(m.status || '');
    if (lifeStatus === 'left' || lifeStatus === 'kicked') {
        return `〔档案·久未出现〕${_cleanField(who)}（#${id.slice(-8)}）｜已不在本群（${lifeStatus === 'kicked' ? '被移出' : '退群/失联'}），按新面孔对待，别套旧交情\n`;
    }
    if (lifeStatus === 'dormant') {
        const bits = [];
        if (m.who) bits.push(`是谁：${m.who}`);
        if (m.likes) bits.push(`爱干：${m.likes}`);
        bits.push(`语气=${m.tone || '陌生'}`);
        if (tones[m.tone]) bits.push(`口径：${tones[m.tone]}`);
        bits.push('久未出现');
        const __trust3 = (String(m.source || '') === 'manual' || /^高/.test(String(m.confidence || ''))) ? '〔档案〕' : '〔档案·待核·自动提炼〕';
        return stripCitations(`${__trust3}${_cleanField(who)}（#${id.slice(-8)}）｜${bits.map(_cleanField).join('｜')}`).slice(0, 120 + (tones[m.tone] ? String(tones[m.tone]).length + 3 : 0)) + '\n';
    }

    if (useV2(id)) return profileLineV2(id, { maxChars: 560, gid });

    const bits = [];
    if (m.who) bits.push(`是谁：${m.who}`);
    if (m.likes) bits.push(`爱干：${m.likes}`);
    if (m.attitude) bits.push(`对机器人：${m.attitude}`);
    if (m.relation) bits.push(`语气=${m.tone || '陌生'}（${m.relation}）`);
    else bits.push(`语气=${m.tone || '陌生'}`);

    const style = Array.isArray(m.style)
        ? m.style.filter(Boolean).slice(0, maxStyle).map((s) => String(s).replace(/\s+/g, ' ').trim())
        : [];
    const styleCap = maxStyle;
    if (style.length && styleCap > 0) bits.push(`要点：${style.slice(0, styleCap).join('；')}`);
    if (m.shape) bits.push(`说话：${m.shape}`);
    if (Array.isArray(m.topics) && m.topics.length) {
        bits.push(`话题：${m.topics.slice(0, 4).map((t) => TOPIC_ZH[t] || t).join('/')}`);
    }
    if (m.confidence) bits.push(`置信=${String(m.confidence).split(/[（(]/)[0].trim()}`);
    if (tones[m.tone]) bits.push(`口径：${tones[m.tone]}`);

    const line = `${(String(m.source || '') === 'manual' || /^高/.test(String(m.confidence || ''))) ? '〔档案〕' : '〔档案·待核·自动提炼〕'}${_cleanField(who)}（#${id.slice(-8)}）｜${bits.map(_cleanField).join('｜')}`;
    const tail = _akaSuffix(m) + _sameAsSuffix(m, members);
    if (!tail && line.length > maxChars) return line.slice(0, maxChars) + '…\n';
    if (tail && line.length + tail.length > maxChars) {
        const room = maxChars - tail.length;
        if (room > 1) return line.slice(0, room - 1) + '…' + tail + '\n';
    }
    return line + tail + '\n';
}


export function profileLinesForText(text, { gid = '', max = 2, excludeId = '' } = {}) {
    try {
        if (process.env.QQBOT_PROFILE_INJECT === '0') return [];
        if (String(process.env.QQBOT_PROFILE_MENTION ?? '1') === '0') return [];
        const t = String(text ?? '');
        if (t.length < 2) return [];
        const { members } = load();
        const ex = String(excludeId ?? '');
        const cands = [];
        for (const [id, m] of members) {
            if (id === ex) continue;
            const st = String(m.status || '');
            if (st === 'left' || st === 'kicked') continue;
            const names = [m.call, m.nick, ...(Array.isArray(m.aka) ? m.aka : [])]
                .map((s) => String(s ?? '').replace(/\s+/g, ' ').trim())
                .filter((s) => s.length >= 2);
            let hit = '';
            for (const n of names) if (t.includes(n) && n.length > hit.length) hit = n;
            if (hit) cands.push({ id, n: hit });
        }
        cands.sort((a, b) => b.n.length - a.n.length);
        const out = [];
        for (const c of cands) {
            if (out.length >= max) break;
            let line = '';
            try { line = profileLine(c.id, { gid, maxChars: 220 }); } catch { line = ''; }
            if (!line) continue;
            out.push('[提到]' + line.replace(/^〔档案[^〕]*〕/, '〔档案·被提到〕'));
        }
        return out;
    } catch { return []; }
}
export function _resetCache() {
    cache = { mtime: -1, members: new Map(), tones: {} };
    attendanceIo._resetForTest();   
}

const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';
const OWE_FILE = HOME + '/自述/欠账.md';
const JUDGE_FILE = HOME + '/他述/对谁.md';


const ATTEND_FILE = process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const CLOSENESS_TTL_MS = 10 * 60 * 1000;
const DAY_MS = 86400000;
const OWE_STATE_FILE = process.env.QQBOT_OWE_STATE_FILE
    || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'owe-state.json');
const OWE_DONE_RE = /(做了|搞定|办好了|办了|弄好了|弄好|已经|完成了|改好了|补上了|补上)/;
const OWE_WINDOW_MS = 48 * 3600 * 1000;

const _attend = { note: 'moved → attendance-io.mjs' };   

const ARCHIVE_DIR = process.env.QQBOT_ATTEND_ARCHIVE_DIR
    || join(dirname(ATTEND_FILE), '归档', '出勤');
const ARCHIVE_MAX_BYTES = Number(process.env.QQBOT_ARCHIVE_MAX_BYTES) > 0
    ? Number(process.env.QQBOT_ARCHIVE_MAX_BYTES) : 128 * 1024 * 1024;
function attendStats(now = Date.now()) { return attendanceIo.allStats({ now }); }
export function _archScanCount() { return attendanceIo._archScanCount(); }
export function _attendStatsForTest(now = Date.now()) { return attendanceIo._allStatsForTest(now); }
export function attendDegradations() { return attendanceIo.degradations(); }

export function closenessTier({ count = 0, days = 0, idleDays = 0 } = {}) {
    const c = Number(count) || 0;
    const d = Number(days) || 0;
    const idle = Number(idleDays) || 0;
    let tier;
    if (c >= 80 && d >= 30) tier = '老熟人';
    else if (c >= 20 && d >= 7) tier = '熟客';
    else if (c >= 3) tier = '常客';
    else tier = '初识';
    if (idle > 60) return '初识';
    if (idle > 14 && (tier === '老熟人' || tier === '熟客')) return '常客';
    return tier;
}

export function tierOf(senderId, now = Date.now()) {
    const id = String(senderId ?? '');
    const s = attendStats(now).get(id);
    if (!s) return '初识';
    const days = Math.max(0, Math.floor((now - Number(s.first || now)) / DAY_MS));
    const idleDays = Math.max(0, Math.floor((now - Number(s.last || now)) / DAY_MS));
    return closenessTier({ count: s.count, days, idleDays });
}

export function memberOf(senderId) {
    try {
        const { members } = load();
        return members.get(String(senderId ?? '')) || null;
    } catch { return null; }
}

export function closenessLine(senderId, { now = Date.now() } = {}) {
    const id = String(senderId ?? '');
    if (!id) return '';
    const s = attendStats(now).get(id);
    if (!s) return '〔交情〕初识（群里还没见过）\n';
    const days = Math.max(0, Math.floor((now - s.first) / DAY_MS));
    const idleDays = Math.max(0, Math.floor((now - s.last) / DAY_MS));
    const tier = closenessTier({ count: s.count, days, idleDays });
    const tail = idleDays > 14 ? ` · ${idleDays} 天没说话` : '';
    return `〔交情〕${tier}（见过 ${s.count} 次 · 认识 ${days} 天${tail}）\n`;
}

const oweKey = (line) => createHash('sha1').update(String(line).trim()).digest('hex').slice(0, 12);

function readOweState() {
    try {
        const j = JSON.parse(readFileSync(OWE_STATE_FILE, 'utf8'));
        return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
    } catch { return {}; }
}

function writeOweState(obj) {
    try {
        mkdirSync(dirname(OWE_STATE_FILE), { recursive: true });
        const tmp = `${OWE_STATE_FILE}.tmp`;
        writeFileSync(tmp, JSON.stringify(obj), 'utf8');
        renameSync(tmp, OWE_STATE_FILE);
        return true;
    } catch { return false; }
}

function parseOweRows() {
    const rows = [];
    for (const ln of String(_readSmall(OWE_FILE)).split(/\r?\n/)) {
        if (!/^\s*-\s*\[/.test(ln)) continue;
        const m = /^\s*-\s*\[([^\]]*)\]\s*([\s\S]*)$/.exec(ln);
        const dateStr = String(m?.[1] ?? '').trim().slice(0, 10);
        const ts = Date.parse(`${dateStr}T00:00:00+08:00`);
        rows.push({ line: ln, key: oweKey(ln), ts: Number.isNaN(ts) ? null : ts, body: String(m?.[2] ?? '').trim() });
    }
    return rows;
}

export function settleOwe(text, { now = Date.now(), windowMs = OWE_WINDOW_MS } = {}) {
    try {
        const t = String(text ?? '');
        if (!t || !OWE_DONE_RE.test(t)) return { ok: false };
        const done = readOweState();
        const hit = parseOweRows()
            .filter((r) => !done[r.key]?.done)
            .filter((r) => r.ts !== null && now - r.ts >= 0 && now - r.ts <= windowMs)
            .sort((a, b) => b.ts - a.ts)[0];
        if (!hit) return { ok: false };
        done[hit.key] = { done: true, at: new Date(now).toISOString(), why: t.replace(/\s+/g, ' ').slice(0, 40) };
        return { ok: writeOweState(done), key: hit.key };
    } catch { return { ok: false }; }
}


const V2_FILE = process.env.QQBOT_PROFILE_V2_FILE || 'D:/qqbot-data/QQ群数据/关系卡灰度.json';
let _v2 = null;
let _v2All = false;
function v2Ids() {
    if (_v2) return _v2;
    const env = String(process.env.QQBOT_PROFILE_V2_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (env.length) { _v2 = new Set(env); return _v2; }
    try {
        const j = JSON.parse(readFileSync(V2_FILE, 'utf8'));
        if (!Array.isArray(j) && String(j?.mode || '').toLowerCase() === 'all') {
            _v2All = true;                       
            _v2 = new Set();
            return _v2;
        }
        _v2 = new Set(Array.isArray(j) ? j : (j?.ids || []));
    } catch {
        _v2 = new Set();
    }
    return _v2;
}

export function _useV2(id) {
    const set = v2Ids();
    return _v2All || set.has(id);
}
function useV2(id) {
    return _useV2(id);
}

function _readSmall(p) {
    try { return readFileSync(p, 'utf8'); } catch { return ''; }
}

function _lastHit(text, needle) {
    if (!needle) return '';
    let hit = '';
    for (const ln of String(text).split(/\r?\n/)) if (ln.includes(needle)) hit = ln;
    return hit;
}

export function _viewOf(m, id) {
    const tag = String(id).slice(-8);
    const judge = _readSmall(JUDGE_FILE);
    let view = '';
    for (const ln of String(judge).split(/\r?\n/)) {
        if (!/^\s*\[?-?\s*\[|^\s*\[/.test(ln) && !/^\s*\[\d{4}-/.test(ln)) continue;
        if (!ln.includes(tag)) continue;
        if (/游戏名|自报|真名|QQ\s*\d/.test(ln)) continue;
        const seg = ln.split('｜');
        const body = (seg.length > 1 ? seg.slice(1).join('｜') : ln).replace(/（出处[:：][^）]*）/g, '').trim();
        if (body) view = body;
    }
    if (!view && m?.who) view = _cleanWho(m.who);
    if (!view) view = m?.tone === '陌生' ? '没见过几回，别硬套近乎' : '有来往，但还没摸清底细';
    view = view.replace(/[，。；、\s]+$/, '');
    return [...view].slice(0, 48).join('');
}

function _cleanWho(w) {
    return String(w)
        .replace(/群名片[是为：:]?[^「，。；]*「[^」]*」[，。；]?/g, '')
        .replace(/群名片[^，。；]*/g, '')
        .replace(/真名[^，。；]*/g, '')
        .replace(/进群时间[^，。；]*/g, '')
        .replace(/QQ\s*\d+/g, '')
        .replace(/[（(]\s*[)）]/g, '')
        .replace(/[，。；、]{2,}/g, '，')
        .replace(/^[，。；、\s]+/, '')
        .trim();
}

export function _oweOf(m, id) {
    const names = [m?.call, m?.nick].filter(Boolean);
    const done = readOweState();
    let line = '';
    let bestTs = -Infinity;
    for (const r of parseOweRows()) {
        if (done[r.key]?.done) continue;
        if (!names.some((n) => n && r.line.includes(n))) continue;
        const ts = r.ts ?? -Infinity;
        if (ts >= bestTs) { bestTs = ts; line = r.line; }
    }
    if (line) {
        const body = line.replace(/^\s*-\s*\[[^\]]*\]\s*/, '')
            .split('｜').slice(1).join('｜')
            .replace(/｜\s*出处[:：][^｜]*$/, '')
            .trim();
        if (body) return [...body].slice(0, 40).join('');
    }
    const judge = _readSmall(JUDGE_FILE);
    const tag = String(id).slice(-8);
    const jl = _lastHit(judge, tag) || _lastHit(judge, names[0] || '');
    if (jl && /欠|答应|没给|回头|下次/.test(jl)) {
        const b = jl.split('｜').slice(1).join('｜').replace(/（出处[:：][^）]*）/g, '').trim();
        if (b) return [...b].slice(0, 30).join('');
    }
    if (m?.relation === '主人') return LINES.relationOwner;
    if (m?.relation === '家人') return LINES.relationFamily;
    const s = attendStats().get(String(id));
    if (!s || s.count < 3) return '跟他还没共过事，别自称熟';
    return `见过 ${s.count} 次，${tierOf(id)}`;
}

export function _portraitClip(m, n = 100) {
    if (process.env.QQBOT_PORTRAIT_INJECT === '0') return '';
    if (!m || m.isBot || m.kind === 'bot') return '';
    const p = String(m?.portrait ?? '').trim();
    if (!p) return '';
    const first = p.split(/(?<=[。！？])/)[0] || p;
    const a = Array.from(first);
    return a.length <= n ? a.join('') : a.slice(0, n).join('') + '…';
}

export function profileLineV2(senderId, { maxChars = 900, gid = '' } = {}) {
    if (process.env.QQBOT_PROFILE_INJECT === '0') return '';
    const id = String(senderId ?? '');
    if (!id) return '';
    const { members, tones } = load();
    const m = members.get(id);
    if (!m) return '';
    const toneTip = tones[m.tone] ? `｜口径：${tones[m.tone]}` : '';
    const who = m.call && m.call !== '待确认' ? m.call : (m.nick || id.slice(-8));
    const rel = m.relation ? `（${m.relation}）` : '';
    let level = 0;
    try {
        const forced = Number(process.env.QQBOT_PROFILE_DETAIL);
        if (Number.isFinite(forced) && forced >= 0 && forced <= 3) {
            level = Math.floor(forced);
        } else {
            const s = attendStats().get(id);
            const days = s ? Math.max(0, Math.floor((Date.now() - s.first) / DAY_MS)) : 0;
            const idleDays = s ? Math.max(0, Math.floor((Date.now() - s.last) / DAY_MS)) : 999;
            const tier = closenessTier({ count: s?.count ?? 0, days, idleDays });
            if (m.relation === '主人' || m.relation === '家人' || tier === '老熟人') level = 3;
            else if (tier === '熟客') level = 2;
            else if (tier === '常客') level = 1;
            else level = 0;
        }
    } catch { level = 1; }
    const cap = Math.min(maxChars, ([120, 260, 380, 520][level] ?? maxChars) + toneTip.length);
    const clip = level >= 1 ? _portraitClip(m) : '';
    const live = clip ? `｜实况=${_cleanField(stripCitations(clip))}` : '';
    const __trust = (String(m.source || '') === 'manual' || /^高/.test(String(m.confidence || '')))
        ? '〔档案〕' : '〔档案·待核·自动提炼〕';
    const line = `${__trust}${_cleanField(who)}${_cleanField(rel)}｜${_cleanField(_viewOf(m, id))}${live}｜尺度=${m.tone || '陌生'}${toneTip}｜${_cleanField(_oweOf(m, id))}`;
    let v2 = '';
    try {
        const v2f = process.env.QQBOT_PROFILE_V2_FILE || join(homedir(), '.dsh-qqbot', 'profile-v2.json');
        if (existsSync(v2f) && gid) {
            const store = JSON.parse(readFileSync(v2f, 'utf8'));
            let c = store[`${gid}|${id}`];
            if (!c) {
                const legacy = store[id];
                if (legacy && String(legacy.gid ?? '') === String(gid)) c = legacy;
            }
            if (c && !c.state && level >= 2) {
                const bits = [];
                if (c.role) bits.push(`在群角色=${stripCitations(c.role)}`);
                if (c.topics) bits.push(`常聊=${stripCitations(c.topics)}`);
                if (keepCitationsOn()) {
                    const kept = verbatimCitations(c);
                    if (kept.length) bits.push(`原话=${kept.map((x) => `「${x}」`).join('；')}`);
                }
                if (c.note) bits.push(`注意=${stripCitations(c.note)}`);
                if (bits.length) v2 = '｜' + bits.join('｜');
                if (level >= 3) try {
                    const mf = process.env.QQBOT_MEMORY_FILE || join(homedir(), '.dsh-qqbot', 'memory.jsonl');
                    if (existsSync(mf)) {
                        const evs = [];
                        for (const line of readFileSync(mf, 'utf8').split(/\r?\n/)) {
                            if (!line.includes(id)) continue;
                            try { const r = JSON.parse(line); if (r && r.src === 'callback-rule' && String(r.who) === id && !r.invalid) evs.push(String(r.text)); } catch {  }
                        }
                        if (evs.length) v2 += '｜近期=' + stripCitations(evs.slice(-3).join('；'));
                    }
                } catch {  }
            }
        }
    } catch { v2 = ''; }
    const sameTail = _sameAsSuffix(m, members);
    const full = stripCitations(line + sameTail + v2);
    const card = (full.length > cap ? full.slice(0, cap) + '…' : full) + '\n';
    const outLine = closenessLine(id) + card;
    try {
        appendFileSync(process.env.QQBOT_INJECTION_LOG || 'D:/qqbot-data/QQ群数据/injection-log.jsonl', JSON.stringify({
            t: new Date().toISOString(),
            type: 'profile',
            gid: String(gid || ''),
            who: String(id ?? '').slice(-8),
            level, cap,
            hasV2: !!v2,
            hasRecent: /｜近期=/.test(v2),
            chars: outLine.length,
        }) + '\n');
    } catch {  }
    return outLine;
}

if (process.argv[1] && /profile-inject\.js$/.test(process.argv[1]) && process.argv.includes('--selftest') && !process.env.P0_SELFTEST_CHILD) {
    process.env.P0_SELFTEST_CHILD = '1';   
    const fs = await import('node:fs');
    const os = await import('node:os');
    const p = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const root = fs.mkdtempSync(p.join(os.tmpdir(), 'p0-inject-'));
    const arc = p.join(root, '归档', '出勤');
    fs.mkdirSync(arc, { recursive: true });
    const attend = p.join(root, '出勤.jsonl');
    const roster = p.join(root, '成员.json');
    const D = 86400000;
    const iso = (off) => new Date(Date.now() - off * D).toISOString();
    const ln = (id, off) => JSON.stringify({ t: iso(off), senderId: id, peerId: 'G', nick: id }) + '\n';
    const day = (off) => new Date(Date.now() - off * D + 8 * 3600000).toISOString().slice(0, 10);

    fs.writeFileSync(roster, JSON.stringify({ members: {
        A: { nick: 'a', firstSeen: day(24) },      
        B: { nick: 'b' },                           
        C: { nick: 'c', firstSeen: 'bad' },         
    } }));
    fs.writeFileSync(p.join(arc, '出勤-2026-10-01.jsonl'),
        Array.from({ length: 20 }, () => ln('A', 40)).join('') + Array.from({ length: 3 }, () => ln('B', 30)).join(''));
    fs.writeFileSync(attend, ln('A', 1) + ln('A', 1) + ln('B', 0) + ln('C', 0));

    process.env.QQBOT_ATTEND_FILE = attend;
    process.env.QQBOT_ATTEND_ARCHIVE_DIR = arc;
    process.env.QQBOT_ROSTER_FILE = roster;
    const load = async (extraEnv = {}) => {
        Object.assign(process.env, extraEnv);
        return import(pathToFileURL(p.join(import.meta.dirname, 'profile-inject.js')).href + '?st=' + Math.random());
    };

    const m = await load();
    const st = m._attendStatsForTest();
    const A = st.get('A'), B = st.get('B'), C = st.get('C');
    const days = (id) => Math.floor((Date.now() - st.get(id).first) / D);
    const staticTier = (s) => m.closenessTier({ count: s.count, days: Math.floor((Date.now() - s.first) / D), idleDays: 0 });
    const cases = [];
    const ok = (name, cond, got) => cases.push({ name, pass: !!cond, got });
    ok('①现档+归档计数相加（A=20+2）', A && A.count === 22, A && A.count);
    ok('②first 取最早（A 早于归档 40 天 / 建档 24 天）', A && days('A') >= 39, A && days('A') + ' 天');
    ok('③无 firstSeen 的人仍能用出勤 first（B=3+1，30 天）', B && B.count === 4 && days('B') >= 29, B && `${B.count} 次 / ${days('B')} 天`);
    ok('④firstSeen 格式坏不炸（C 走纯出勤）', C && C.count === 1 && days('C') === 0, C && `${C.count} 次 / ${days('C')} 天`);
    ok('⑤熟客门槛因此可达（A: 22 次 / 40 天 ⇒ closenessTier=熟客）',
        staticTier(A) === '熟客', `${A.count} 次 / ${days('A')} 天 ⇒ ${staticTier(A)}`);
    const scans1 = m._archScanCount();
    m._resetCache();                                  
    const m2 = await load();
    m2._attendStatsForTest();                          
    const scans2 = m2._archScanCount();
    m2._attendStatsForTest(Date.now() + 11 * 60 * 1000); 
    const scans3 = m2._archScanCount();
    ok('⑥归档件不会每轮重扫（TTL 过期后仍是同一份缓存）', scans2 === 1 && scans3 === 1, `扫描计数 ${scans2} → ${scans3}`);

    fs.writeFileSync(p.join(arc, '出勤-2026-10-01.jsonl'), ln('A', 40) + '\n');
    m2._attendStatsForTest(Date.now() + 22 * 60 * 1000);
    const scans4 = m2._archScanCount();
    ok('⑦归档改了 mtime 才重扫（计数 +1）', scans4 === scans3 + 1, `${scans3} → ${scans4}`);

    const m3 = await load({ QQBOT_ARCHIVE_MAX_BYTES: '40' });
    const st3 = m3._attendStatsForTest();
    ok('⑧QQBOT_ARCHIVE_MAX_BYTES 生效（只读上限内）', st3.get('A').count <= 2 + 1, `A=${st3.get('A').count}`);

    const m4 = await load({ QQBOT_ATTEND_ARCHIVE_DIR: p.join(root, 'nope') });
    const st4 = m4._attendStatsForTest();
    ok('⑨归档目录不存在不抛（A 只剩现档 2 条）', st4.get('A').count === 2, `A=${st4.get('A').count}`);
    const days4 = Math.floor((Date.now() - st4.get('A').first) / D);
    ok('⑩归档丢失时 firstSeen 兜底（A 仍 ≥23 天）', days4 >= 23, `A first ⇒ ${days4} 天`);

    const mk = (name) => {
        const r = p.join(root, 'h3-' + name);
        fs.mkdirSync(p.join(r, '归档', '出勤'), { recursive: true });
        return {
            root: r,
            attend: p.join(r, '出勤.jsonl'),
            arc: p.join(r, '归档', '出勤'),
            roster: p.join(r, '成员.json'),
        };
    };
    const loadAt = async (t, extraEnv = {}) => {
        process.env.QQBOT_ATTEND_FILE = t.attend;
        process.env.QQBOT_ATTEND_ARCHIVE_DIR = t.arc;
        process.env.QQBOT_ROSTER_FILE = t.roster;
        delete process.env.QQBOT_ARCHIVE_MAX_BYTES;
        fs.writeFileSync(t.roster, JSON.stringify({ members: {} }));
        Object.assign(process.env, extraEnv);
        const m = await import(pathToFileURL(p.join(import.meta.dirname, 'profile-inject.js')).href + '?h3=' + Math.random());
        m._resetCache();
        return m;
    };

    {
        const t = mk('live-only');
        fs.writeFileSync(t.attend, ln('D1', 1) + ln('D1', 2));
        const mm = await loadAt(t);
        const s = mm._attendStatsForTest().get('D1');
        ok('⑪只有现档 ⇒ 只按现档算（2 条）', s && s.count === 2, s && s.count);
    }
    {
        const t = mk('arch-only');
        fs.writeFileSync(p.join(t.arc, '出勤-2026-10-20.jsonl'), ln('D2', 20) + ln('D2', 21) + ln('D2', 22));
        const mm = await loadAt(t);
        const st = mm._attendStatsForTest();
        const s = st.get('D2');
        const deg = mm.attendDegradations().map((d) => d.code);
        ok('⑫只有归档 ⇒ 归档生效 3 条', s && s.count === 3, s && s.count);
        ok('⑫b 现档缺失显式降级（live-missing，不静默）', deg.includes('live-missing'), deg.join(',') || '(空)');
    }
    {
        const t = mk('dedupe');
        const same = ln('D3', 5);
        fs.writeFileSync(p.join(t.arc, '出勤-2026-11-01.jsonl'), same);
        fs.writeFileSync(t.attend, same + ln('D3', 1));
        const mm = await loadAt(t);
        const s = mm._attendStatsForTest().get('D3');
        ok('⑬现档/归档同一行去重（1+1 ⇒ 2，不是 3）', s && s.count === 2, s && s.count);
    }
    {
        const t = mk('bad-arch');
        fs.writeFileSync(p.join(t.arc, '出勤-坏.jsonl'),
            ln('D4', 3) + '{这不是合法 JSON\n' + ln('D4', 4) + '{坏行二\n');
        fs.writeFileSync(t.attend, ln('D4', 1));
        const mm = await loadAt(t);
        const s = mm._attendStatsForTest().get('D4');
        const deg = mm.attendDegradations();
        const badRec = deg.find((d) => d.code === 'archive-bad-lines');
        ok('⑭归档坏行不影响好行（3 条 = 归档 2 + 现档 1）', s && s.count === 3, s && s.count);
        ok('⑭b 坏行显式降级（archive-bad-lines，带行数）',
            !!badRec && /2 行/.test(badRec.detail), badRec ? badRec.detail : '(无降级记录)');
    }
    {
        const t = mk('pack-and-day');
        const row6 = ln('D5', 6);
        fs.writeFileSync(p.join(t.arc, '出勤-2026-11-08-清空前.jsonl'), row6 + row6);   
        fs.writeFileSync(p.join(t.arc, '出勤-2026-11-08.jsonl'), row6 + ln('D5', 7));   
        fs.writeFileSync(t.attend, ln('D5', 1));
        const mm = await loadAt(t);
        const s = mm._attendStatsForTest().get('D5');
        ok('⑮大包+按天件并存合并去重（⇒ 4，不是 5）', s && s.count === 4, s && s.count);
    }

    const strip = m.stripCitations;
    const s1 = strip('定位：主力 ⟪#12⟫ 常答疑 ⟪#3⟫');
    ok('⑪带 ⟪#n⟫ ⇒ 零残留且正文在', !/[⟪⟫]/.test(s1) && s1.includes('主力') && s1.includes('常答疑'), s1);
    const s2 = strip('他爱加班 ⟪#7 天天干到十点 ⟪ev:2026-11-07#1');
    ok('⑫未闭合 ⟪ 也剥掉', !/[⟪⟫]/.test(s2) && s2.includes('他爱加班'), s2);
    const s3 = strip('主力   ⟪#1⟫  常答疑（）');
    ok('⑬双空格压一 + 空括号清掉', !/  /.test(s3) && !/（）/.test(s3), s3);
    const v2f = p.join(root, 'profile-v2.json');
    fs.writeFileSync(v2f, JSON.stringify({ 'G|A': { role: '主力 ⟪#12⟫', topics: '聊深渊 ⟪#3⟫', note: '注意别惹 ⟪ev:2026-11-07#1⟫' } }));
    process.env.QQBOT_PROFILE_V2_FILE = v2f;
    process.env.QQBOT_PROFILE_DETAIL = '3';
    const rline = m.profileLineV2('A', { gid: 'G' });
    delete process.env.QQBOT_PROFILE_DETAIL;
    const still = fs.readFileSync(v2f, 'utf8');
    ok('⑭渲染零引用 + 存储原文保留', !/[⟪⟫]/.test(rline) && rline.includes('主力') && still.includes('⟪#12⟫'), rline.trim().slice(0, 70));

    fs.rmSync(root, { recursive: true, force: true });
    let bad = 0;
    for (const c of cases) { if (!c.pass) bad += 1; console.log(`${c.pass ? '✅' : '❌'} ${c.name} —— ${c.got}`); }
    console.log(`\nP0-1 自检：${cases.length - bad}/${cases.length} 绿`);
    process.exit(bad ? 1 : 0);
}
