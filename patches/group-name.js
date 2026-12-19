import { existsSync, readFileSync, statSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const MEMBERS_FILE = () => process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const OVERRIDE_FILE = () => process.env.QQBOT_GROUP_NAMES_FILE || join(homedir(), '.dsh-qqbot', 'group-names.json');

const BUILTIN = {
    '764000034': '示例群',
};

let cache = { key: '', map: new Map() };

function loadMap() {
    let mKey = 'x';
    let oKey = 'x';
    let mtime = 0;
    let omtime = 0;
    try { mtime = statSync(MEMBERS_FILE()).mtimeMs; } catch { mtime = 0; }
    try { omtime = existsSync(OVERRIDE_FILE()) ? statSync(OVERRIDE_FILE()).mtimeMs : 0; } catch { omtime = 0; }
    mKey = `${MEMBERS_FILE()}|${mtime}`;
    oKey = `${OVERRIDE_FILE()}|${omtime}`;
    const key = `${mKey}|${oKey}`;
    if (cache.key === key) return cache.map;

    const map = new Map();
    for (const [k, v] of Object.entries(BUILTIN)) map.set(String(k), String(v));
    try {
        const j = JSON.parse(readFileSync(MEMBERS_FILE(), 'utf8'));
        const g = j?.group;
        if (g && g.name) {
            const name = String(g.name).trim();
            if (g.openid) map.set(String(g.openid), name);
            if (g.qq) map.set(String(g.qq), name);
        }
    } catch {  }
    try {
        const o = JSON.parse(readFileSync(OVERRIDE_FILE(), 'utf8'));
        for (const [k, v] of Object.entries(o ?? {})) {
            if (k && v) map.set(String(k), String(v));
        }
    } catch {  }
    cache = { key, map };
    return map;
}

export function groupNameFor(id) {
    const k = String(id ?? '').trim();
    if (!k) return '';
    try { return loadMap().get(k) ?? ''; } catch { return ''; }
}

export function groupQqFor(id) {
    const k = String(id ?? '').trim();
    if (!k) return '';
    try {
        const j = JSON.parse(readFileSync(MEMBERS_FILE(), 'utf8'));
        const g = j?.group;
        const list = Array.isArray(g) ? g : (g && typeof g === 'object' ? [g] : []);
        for (const it of list) {
            const oid = String(it?.openid ?? '').trim();
            const qq = String(it?.qq ?? '').trim();
            if (!oid || !qq) continue;
            if (oid === k) return qq;
            if (qq === k) return qq;
        }
    } catch {  }
    try {
        const o = JSON.parse(readFileSync(OVERRIDE_FILE(), 'utf8'));
        if (!o || typeof o !== 'object' || Array.isArray(o)) return '';
        const pairs = Object.entries(o).filter(([key, val]) => key && typeof val === 'string' && val.trim());
        if (/^\d+$/.test(k)) {
            return pairs.some(([key]) => key === k) ? k : '';
        }
        const val = o[k];
        if (typeof val !== 'string' || !val.trim()) return '';
        const hit = pairs.find(([key, v]) => /^\d+$/.test(key) && String(v).trim() === val.trim());
        return hit ? hit[0] : '';
    } catch { return ''; }
}

const GROUP_SYNC_DIR = () => process.env.QQBOT_GROUP_SYNC_DIR || 'D:/qqbot-data/runtime/qqbot-groupinfo-20261215/sync';
const GROUP_QQ_MAP_FILE = () => process.env.QQBOT_GROUP_QQ_MAP_FILE || join(GROUP_SYNC_DIR(), 'group-qq-map.json');
const GROUP_STATE_FILE = () => process.env.QQBOT_GROUP_STATE_FILE || join(GROUP_SYNC_DIR(), 'group-state.json');
const GROUP_INFO_SYNC_FILE = () => process.env.QQBOT_GROUP_INFO_SYNC_FILE || join(GROUP_SYNC_DIR(), 'group-info-sync.json');
const GROUP_INFO_FILE = () => process.env.QQBOT_GROUP_INFO_FILE || join(homedir(), '.dsh-qqbot', 'group-info.json');
const UNSAFE_NAME_CHARS = /[\u0000-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function sanitizeGroupName(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(UNSAFE_NAME_CHARS, '').replace(/\s+/g, ' ').trim();
}

export function planGroupNameSync({ current = {}, qqMap = null, state = null, infoSync = null, info = null } = {}) {
    const cur = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
    const next = { ...cur };
    const changes = [];
    const skipped = [];
    const st = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
    const mapObj = qqMap && typeof qqMap === 'object' && qqMap.map && typeof qqMap.map === 'object' && !Array.isArray(qqMap.map) ? qqMap.map : {};
    const qqToGid = qqMap && typeof qqMap === 'object' && qqMap.qqToGid && typeof qqMap.qqToGid === 'object' && !Array.isArray(qqMap.qqToGid) ? qqMap.qqToGid : {};
    const liveObj = info && typeof info === 'object' && !Array.isArray(info) ? info : {};
    const bySync = new Map();
    if (infoSync && Array.isArray(infoSync.groups)) {
        for (const g of infoSync.groups) {
            if (g && typeof g.groupId === 'string' && !bySync.has(g.groupId)) bySync.set(g.groupId, g);
        }
    }
    const gids = [];
    const seen = new Set();
    const addGid = (g) => {
        if (typeof g !== 'string' || !/^[0-9A-Fa-f]{16,64}$/.test(g) || seen.has(g)) return;
        seen.add(g); gids.push(g);
    };
    for (const g of Object.keys(st)) addGid(g);
    for (const g of Object.keys(mapObj)) addGid(g);
    for (const g of bySync.keys()) addGid(g);
    for (const g of Object.keys(liveObj)) addGid(g);

    for (const gid of gids) {
        const s = st[gid] && typeof st[gid] === 'object' ? st[gid] : null;
        const y = bySync.get(gid) || null;
        const l = liveObj[gid] && typeof liveObj[gid] === 'object' ? liveObj[gid] : null;
        let raw = null; let src = '';
        if (s && s.status === 'ok' && typeof s.name === 'string' && s.name.trim()) { raw = s.name; src = 'group-state'; }
        if (raw == null && y && y.status === 'ok' && typeof y.name === 'string' && y.name.trim()) { raw = y.name; src = 'group-info-sync'; }
        if (raw == null && l && typeof l.name === 'string' && l.name.trim()) { raw = l.name; src = 'group-info'; }
        if (raw == null) {
            skipped.push({ gid, why: s && s.status === 'failed' ? 'source-failed' : 'no-reliable-name' });
            continue;
        }
        const clean = sanitizeGroupName(raw);
        if (!clean || clean.length > 80) { skipped.push({ gid, why: 'unusable-name' }); continue; }
        let qq = mapObj[gid] ?? (s ? s.qq : undefined) ?? (y ? y.qq : undefined) ?? '';
        if (!qq) { for (const [num, g] of Object.entries(qqToGid)) { if (g === gid) { qq = num; break; } } }
        qq = String(qq ?? '').trim();
        if (!/^\d{5,12}$/.test(qq)) qq = '';
        const oldO = typeof cur[gid] === 'string' ? cur[gid] : undefined;
        const oldQ = qq && typeof cur[qq] === 'string' ? cur[qq] : undefined;
        let desired = clean;
        for (const ex of [oldO, oldQ]) {
            if (typeof ex !== 'string') continue;
            const e = ex.trim();
            if (e && (e === clean || clean.includes(e))) { desired = e; break; }
        }
        if (oldO === undefined) {
            next[gid] = desired; changes.push({ key: gid, gid, qq, from: null, to: desired, action: 'add', source: src });
        } else if (oldO !== desired) {
            next[gid] = desired; changes.push({ key: gid, gid, qq, from: oldO, to: desired, action: 'update', source: src });
        }
        if (qq) {
            if (oldQ === undefined) {
                next[qq] = desired; changes.push({ key: qq, gid, qq, from: null, to: desired, action: 'add', source: src });
            } else if (oldQ !== desired) {
                next[qq] = desired; changes.push({ key: qq, gid, qq, from: oldQ, to: desired, action: 'update', source: src });
            }
        }
    }
    return { names: next, changes, skipped };
}

function readJsonFile(p) {
    try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

export function syncGroupNames({
    namesFile = OVERRIDE_FILE(),
    qqMapFile = GROUP_QQ_MAP_FILE(),
    stateFile = GROUP_STATE_FILE(),
    infoSyncFile = GROUP_INFO_SYNC_FILE(),
    infoFile = GROUP_INFO_FILE(),
    apply = false,
} = {}) {
    const current = readJsonFile(namesFile);
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
        return { ok: false, why: 'bad-names-file', namesFile, changes: [], skipped: [] };
    }
    const plan = planGroupNameSync({
        current, qqMap: readJsonFile(qqMapFile), state: readJsonFile(stateFile), infoSync: readJsonFile(infoSyncFile), info: readJsonFile(infoFile),
    });
    let written = false;
    if (apply && plan.changes.length) {
        try {
            mkdirSync(dirname(namesFile), { recursive: true });
            const tmp = namesFile + '.tmp-' + process.pid + '-' + Date.now();
            writeFileSync(tmp, JSON.stringify(plan.names, null, 2) + '\n', 'utf8');
            renameSync(tmp, namesFile);
            written = true;
            cache = { key: '', map: new Map() };
        } catch (e) {
            return { ok: false, why: 'write-failed:' + (e instanceof Error ? e.message : String(e)), namesFile, changes: plan.changes, skipped: plan.skipped, total: Object.keys(plan.names).length };
        }
    }
    return { ok: true, applied: apply && written, written, namesFile, total: Object.keys(plan.names).length, changes: plan.changes, skipped: plan.skipped, names: plan.names };
}

export function _reset() { cache = { key: '', map: new Map() }; }

export function _dump() { return [...loadMap().entries()]; }
