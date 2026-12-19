#!/usr/bin/env node

import { closeSync, openSync, readSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { dirname, join } from 'node:path';

const ATTEND_FILE = () => process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const ARCHIVE_DIR = () => process.env.QQBOT_ATTEND_ARCHIVE_DIR || join(dirname(ATTEND_FILE()), '归档', '出勤');
const ROSTER_FILE = () => process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const MAX_BYTES = () => (Number(process.env.QQBOT_ARCHIVE_MAX_BYTES) > 0
    ? Number(process.env.QQBOT_ARCHIVE_MAX_BYTES) : 128 * 1024 * 1024);

export const TTL_MS = 10 * 60 * 1000;
const CHUNK = 1024 * 1024;

let _live = { path: '', mtime: -1, rows: null, at: 0 };
let _arch = new Map();            
let _merged = { at: 0, sig: '', psig: '', stats: new Map() };
let _scans = 0;                   
let _degrade = [];                

const pathSig = () => `${ATTEND_FILE()}|${ARCHIVE_DIR()}|${ROSTER_FILE()}|${MAX_BYTES()}`;

const keyOf = (id, t) => `${t}|${id}`;

function degrade(code, detail = '') {
    if (_degrade.some((d) => d.code === code && d.detail === detail)) return;
    _degrade.push({ at: new Date().toISOString(), code, detail });
    if (_degrade.length > 50) _degrade.shift();
    if (String(process.env.QQBOT_ATTEND_IO_QUIET ?? '') !== '1') {
        try { console.warn(`[attendance-io] degrade ${code}${detail ? ' · ' + detail : ''}`); } catch {  }
    }
}

function bump(rows, id, t) {
    const k = keyOf(id, t);
    const cur = rows.get(k);
    if (cur) cur.n += 1;
    else rows.set(k, { id, t, n: 1 });
}

function liveRows(force = false) {
    const path = ATTEND_FILE();
    let mtime = -1;
    try { mtime = statSync(path).mtimeMs; } catch { mtime = -1; }
    if (!force && path === _live.path && mtime === _live.mtime && _live.rows) return _live.rows;
    const rows = new Map();
    if (mtime < 0) {
        degrade('live-missing', path);
    } else {
        try {
            for (const ln of readFileSync(path, 'utf8').split('\n')) {
                if (!ln.trim()) continue;
                let r;
                try { r = JSON.parse(ln); } catch { continue; }
                const id = String(r?.senderId ?? '');
                const t = Date.parse(r?.t);
                if (!id || Number.isNaN(t)) continue;
                bump(rows, id, t);
            }
        } catch (e) {
            degrade('live-unreadable', String(e && e.message ? e.message : e).slice(0, 80));
        }
    }
    _live = { path, mtime, rows, at: Date.now() };
    return rows;
}

function scanFile(path) {
    _scans += 1;
    const rows = new Map();
    let bad = 0; let truncated = false; let total = 0;
    const limit = MAX_BYTES();
    const dec = new StringDecoder('utf8');
    let fd = -1;
    try {
        fd = openSync(path, 'r');
        const buf = Buffer.allocUnsafe(CHUNK);
        let rest = '';
        for (;;) {
            if (total >= limit) { truncated = true; break; }
            const n = readSync(fd, buf, 0, Math.min(buf.length, limit - total), total);
            if (!n) break;
            total += n;
            const lines = (rest + dec.write(buf.subarray(0, n))).split('\n');
            rest = lines.pop() ?? '';
            for (const ln of lines) {
                if (!ln) continue;
                let r;
                try { r = JSON.parse(ln); } catch { bad += 1; continue; }
                const id = String(r?.senderId ?? '');
                const t = Date.parse(r?.t);
                if (!id || Number.isNaN(t)) continue;
                bump(rows, id, t);
            }
        }
        if (rest) {
            try {
                const r = JSON.parse(rest);
                const id = String(r?.senderId ?? '');
                const t = Date.parse(r?.t);
                if (id && !Number.isNaN(t)) bump(rows, id, t);
                else bad += 1;
            } catch { bad += 1; }
        }
    } catch (e) {
        degrade('archive-file-unreadable', `${path} · ${String(e && e.message ? e.message : e).slice(0, 60)}`);
    } finally {
        if (fd >= 0) { try { closeSync(fd); } catch {  } }
    }
    if (truncated) degrade('archive-truncated', `${path}（上限 ${limit} B）`);
    if (bad > 0) degrade('archive-bad-lines', `${path} · ${bad} 行`);
    return { rows, bad, truncated };
}

function archiveRows() {
    const out = new Map();
    const dir = ARCHIVE_DIR();
    let names = [];
    try {
        names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.jsonl')).sort();
    } catch (e) {
        degrade('archive-dir-missing', dir);
        _arch = new Map();
        return out;
    }
    const alive = new Set();
    for (const name of names) {
        const path = join(dir, name);
        alive.add(path);
        let key = '';
        try { const st = statSync(path); key = `${st.mtimeMs}:${st.size}`; } catch { degrade('archive-file-unreadable', path); continue; }
        let rec = _arch.get(path);
        if (!rec || rec.key !== key) { rec = { key, ...scanFile(path) }; _arch.set(path, rec); }
        for (const [k, v] of rec.rows) {
            const cur = out.get(k);
            if (!cur || v.n > cur.n) out.set(k, v);
        }
    }
    for (const k of [..._arch.keys()]) if (!alive.has(k)) _arch.delete(k);
    return out;
}

const _rosterCache = { mtime: -1, map: null };
function rosterFirstSeen() {
    const path = ROSTER_FILE();
    let mtime = -1;
    try { mtime = statSync(path).mtimeMs; } catch { mtime = -1; }
    if (mtime >= 0 && mtime === _rosterCache.mtime && _rosterCache.map) return _rosterCache.map;
    const map = new Map();
    if (mtime < 0) {
        degrade('roster-missing', path);
    } else {
        try {
            const j = JSON.parse(readFileSync(path, 'utf8'));
            for (const [id, m] of Object.entries(j?.members || {})) {
                const d = typeof m?.firstSeen === 'string' ? m.firstSeen.trim() : '';
                if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
                const t = Date.parse(`${d}T00:00:00+08:00`);
                if (Number.isFinite(t)) map.set(id, t);
            }
        } catch (e) {
            degrade('roster-unreadable', String(e && e.message ? e.message : e).slice(0, 60));
        }
    }
    _rosterCache.mtime = mtime;
    _rosterCache.map = map;
    return map;
}

function mergedStats(now = Date.now(), force = false) {
    const psig = pathSig();
    if (psig !== _merged.psig) { force = true; _arch = new Map(); _merged = { at: 0, sig: '', psig, stats: new Map() }; }
    const live = liveRows(force);
    const arch = archiveRows();
    const sig = `${live.size}|${arch.size}|${_live.mtime}`;
    if (!force && sig === _merged.sig && now - _merged.at < TTL_MS) return _merged.stats;

    const union = new Map();                 
    for (const [k, v] of live) union.set(k, v);
    for (const [k, v] of arch) {
        const cur = union.get(k);
        if (!cur || v.n > cur.n) union.set(k, v);
    }
    const stats = new Map();
    for (const { id, t, n } of union.values()) {
        const s = stats.get(id) || { count: 0, first: t, last: t };
        s.count += n;
        if (t < s.first) s.first = t;
        if (t > s.last) s.last = t;
        stats.set(id, s);
    }
    for (const [id, f0] of rosterFirstSeen()) {
        const s = stats.get(id);
        if (s && f0 < s.first) s.first = f0;
    }
    _merged = { at: now, sig, psig, stats };
    return stats;
}


export function statsFor(senderId, { now = Date.now() } = {}) {
    const id = String(senderId ?? '');
    if (!id) return null;
    const s = mergedStats(now).get(id);
    return s ? { count: s.count, first: s.first, last: s.last } : null;
}

export function allStats({ now = Date.now() } = {}) {
    return mergedStats(now);
}

export function degradations() { return _degrade.slice(); }


export function _resetForTest() {
    _live = { path: '', mtime: -1, rows: null, at: 0 };
    _arch = new Map();
    _merged = { at: 0, sig: '', psig: '', stats: new Map() };
    _degrade = [];
    _scans = 0;
    _rosterCache.mtime = -1;
    _rosterCache.map = null;
}

export function _archScanCount() { return _scans; }

export function _allStatsForTest(now = Date.now()) { return mergedStats(now, true); }
