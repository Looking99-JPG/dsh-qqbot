export const MERGE_MAX = 40;
export const GROUP_CAP = 300;
export const DEFAULT_WIN_MS = 10 * 60 * 1000;

export const ADAPT_QUIET = (() => {
    const n = Number(process.env.QQBOT_HISTORY_QUIET ?? 8);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 8;
})();

export const ADAPT_ON = String(process.env.QQBOT_HISTORY_ADAPT ?? '1') !== '0';

export const ADAPT_TIERS = [
    { name: 'normal', max: 25, lines: 14, perLine: 220, budget: 2200, own: 8 },
    { name: 'busy', max: 60, lines: 10, perLine: 140, budget: 1400, own: 6 },
    { name: 'flood', max: Number.POSITIVE_INFINITY, lines: 6, perLine: 90, budget: 800, own: 8 },
];

export function adaptTier(volume) {
    if (!ADAPT_ON) return null;
    const n = Number(volume) || 0;
    if (!(n > ADAPT_QUIET)) return null;
    for (const t of ADAPT_TIERS) if (n <= t.max) return t;
    return ADAPT_TIERS[ADAPT_TIERS.length - 1];
}

export function groupHistory(history, perLine) {
    const cap = Number(perLine) > 0 ? Number(perLine) : 220;
    const groups = [];
    for (const h of Array.isArray(history) ? history : []) {
        const text = String(h?.content ?? '').replace(/\s+/g, ' ').trim();
        if (!text) continue;                                   
        const cut = text.length > cap ? text.slice(0, cap) + '…' : text;
        const last = groups[groups.length - 1];
        if (last && last.senderId === h.senderId && last.mergeable
            && cut.length <= MERGE_MAX && last.len + cut.length + 3 <= GROUP_CAP) {
            last.parts.push(cut);
            last.len += cut.length + 3;                        
            continue;
        }
        groups.push({
            senderId: h.senderId,
            senderName: h.senderName,
            parts: [cut],
            len: cut.length,
            mergeable: cut.length <= MERGE_MAX,
        });
    }
    return groups;
}

export function renderGroup(g) {
    const id = String(g?.senderId ?? '');
    const name = g?.senderName || id.slice(0, 8) || '?';
    const parts = Array.isArray(g?.parts) ? g.parts : [];
    return `[${name} (${id})] ${parts.join(' / ')}`;
}

export function adaptiveHistoryLines(history, tier) {
    if (!tier || !Array.isArray(history) || history.length === 0) {
        return { lines: [], chars: 0, groups: 0, merged: 0 };
    }
    const groups = groupHistory(history, tier.perLine);
    const FLOOR = Math.max(1, Math.min(Number(process.env.QQBOT_HISTORY_FLOOR ?? 6) || 6, tier.lines));
    const picked = [];
    let chars = 0;
    for (let i = groups.length - 1; i >= 0; i -= 1) {
        if (picked.length >= tier.lines) break;
        const line = renderGroup(groups[i]);
        const withinFloor = picked.length < FLOOR;                 
        if (!withinFloor && picked.length > 0 && chars + line.length + 1 > tier.budget) break;
        picked.unshift(line);
        chars += line.length + 1;
    }
    const merged = groups.reduce((s, g) => s + (g.parts.length > 1 ? g.parts.length - 1 : 0), 0);
    return { lines: picked, chars, groups: groups.length, merged, floor: FLOOR };
}

const volumes = new Map();

export function bumpVolume(groupKey, now = Date.now(), winMs = DEFAULT_WIN_MS) {
    const key = String(groupKey ?? '');
    if (!key) return;
    let arr = volumes.get(key);
    if (!arr) { arr = []; volumes.set(key, arr); }
    arr.push(Number(now) || Date.now());
    const win = Number(winMs) > 0 ? Number(winMs) : DEFAULT_WIN_MS;
    const cut = (Number(now) || Date.now()) - win;
    let i = 0;
    while (i < arr.length && arr[i] <= cut) i += 1;
    if (i > 0) arr.splice(0, i);
    if (arr.length > 2000) arr.splice(0, arr.length - 2000);
}

export function recentVolume(groupId, now = Date.now(), winMs = DEFAULT_WIN_MS) {
    const gid = String(groupId ?? '');
    if (!gid) return 0;
    const suffix = ':' + gid;
    const t = Number(now) || Date.now();
    const win = Number(winMs) > 0 ? Number(winMs) : DEFAULT_WIN_MS;
    const cut = t - win;
    let best = 0;
    for (const [k, arr] of volumes) {
        if (!k.endsWith(suffix)) continue;
        let n = 0;
        for (let i = arr.length - 1; i >= 0 && arr[i] > cut; i -= 1) n += 1;
        if (n > best) best = n;
    }
    return best;
}

export function clearVolumeOf(groupKey) {
    volumes.delete(String(groupKey ?? ''));
}

export function resetVolume() {
    volumes.clear();
}


export const BUSY_SILENT_ON = String(process.env.QQBOT_BUSY_SILENT ?? '1') !== '0';
export const BUSY_SILENT_AT = (() => {
    const n = Number(process.env.QQBOT_BUSY_SILENT_AT ?? 60);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 60;
})();

const SUSHI_ISH_RE = /^[\/／.。]?(滨寿司|binshousi|sushi|滨了几次|滨了|点菜|再来一盘|再来|继续点)/i;
const GAME_WORD_RE = /^(深渊|修仙|神兽|abyss|xiuxian|shenshou)$/i;

export function shouldSilence(o = {}) {
    const { volume, mentioned, text, on = BUSY_SILENT_ON, at = BUSY_SILENT_AT } = o || {};
    if (!on) return false;
    if (mentioned) return false;                       
    const v = Number(volume) || 0;
    if (!(v > at)) return false;                       
    const t = String(text ?? '').trim();
    if (!t) return false;                              
    if (/^[\/／]/.test(t)) return false;               
    if (SUSHI_ISH_RE.test(t)) return false;            
    if (GAME_WORD_RE.test(t)) return false;            
    return true;
}

export function budgetTail(entries, budget = 2000, overhead = 24) {
    const list = Array.isArray(entries) ? entries : [];
    const b = Number(budget);
    if (!(b > 0) || list.length === 0) return { kept: list.slice(), used: 0, dropped: 0 };
    const kept = [];
    let used = 0;
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const e = list[i];
        const text = String(e?.text ?? e?.content ?? '');
        const cost = [...text].length + Math.max(0, Number(overhead) || 0);
        if (kept.length && used + cost > b) break;
        kept.unshift(e);
        used += cost;
    }
    return { kept, used, dropped: list.length - kept.length };
}
