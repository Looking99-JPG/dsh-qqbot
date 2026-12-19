const SAFETY_MS = Number(process.env.QQBOT_INJECT_SAFETY_MS ?? 24 * 3600 * 1000);
import { openState } from './state-store.js';
const seen = openState('inject-once'); 

const norm = (s) => String(s ?? '').trim();

export function onceFor(key, fn) {
    const k = norm(key);
    if (!k) return '';
    const now = Date.now();
    const last = seen.get(k) ?? 0;
    if (last > 0 && now - last < SAFETY_MS) return '';
    let out = '';
    try { out = fn() || ''; } catch { out = ''; }
    if (out) seen.set(k, now);
    return out;
}

export function resetPeer(peerId) {
    const p = norm(peerId);
    if (!p) { seen.clear(); return seen.size; }
    let n = 0;
    for (const k of [...seen.keys()]) {
        if (k.startsWith(`${p}|`)) { seen.delete(k); n += 1; }
    }
    return n;
}

export function _dump() { return Object.fromEntries(seen); }
export function _reset() { seen.clear(); }
