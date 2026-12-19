import { readFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOME = join(homedir(), '.dsh-qqbot');

export function ownSayFile() {
    return process.env.QQBOT_OWN_SAY_FILE || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/自述/我说过的话.jsonl';
}

function enabled() {
    return String(process.env.QQBOT_CROSS_GROUP ?? '').trim() !== '0';
}

function hoursWindow() {
    const n = Number(process.env.QQBOT_CROSS_GROUP_HOURS ?? 24);
    return Number.isFinite(n) && n > 0 ? n : 24;
}

function maxGroups() {
    const n = Math.floor(Number(process.env.QQBOT_CROSS_GROUP_MAX ?? 4));
    return Number.isFinite(n) && n > 0 ? n : 4;
}

const INTERVAL_MS = 60 * 60 * 1000;
const lastAt = new Map();

let cache = null;   
let nameCache = null; 

function loadOwnSay() {
    try {
        const f = ownSayFile();
        if (!existsSync(f)) return [];
        const st = statSync(f);
        if (cache && cache.mtimeMs === st.mtimeMs) return cache.rows;
        const rows = readFileSync(f, 'utf8')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .filter((r) => r && typeof r.text === 'string' && r.peerId);
        cache = { mtimeMs: st.mtimeMs, rows };
        return rows;
    } catch { return []; }
}

function loadNames() {
    try {
        const g = join(HOME, 'group-names.json');
        const p = 'D:/qqbot-data/QQ群数据/群档.json';
        const st = statSync(g);
        if (nameCache && nameCache.mtimeMs === st.mtimeMs) return nameCache.map;
        const map = {};
        try { Object.assign(map, JSON.parse(readFileSync(g, 'utf8')) || {}); } catch {  }
        try {
            const prof = JSON.parse(readFileSync(p, 'utf8')) || {};
            for (const [k, v] of Object.entries(prof)) {
                if (k.startsWith('_') || !v || typeof v !== 'object') continue;
                if (v.name && !map[k]) map[k] = String(v.name);
            }
        } catch {  }
        nameCache = { mtimeMs: st.mtimeMs, map };
        return map;
    } catch { return {}; }
}

function openidOf(peerId) {
    const s = String(peerId ?? '');
    const i = s.indexOf(':');
    return i >= 0 ? s.slice(i + 1) : s;
}

export function crossGroupBrief(currentPeerId, { now = Date.now() } = {}) {
    if (!enabled()) return '';
    const cur = String(currentPeerId ?? '').replace(/^group:/, '');
    if (!cur) return '';
    const prev = lastAt.get(cur) || 0;
    if (now - prev < INTERVAL_MS) return '';

    const rows = loadOwnSay();
    if (!rows.length) return '';
    const since = now - hoursWindow() * 3600 * 1000;

    const buckets = new Map();
    for (const r of rows) {
        const p = String(r.peerId || '');
        if (!p.startsWith('group:')) continue;
        const id = openidOf(p);
        if (!id || id === cur) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now + 60 * 1000) continue;
        const text = String(r.text ?? '').trim();
        if (!text) continue;
        const list = buckets.get(id) || [];
        list.push({ t, text });
        buckets.set(id, list);
    }
    if (!buckets.size) return '';

    const names = loadNames();
    const ordered = [...buckets.entries()]
        .map(([id, list]) => {
            list.sort((a, b) => b.t - a.t);
            return { id, latest: list[0], count: list.length };
        })
        .sort((a, b) => b.latest.t - a.latest.t)
        .slice(0, maxGroups());

    const lines = ordered.map((o) => {
        const name = names[o.id] || '另一个群';
        const hm = new Date(o.latest.t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
        return `· ${name}：${hm} 你说过「${clip(o.latest.text, 40)}」`;
    });

    lastAt.set(cur, now);
    return '〔我在别的群（只许知道，不许在群里提）〕\n'
        + lines.join('\n')
        + '\n（这些是你自己的经历；**别在群里提别的群**，也别拿它们当这个群的话题。）\n';
}

function clip(t, n) {
    const a = Array.from(String(t ?? ''));
    return a.length <= n ? a.join('') : a.slice(0, n).join('') + '…';
}

export function _reset() {
    cache = null;
    nameCache = null;
    lastAt.clear();
}
