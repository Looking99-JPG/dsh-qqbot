import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = () => join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'state');
const TTL_MS = 1000;

const cache = new Map();   

function fileOf(name) { return join(ROOT(), String(name).replace(/[^\w.-]/g, '_') + '.json'); }

function load(name) {
    const now = Date.now();
    const c = cache.get(name);
    if (c && now - c.at < TTL_MS) return c.data;
    const f = fileOf(name);
    let data = {};
    try {
        if (existsSync(f)) {
            const st = statSync(f);
            if (c && c.mtime === st.mtimeMs) { cache.set(name, { at: now, data: c.data, mtime: st.mtimeMs }); return c.data; }
            const j = JSON.parse(readFileSync(f, 'utf8'));
            if (j && typeof j === 'object' && !Array.isArray(j)) data = j;
            cache.set(name, { at: now, data, mtime: st.mtimeMs });
            return data;
        }
    } catch {  }
    cache.set(name, { at: now, data, mtime: 0 });
    return data;
}

function save(name) {
    const c = cache.get(name);
    const f = fileOf(name);
    try {
        mkdirSync(dirname(f), { recursive: true });
        const tmp = f + '.tmp-' + process.pid;
        writeFileSync(tmp, JSON.stringify(c?.data ?? {}), 'utf8');
        renameSync(tmp, f);
        try { c.mtime = statSync(f).mtimeMs; } catch {  }
    } catch {  }
}

export function openState(name) {
    const key = String(name || 'state');
    const api = {
        get(k) { return load(key)[String(k)]; },
        set(k, v) { const d = load(key); d[String(k)] = v; save(key); return api; },
        delete(k) { const d = load(key); delete d[String(k)]; save(key); return true; },
        has(k) { return Object.prototype.hasOwnProperty.call(load(key), String(k)); },
        add(k) { return api.set(k, true); },
        keys() { return Object.keys(load(key)); },
        all() { return Object.assign({}, load(key)); },
        clear() { cache.set(key, { at: Date.now(), data: {}, mtime: 0 }); save(key); },
        get size() { return Object.keys(load(key)).length; },
    };
    return api;
}

export function _resetStateCache() { cache.clear(); }
