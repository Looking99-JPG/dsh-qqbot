import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export const IMAGE_MEMORY_TTL_MS = 30 * 60e3;
export function imageMemoryFile() {
    return process.env.QQBOT_IMAGE_MEMORY_FILE || path.join(os.homedir(), '.dsh-qqbot', 'image-memory.json');
}
function enabled() { return String(process.env.QQBOT_IMAGE_MEMORY ?? '1') !== '0'; }
function load() {
    try {
        const j = JSON.parse(fs.readFileSync(imageMemoryFile(), 'utf8'));
        if (j && typeof j === 'object' && j.peers && typeof j.peers === 'object') return j;
    } catch {}
    return { version: 1, peers: {} };
}
function save(j) {
    try {
        const f = imageMemoryFile();
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const tmp = f + '.tmp-' + process.pid + '-' + Date.now();
        fs.writeFileSync(tmp, JSON.stringify(j), 'utf8');
        fs.renameSync(tmp, f);
        return true;
    } catch { return false; }
}
function sourceSig(sources) {
    return (Array.isArray(sources) ? sources : []).map((s) => String(s && s.kind != null ? s.kind : '') + '\u0000' + String(s && s.value != null ? s.value : '')).join('\u0001');
}
const FUTURE_SKEW_MS = 60e3;
function entryAlive(e, now) {
    if (!e || typeof e !== 'object' || !Array.isArray(e.sources) || !e.sources.length) return false;
    const at = Number(e.at);
    if (!Number.isFinite(at)) return false;
    const age = now - at;
    return age >= -FUTURE_SKEW_MS && age <= IMAGE_MEMORY_TTL_MS;
}
export function rememberPersistedImage({ peerId = '', senderId = '', sources = [], at = Date.now(), logger = null } = {}) {
    try {
        if (!enabled() || !peerId || !Array.isArray(sources) || !sources.length) return false;
        const j = load();
        const key = String(peerId);
        const sid = String(senderId || '');
        const sig = sourceSig(sources);
        const now = Number.isFinite(Number(at)) ? Number(at) : Date.now();
        const list = Array.isArray(j.peers[key]) ? j.peers[key] : [];
        let refreshed = false;
        const next = [];
        for (const e of list) {
            if (!entryAlive(e, now)) continue;                       
            if (!refreshed && String(e.senderId || '') === sid && sourceSig(e.sources) === sig) {
                const prevAt = Number(e.at) || 0;
                next.push({ senderId: sid, sources: e.sources, at: Math.max(prevAt, now) });
                refreshed = true;
            } else {
                next.push(e);
            }
        }
        if (!refreshed) next.push({ senderId: sid, sources, at: now });
        j.peers[key] = next.slice(-12);
        for (const k of Object.keys(j.peers)) {
            if (k === key) continue;
            const arr = Array.isArray(j.peers[k]) ? j.peers[k] : [];
            const keep = arr.filter((e) => entryAlive(e, now));
            if (keep.length) j.peers[k] = keep; else delete j.peers[k];
        }
        return save(j);
    } catch (e) { try { logger?.warn?.('[image-memory] save failed: ' + String(e?.message || e)); } catch {} return false; }
}
export function loadPersistedImages({ peerId = '', now = Date.now() } = {}) {
    try {
        if (!enabled() || !peerId) return [];
        const j = load();
        const list = Array.isArray(j.peers[String(peerId)]) ? j.peers[String(peerId)] : [];
        return list.filter((e) => entryAlive(e, now))
            .map((e) => ({ senderId: String(e.senderId || ''), sources: e.sources, at: Number(e.at) }));
    } catch { return []; }
}
export function _resetImageMemory() { try { fs.rmSync(imageMemoryFile(), { force: true }); } catch {} }
