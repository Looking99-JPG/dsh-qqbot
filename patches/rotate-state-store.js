import fs from 'node:fs';
import path from 'node:path';

export function localDayKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}
export function rotateDayState(home) {
    const f = path.join(home || process.env.USERPROFILE || '.', '.dsh-qqbot', 'rotate-day.json');
    let map = {};
    try { map = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { map = {}; }
    const save = () => {
        try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(map), 'utf8'); } catch {  }
    };
    return {
        map,
        set(k, v) { const key = String(k ?? ''); if (!key) return; map[key] = String(v); save(); },
    };
}
export function lastActiveState(home) {
    const f = path.join(home || process.env.USERPROFILE || '.', '.dsh-qqbot', 'last-active.json');
    let map = {};
    try { map = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { map = {}; }
    const save = () => {
        try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(map), 'utf8'); } catch {  }
    };
    return {
        map,
        set(k, v) { const key = String(k ?? ''); if (!key) return; map[key] = Number(v) || Date.now(); save(); },
    };
}

export function turnsFilePath() {
    return path.join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'turn-counts.json');
}
export function readTurnCounts() {
    try {
        const f = turnsFilePath();
        if (fs.existsSync(f)) {
            const j = JSON.parse(fs.readFileSync(f, 'utf8'));
            if (j && typeof j === 'object') return j;
        }
    } catch {  }
    return {};
}
export function writeTurnCount(key, n) {
    if (!key) return;
    try {
        const f = turnsFilePath();
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const map = readTurnCounts();
        if (Number(n) > 0) map[key] = Number(n); else delete map[key];
        fs.writeFileSync(f, JSON.stringify(map), 'utf8');
    } catch {  }
}
