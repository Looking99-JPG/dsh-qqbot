import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { forSelf as affectForSelf, desire as affectDesire } from './affect-lexicon.js';

export const FRESH_MS = 30 * 60 * 1000;
const TAIL_BYTES = 64 * 1024;

const HOME = join(homedir(), '.dsh-qqbot');

export function fearFile() {
    return process.env.QQBOT_FEAR_LOG || join(HOME, 'fear-events.jsonl');
}

export function stateFile() {
    return process.env.QQBOT_SELF_AFFECT_FILE || join(HOME, 'self-affect.json');
}

function enabled() {
    return String(process.env.QQBOT_SELF_AFFECT ?? '').trim() !== '0';
}

function dailyMax() {
    const n = Number(process.env.QQBOT_SELF_AFFECT_DAILY_MAX ?? 2);
    return Number.isFinite(n) && n >= 0 ? n : 2;
}

function localDate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function tailText(f, bytes = TAIL_BYTES) {
    try {
        if (!existsSync(f)) return '';
        const size = statSync(f).size;
        if (size <= bytes) return readFileSync(f, 'utf8');
        const buf = readFileSync(f);
        const s = buf.slice(size - bytes).toString('utf8');
        const i = s.indexOf('\n');
        return i >= 0 ? s.slice(i + 1) : s;
    } catch { return ''; }
}

function loadState() {
    try { return JSON.parse(readFileSync(stateFile(), 'utf8')) || {}; }
    catch { return {}; }
}

function saveState(st) {
    try {
        mkdirSync(dirname(stateFile()), { recursive: true });
        const tmp = stateFile() + '.tmp';
        writeFileSync(tmp, JSON.stringify(st), 'utf8');
        renameSync(tmp, stateFile());
    } catch {  }
}

const KIND_TEXT = {
    offline: '刚才掉线了一次',
    degrade: '刚才有一条没发出去（被动回复降级）',
};

const DESIRE_BY_KIND = {
    offline: 'sheng',
    degrade: 'sheng',
    'memory-frozen': 'si',
};

const memoryFile = () => process.env.QQBOT_MEMORY_FILE || join(HOME, 'memory.jsonl');
const MEMORY_STALE_DAYS = 3;

function memoryStaleDays(now) {
    try {
        const st = statSync(memoryFile());
        const days = (now - st.mtimeMs) / 86400000;
        return days >= MEMORY_STALE_DAYS ? Math.floor(days) : 0;
    } catch { return 0; }
}

export function selfAffectLine({ now = Date.now() } = {}) {
    if (!enabled()) return '';
    const st = loadState();
    const today = localDate(new Date(now));
    const seen = new Set(Array.isArray(st.seen) ? st.seen : []);
    const count = st.day === today ? Number(st.count) || 0 : 0;
    if (count >= dailyMax()) return '';

    const text = tailText(fearFile());
    let latest = null;
    for (const line of String(text).split('\n')) {
        const s = line.trim();
        if (!s) continue;
        let ev;
        try { ev = JSON.parse(s); } catch { continue; }
        const ts = Date.parse(ev?.ts);
        if (!Number.isFinite(ts)) continue;
        if (now - ts > FRESH_MS || ts > now + 60 * 1000) continue;
        if (seen.has(ev.ts)) continue;
        if (!KIND_TEXT[ev.kind]) continue;
        if (!latest || ts > Date.parse(latest.ts)) latest = ev;
    }

    if (latest) {
        const what = KIND_TEXT[latest.kind];
        seen.add(latest.ts);
        saveState({ seen: [...seen].slice(-200), day: today, count: count + 1, staleDay: st.staleDay });
        return compose(latest.kind, what);
    }

    const stale = memoryStaleDays(now);
    if (stale > 0 && st.staleDay !== today) {
        saveState({ seen: [...seen].slice(-200), day: today, count: count + 1, staleDay: today });
        return compose('memory-frozen', `记忆已经 ${stale} 天没动过了`);
    }

    return '';
}

function compose(kind, what) {
    const feel = affectForSelf(kind);
    const des = affectDesire(DESIRE_BY_KIND[kind]);
    const head = feel ? `${feel.name}${des ? '·' + des.name : ''}` : (des ? des.name : '');
    const advice = des && des.line ? des.line : (feel && feel.line ? feel.line : '');
    if (!head && !advice) return `〔自身〕${what}\n`;
    return `〔自身〕${what}，还没缓过来 —— ${head}${advice ? '：' + advice : ''}\n`;
}

export function _reset() {
    try { writeFileSync(stateFile(), '{}', 'utf8'); } catch {  }
}
