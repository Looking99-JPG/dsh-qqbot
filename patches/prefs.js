import { readFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { LINES } from '../transport/persona.js';

const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';
const FILE = process.env.QQBOT_PREFS_FILE || join(HOME, '自述', '偏好.jsonl');
const ROSTER = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const OVERRIDE = process.env.QQBOT_PERSONA_OVERRIDE || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'persona-override.json');
const SHADOW_DAYS = (() => {
    const v = Number(process.env.QQBOT_PREFS_SHADOW_DAYS);
    return Number.isFinite(v) && v >= 0 ? v : 7;
})();

export const DEFAULTS = { reply_len: '中', sarcasm: 2, proactive_level: 1, priority: [] };
export const ENUMS = {
    reply_len: ['短', '中', '长'],
    sarcasm: [0, 1, 2, 3],
    proactive_level: [0, 1],
};

export function approvedNames() {
    try {
        const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
        const out = new Set();
        for (const m of Object.values(j?.members ?? {})) {
            if (m?.source !== 'manual') continue;
            for (const k of [m.call, m.nick]) {
                const s = String(k ?? '').trim();
                if (s) out.add(s);
            }
        }
        return out;
    } catch { return new Set(); }
}

function readEntries() {
    if (!existsSync(FILE)) return [];
    const rows = [];
    for (const line of readFileSync(FILE, 'utf8').split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        try { rows.push(JSON.parse(s)); } catch {  }
    }
    return rows;
}

function readOverride() {
    try { return JSON.parse(readFileSync(OVERRIDE, 'utf8')) || {}; } catch { return {}; }
}

export function validate(key, value) {
    if (key === 'reply_len') return ENUMS.reply_len.includes(value) ? { ok: true } : { ok: false, why: 'reply_len 只能是 短/中/长' };
    if (key === 'sarcasm') { const n = Number(value); return ENUMS.sarcasm.includes(n) ? { ok: true, value: n } : { ok: false, why: 'sarcasm 只能是 0~3' }; }
    if (key === 'proactive_level') { const n = Number(value); return ENUMS.proactive_level.includes(n) ? { ok: true, value: n } : { ok: false, why: 'proactive_level 只能是 0|1' }; }
    if (key === 'priority') {
        const list = Array.isArray(value) ? value.map(String) : [];
        const ok = approvedNames();
        const bad = list.filter((x) => !ok.has(x));
        if (bad.length) return { ok: false, why: `不在主人已批名单：${bad.join('、')}（只能从成员档 source=manual 的人里挑）` };
        if (list.length > 5) return { ok: false, why: 'priority 最多 5 人' };
        return { ok: true, value: list };
    }
    return { ok: false, why: `不认识的键：${key}（只允许 reply_len / sarcasm / proactive_level / priority）` };
}

export function setPref(key, value, why = '', by = 'self') {
    const v = validate(key, value);
    if (!v.ok) return { ok: false, text: v.why };
    const now = Date.now();
    const shadowUntil = by === 'self' && SHADOW_DAYS > 0 ? new Date(now + SHADOW_DAYS * 86400_000).toISOString() : null;
    const rec = { t: new Date(now).toISOString(), key, value: v.value ?? value, why: String(why ?? '').slice(0, 120), by, shadowUntil };
    try {
        const dir = FILE.slice(0, FILE.lastIndexOf('/')) || FILE.slice(0, FILE.lastIndexOf('\\'));
        if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
        appendFileSync(FILE, JSON.stringify(rec) + '\n', 'utf8');
    } catch (e) { return { ok: false, text: `写不进偏好：${e?.message || e}` }; }
    const note = shadowUntil ? `（影子期到 ${shadowUntil.slice(0, 10)}，先记不生效）` : '';
    return { ok: true, text: `已记下 ${key}=${Array.isArray(rec.value) ? rec.value.join('、') : rec.value}${note}`, rec };
}

export function resetSelf(why = '') {
    const rec = { t: new Date().toISOString(), key: '__reset__', value: null, why: String(why).slice(0, 120), by: 'self', shadowUntil: null };
    try { appendFileSync(FILE, JSON.stringify(rec) + '\n', 'utf8'); return { ok: true, text: '已清掉你自己设的偏好（回默认）' }; }
    catch (e) { return { ok: false, text: `写不进偏好：${e?.message || e}` }; }
}

export function effective(now = Date.now()) {
    const p = { ...DEFAULTS, priority: [...DEFAULTS.priority] };
    const applied = [];
    let lastResetAt = 0;
    const rows = readEntries();
    for (const r of rows) if (r?.key === '__reset__' && r?.by === 'self') lastResetAt = Date.parse(r.t) || 0;
    for (const r of rows) {
        if (!r || r.by !== 'self' || r.key === '__reset__') continue;
        if ((Date.parse(r.t) || 0) < lastResetAt) continue;           
        if (r.shadowUntil && Date.parse(r.shadowUntil) > now) continue; 
        const v = validate(r.key, r.value);
        if (!v.ok) continue;
        if (r.key === 'priority') p.priority = [...(v.value ?? [])];
        else p[r.key] = v.value ?? r.value;
        applied.push(r.key);
    }
    const ov = readOverride();
    for (const [k, val] of Object.entries(ov)) {
        const v = validate(k, val);
        if (!v.ok) continue;
        if (k === 'priority') p.priority = [...(v.value ?? [])];
        else p[k] = v.value ?? val;
        applied.push('owner:' + k);
    }
    return { ...p, applied };
}

export function prefsLine(now = Date.now()) {
    const e = effective(now);
    if (!e.applied || e.applied.length === 0) return '';
    const pri = e.priority && e.priority.length ? `｜优先记：${e.priority.join('、')}` : '';
    return `${LINES.prefsTag}回复 ${e.reply_len}｜阴阳 ${e.sarcasm}/3｜主动 ${e.proactive_level}${pri}\n`;
}

export function pending() {
    const now = Date.now();
    return readEntries().filter((r) => r?.shadowUntil && Date.parse(r.shadowUntil) > now);
}
