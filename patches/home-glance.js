import { openSync, readSync, closeSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openState } from './state-store.js';

const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';
const ROSTER = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';

export const TAIL_FILES = Object.freeze([
    { rel: '自述/记事.md', label: '记事', kind: 'md' },
    { rel: '自述/观点.jsonl', label: '观点', kind: 'jsonl' },
    { rel: '自述/交接.md', label: '交接', kind: 'md' },
]);

const TAIL_BYTES = Number(process.env.QQBOT_HOME_GLANCE_BYTES ?? 8192) || 8192;
function coolMs() {
    const raw = process.env.QQBOT_HOME_GLANCE_COOL;
    if (raw === undefined || String(raw).trim() === '') return 300000;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 300000;
}
const MAX_LINE = 200;

const PAST_RE = /(记得|记不记得|上次|上回|之前|以前|当年|第一次|说过|提过|忘了|忘记|日记|本子|记事|你自己写|你写过|好久|隔了多久)/;

const lastAt = openState('glance-at');       
const lastHash = openState('glance-hash');   
const GLOBAL_TTL = 10 * 60 * 1000;
let lastGlobal = { hash: '', at: 0 };

export function homeGlanceEnabled() {
    return String(process.env.QQBOT_HOME_GLANCE ?? '1') !== '0';
}

function readTailBytes(abs, n = TAIL_BYTES) {
    const st = statSync(abs);
    const size = Number(st.size) || 0;
    if (!size) return '';
    const len = Math.min(size, n);
    const buf = Buffer.alloc(len);
    const fd = openSync(abs, 'r');
    try {
        readSync(fd, buf, 0, len, size - len);
    } finally {
        try { closeSync(fd); } catch {  }
    }
    return buf.toString('utf8');
}

let rosterCache = { at: 0, names: [] };
function rosterNames() {
    const now = Date.now();
    if (now - rosterCache.at < 600_000 && rosterCache.names.length) return rosterCache.names;
    const names = [];
    try {
        if (existsSync(ROSTER)) {
            const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
            const walk = (v) => {
                if (v === null || typeof v !== 'object') return;
                if (Array.isArray(v)) { v.forEach(walk); return; }
                for (const [k, val] of Object.entries(v)) {
                    if ((k === 'name' || k === 'nick' || k === '称呼') && typeof val === 'string' && val.trim().length >= 2 && val.trim().length <= 12) {
                        names.push(val.trim());
                    } else walk(val);
                }
            };
            walk(j);
        }
    } catch {  }
    rosterCache = { at: now, names: [...new Set(names)] };
    return rosterCache.names;
}

export function shouldGlance(text) {
    const t = String(text ?? '');
    if (t.trim().length < 4) return false;
    if (PAST_RE.test(t)) return true;
    const names = rosterNames();
    return names.some((n) => t.includes(n));
}

function lineTime(line, kind) {
    if (kind === 'jsonl') {
        try {
            const o = JSON.parse(line);
            const d = String(o?.date ?? o?.t ?? o?.time ?? '');
            const ms = Date.parse(d);
            return Number.isFinite(ms) ? ms : 0;
        } catch { return 0; }
    }
    const m = String(line).match(/^\[(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\]/);
    if (!m) return 0;
    const ms = Date.parse(`${m[1]}T${m[2] ?? '00:00'}:00+08:00`);
    return Number.isFinite(ms) ? ms : 0;
}

function render(line, kind) {
    if (!line) return '';
    if (kind === 'jsonl') {
        try {
            const o = JSON.parse(line);
            const topic = String(o?.topic ?? '').trim();
            const stance = String(o?.stance ?? o?.quote ?? '').trim();
            if (!topic && !stance) return '';
            return `观点·${topic || '?'}：${stance}`.slice(0, MAX_LINE);
        } catch { return ''; }
    }
    const t = String(line)
        .replace(/^\[\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?\]\s*/, '')
        .replace(/〔篇章[^〕]*〕/g, '')
        .replace(/<qqbot-at[^>]*\/?>/g, '')
        .replace(/<@[0-9A-Fa-f]+>/g, '')
        .replace(/openid\s*尾\s*\*{0,2}[0-9A-Fa-f]{6,}\*{0,2}/g, '')
        .replace(/QQ\s*\d{5,}/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const tm = t.match(/^聊到「([^」]*)」/);
    if (tm) {
        const topic = tm[1].trim();
        const bare = topic.replace(/[^\w\u4e00-\u9fff]/g, '');
        if (bare.length < 2) return '';            
        if (/\/\S/.test(topic)) return '';          
    }
    if (t.length < 8) return '';
    return t.slice(0, MAX_LINE);
}

export function tailCandidates() {
    const out = [];
    for (const f of TAIL_FILES) {
        const abs = join(HOME, f.rel);
        try {
            if (!existsSync(abs)) continue;
            const tail = readTailBytes(abs);
            const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean).slice(-8);
            for (const line of lines) {
                const text = render(line, f.kind);
                if (!text) continue;
                out.push({ rel: f.rel, label: f.label, text, at: lineTime(line, f.kind) });
            }
        } catch {  }
    }
    return out;
}

function shortDate(at) {
    if (!at) return '';
    const d = new Date(at + 8 * 3600_000);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function homeGlanceLine({ text, peerId, logger, now = Date.now() } = {}) {
    try {
        if (!homeGlanceEnabled() || !shouldGlance(text)) return '';
        const key = String(peerId ?? '');
        if (now - (lastAt.get(key) ?? 0) < coolMs()) return '';
        const cands = tailCandidates();
        if (!cands.length) return '';
        cands.sort((a, b) => (b.at - a.at) || (TAIL_FILES.findIndex((f) => f.rel === a.rel) - TAIL_FILES.findIndex((f) => f.rel === b.rel)));
        const prev = lastHash.get(key);
        const globalBusy = now - lastGlobal.at < GLOBAL_TTL ? lastGlobal.hash : '';
        const pick = cands.find((c) => hash(c.text) !== prev && hash(c.text) !== globalBusy) ?? cands[0];
        if (!pick) return '';
        lastAt.set(key, now);
        lastHash.set(key, hash(pick.text));
        lastGlobal = { hash: hash(pick.text), at: now };
        const stamp = shortDate(pick.at);
        const line = `〔家·刚写的〕（${pick.label}${stamp ? ' ' + stamp : ''}）${pick.text}`;
        try { logger?.info?.(`[home-glance] 摘 ${pick.rel} ${pick.text.slice(0, 24)}`); } catch {  }
        return line.length > MAX_LINE + 24 ? line.slice(0, MAX_LINE + 24) : line;
    } catch { return ''; }
}

function hash(s) {
    return createHash('sha256').update(String(s)).digest('hex').slice(0, 12);
}

export function _resetGlanceCache() {
    lastAt.clear();
    lastHash.clear();
    rosterCache = { at: 0, names: [] };
    lastGlobal = { hash: '', at: 0 };
}
