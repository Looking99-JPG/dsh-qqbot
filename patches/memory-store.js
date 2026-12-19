import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseQuery } from './query-parse.js';


const W = { overlap: 0.45, who: 0.20, str: 0.15, imp: 0.10, decay: 0.10, repeat: 0.25 };
const THRESHOLD = 0.35;
const HALF_LIFE_DAYS = 30;
const TEXT_MAX = 160;      
const LINE_MAX = 60;       
const PREFIX = '〔记忆〕';
const REPEAT_MS = 3 * 60 * 1000;   
const PER_CALL_MAX = 5;    
const DAY_MS = 86400000;
const FORGET_STR = 0.2;    
const FORGET_DAYS = 90;


function memFile() {
    return process.env.QQBOT_MEMORY_FILE || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'memory.jsonl');
}
export function memoryFile() { return memFile(); }
function promiseFile() {
    return process.env.QQBOT_PROMISE_FILE || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'promise-candidates.jsonl');
}
export function promiseCandidatesFile() { return promiseFile(); }
function enabled() {
    return process.env.QQBOT_MEMORY !== '0';
}

let cache = { key: '', rows: [] };
const injected = new Map();

function resetCache() { cache = { key: '', rows: [] }; }
function resetInjected() { injected.clear(); }
export function _reset() { resetCache(); resetInjected(); }
function pruneInjected(now) {
    for (const [id, ts] of injected) {
        if (!(Number(ts) + REPEAT_MS > now)) injected.delete(id);
    }
}
export function _injectedSize() { return injected.size; }
function writeFileAtomicSync(f, text) {
    mkdirSync(dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
        writeFileSync(tmp, text, 'utf8');
        renameSync(tmp, f);
        return true;
    } catch {
        try { unlinkSync(tmp); } catch {  }
        return false;
    }
}

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

function parseTs(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
    const ms = Date.parse(String(v ?? ''));
    return Number.isFinite(ms) ? ms : 0;
}
function dayKey(ms) {
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
const nowIso = () => new Date().toISOString();

function cut(s, n) {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) : t;
}
const normText = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();


function normalizeRow(r) {
    const scope = r.scope === 'c2c' ? 'c2c' : r.scope === 'group' ? 'group' : '';
    const kind = ['episodic', 'semantic', 'promise', 'self'].includes(r.kind) ? r.kind : 'episodic';
    return {
        id: String(r.id),
        ts: r.ts ?? nowIso(),
        kind,
        who: String(r.who ?? ''),
        peerId: String(r.peerId ?? ''),
        scope,
        text: String(r.text ?? ''),
        ev: Array.isArray(r.ev) ? r.ev : [],
        imp: clamp(Number(r.imp ?? 3), 1, 5),
        str: clamp(Number(r.str ?? 0.5), 0, 1),
        lastHit: r.lastHit ?? null,
        hits: Number.isFinite(Number(r.hits)) ? Number(r.hits) : 0,
        status: String(r.status ?? ''),
        ...(r.supersededBy !== undefined && r.supersededBy !== null ? { supersededBy: String(r.supersededBy) } : {}),
    };
}

function readRows() {
    const f = memFile();
    let st;
    try { st = statSync(f); }
    catch { cache = { key: f + '|missing', rows: [] }; return cache.rows; }
    const key = `${f}|${st.mtimeMs}|${st.size}`;
    if (cache.key === key) return cache.rows;
    const rows = [];
    let buf = '';
    try { buf = readFileSync(f, 'utf8'); } catch { cache = { key, rows: [] }; return rows; }
    for (const line of buf.split('\n')) {
        const t = line.trim();
        if (!t) continue;
        try {
            const r = JSON.parse(t);
            if (!r || typeof r !== 'object' || !r.id || !r.text) continue;
            rows.push(normalizeRow(r));
        } catch {  }
    }
    cache = { key, rows };
    return rows;
}


function appendRow(row) {
    try {
        const f = memFile();
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify(row) + '\n', 'utf8');
        cache.key = '';   
        return true;
    } catch {
        return false;
    }
}

function rewriteLines(fn) {
    const f = memFile();
    let buf = '';
    try { buf = readFileSync(f, 'utf8'); } catch { return false; }
    const out = [];
    for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        let row = null;
        try { row = JSON.parse(line); } catch { out.push(line); continue; }
        const next = fn(row);
        if (next === false) continue;              
        out.push(JSON.stringify(next ?? row));
    }
    if (!writeFileAtomicSync(f, out.length ? out.join('\n') + '\n' : '')) return false;
    cache.key = '';
    return true;
}


export function addMany(rows = []) {
    try {
        if (!Array.isArray(rows) || !rows.length) return { added: 0, skipped: 0, invalid: 0 };
        const seen = new Set(readRows().map((r) => normText(r.text)));
        let added = 0;
        let skipped = 0;
        let invalid = 0;
        let seq = 0;
        for (const r of rows) {
            const text = cut(r?.text, TEXT_MAX);
            const scope = r?.scope === 'c2c' ? 'c2c' : r?.scope === 'group' ? 'group' : '';
            const peerId = String(r?.peerId ?? '');
            if (!text || !scope || (scope === 'c2c' && !peerId)) { invalid += 1; continue; }
            const key = normText(text);
            if (seen.has(key)) { skipped += 1; continue; }
            seen.add(key);
            const row = normalizeRow({
                id: String(r?.id || 's' + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5)),
                ts: r?.ts ?? nowIso(),
                kind: r?.kind,
                who: r?.who,
                peerId,
                scope,
                text,
                ev: r?.ev,
                imp: r?.imp,
                str: r?.str,
                lastHit: null,
                hits: 0,
            });
            if (appendRow(row)) added += 1;
            else invalid += 1;
        }
        return { added, skipped, invalid };
    } catch {
        return { added: 0, skipped: 0, invalid: 0 };
    }
}


const DEFAULT_GROUP_LABELS = { FAKE0000000000000000000000000004: '主群' };
function groupLabel(peerId) {
    const p = String(peerId ?? '');
    try {
        const custom = JSON.parse(process.env.QQBOT_GROUP_LABELS || '{}');
        if (custom && typeof custom === 'object' && custom[p]) return String(custom[p]).slice(0, 8);
    } catch {  }
    return DEFAULT_GROUP_LABELS[p] || '其它';
}

function allowed(row, scope, peerId, crossGroup = false) {
    if (String(row?.status ?? '') === 'superseded') return false;   
    if (scope === 'group') {
        if (row.scope !== 'group') return false;                 
        if (crossGroup) return true;                             
        return String(row.peerId) === String(peerId ?? '');       
    }
    if (scope !== 'c2c') return false;
    if (row.scope === 'group') return true;
    if (row.scope !== 'c2c') return false;
    const p = String(peerId ?? '');
    return p !== '' && String(row.peerId) === p;
}


function overlapOf(text, groups) {
    const t = String(text ?? '').toLowerCase();
    if (!t || !groups?.length) return 0;
    let hit = 0;
    for (const g of groups) {
        let any = false;
        for (const a of g.alts ?? []) {
            const k = String(a ?? '').toLowerCase().trim();
            if (!k) continue;
            if (k.length <= 2 && /^[a-z]+$/.test(k)) continue;
            if (t.includes(k)) { any = true; break; }
        }
        if (any) hit += 1;
    }
    return hit / groups.length;
}

function scoreOf(row, groups, who, now) {
    const overlap = overlapOf(row.text, groups);
    if (!(overlap > 0)) return 0;                     
    const whoHit = who && (String(row.who) === String(who) || String(row.peerId) === String(who)) ? 1 : 0;
    const str = clamp(Number(row.str ?? 0), 0, 1);
    const impNorm = (clamp(Number(row.imp ?? 1), 1, 5) - 1) / 4;
    const ageDays = Math.max(0, (now - parseTs(row.ts)) / DAY_MS);
    const decay = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
    const repeat = (injected.get(row.id) ?? 0) + REPEAT_MS > now ? 1 : 0;
    const isEvent = String(row.src || '') === 'callback-rule';
    const whoBoost = isEvent && whoHit ? W.who : 0;                 
    let ageBase = row.ts;
    if (isEvent && row.validFrom) ageBase = row.validFrom;          
    const ageDaysE = Math.max(0, (now - parseTs(ageBase)) / DAY_MS);
    const decayE = isEvent ? Math.pow(0.5, ageDaysE / HALF_LIFE_DAYS) : 0;
    return W.overlap * overlap + W.who * whoHit + whoBoost + W.str * str + W.imp * impNorm + W.decay * decay + W.decay * decayE - W.repeat * repeat;
}


let _vecIdx = null;
let _vecTried = false;
const VEC_MIN = () => { const n = Number(process.env.QQBOT_MEM_VEC_MIN ?? 0.62); return Number.isFinite(n) ? n : 0.62; };
function loadMemVec() {
    if (_vecTried) return _vecIdx;
    _vecTried = true;
    try {
        const p = process.env.QQBOT_MEM_VEC_INDEX || 'D:/qqbot-data/runtime/embed-index/memory.json';
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (!j || !j.dim || !Array.isArray(j.docs)) return null;
        const m = new Map();
        for (const d of j.docs) {
            if (j.dtype === 'int8') m.set(String(d.id), { scale: Number(d.scale) || 1, b: Buffer.from(String(d.vec || ''), 'base64') });
            else if (Array.isArray(d.vec)) m.set(String(d.id), { v: d.vec });
        }
        _vecIdx = { dim: j.dim, map: m };
        return _vecIdx;
    } catch { return null; }
}
async function embedQuery(text) {
    const host = process.env.EMBED_ENDPOINT || 'http://127.0.0.1:11434/api/embed';
    const model = process.env.EMBED_MODEL || 'bge-m3:latest';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Number(process.env.QQBOT_MEM_VEC_TIMEOUT_MS ?? 1500));
    try {
        const r = await fetch(host, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model, input: [String(text ?? '').slice(0, 400)] }),
            signal: ctl.signal,
        });
        if (!r.ok) return null;
        const j = await r.json();
        const v = (j.embeddings || [])[0];
        return Array.isArray(v) && v.length ? v : null;
    } catch { return null; } finally { clearTimeout(timer); }
}
function normVec(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return v.map((x) => x / s); }

function recallRank({ text = '', who = '', scope = '', peerId = '', k = 2, crossGroup = false } = {}, now = Date.now(), mark = true) {
    if (!enabled()) return [];
    pruneInjected(now);   
    if (scope !== 'group' && scope !== 'c2c') return [];   
    const raw = String(text ?? '').trim();
    if (!raw) return [];
    let groups = [];
    try { groups = parseQuery(raw).terms ?? []; } catch { groups = []; }
    if (!groups.length) return [];                        
    const rows = readRows().filter((r) => allowed(r, scope, peerId, crossGroup === true));
    const top = rows
        .map((r) => ({ r, s: scoreOf(r, groups, who, now) }))
        .filter((x) => x.s >= THRESHOLD)
        .sort((a, b) => b.s - a.s)
        .slice(0, clamp(Number(k) || 2, 1, 5));
    if (mark) for (const { r } of top) injected.set(r.id, now);
    return top;
}
function recallLines(top, { peerId = '', crossGroup = false } = {}) {
    if (!Array.isArray(top) || !top.length) return '';
    const lines = [];
    for (const { r } of top) {
        const cross = crossGroup === true && String(r.peerId) !== String(peerId ?? '');
        const tag = cross ? `${PREFIX.slice(0, -1)}·${groupLabel(r.peerId)}〕` : PREFIX;
        lines.push(tag + cut(r.text, LINE_MAX - tag.length));
    }
    return lines.join('\n') + '\n';
}

export async function recallAsync(p = {}) {
    const now = Date.now();
    let syncTop = [];
    try { syncTop = recallRank(p, now, false); } catch { syncTop = []; }
    const commitSync = () => {
        for (const { r } of syncTop) injected.set(r.id, now);
        return recallLines(syncTop, { peerId: p?.peerId ?? '', crossGroup: p?.crossGroup === true });
    };
    if (!enabled()) return '';
    pruneInjected(now);   
    try {
        if (String(process.env.QQBOT_MEM_VEC ?? '1') === '0') return commitSync();
        const { text = '', who = '', scope = '', peerId = '', k = 2, crossGroup = false } = p || {};
        if (scope !== 'group' && scope !== 'c2c') return commitSync();
        const raw = String(text ?? '').trim();
        if (!raw) return commitSync();
        let groups = [];
        try { groups = parseQuery(raw).terms ?? []; } catch { groups = []; }
        const idx = loadMemVec();
        if (!idx) return commitSync();
        const qv = await embedQuery(raw);
        if (!qv) return commitSync();
        const qn = normVec(qv);
        const VEC_BONUS_MIN = Number(process.env.QQBOT_MEM_VEC_MIN || 0.72);
        const VEC_BONUS_W = Number(process.env.QQBOT_MEM_VEC_W || 0.35);
        const rows = readRows().filter((r) => allowed(r, scope, peerId, crossGroup === true));
        const scored = [];
        for (const r of rows) {
            const s0 = groups.length ? scoreOf(r, groups, who, now) : 0;
            const e = idx.map.get(String(r.id));
            if (!e) {
                if (s0 >= THRESHOLD) scored.push({ r, cos: 0, s: s0 });
                continue;
            }
            let dot = 0;
            let n2 = 0;
            if (e.b) {
                const n = Math.min(e.b.length, idx.dim, qn.length);
                for (let i = 0; i < n; i += 1) { const x = e.b.readInt8(i) * e.scale; dot += qn[i] * x; n2 += x * x; }
            } else {
                const n = Math.min(e.v.length, idx.dim, qn.length);
                for (let i = 0; i < n; i += 1) { dot += qn[i] * e.v[i]; n2 += e.v[i] * e.v[i]; }
            }
            const cos = dot / (Math.sqrt(n2) || 1);
            const strong = cos >= VEC_BONUS_MIN;
            const s = s0 + (strong ? VEC_BONUS_W * cos : 0);
            const recentlyInjected = (injected.get(r.id) ?? 0) + REPEAT_MS > now;
            const semOnly = s0 <= 0 && strong && !recentlyInjected;
            if (s >= THRESHOLD || semOnly) scored.push({ r, cos, s });
        }
        if (!scored.length) return commitSync();
        scored.sort((a, b) => b.s - a.s || b.cos - a.cos);
        const picked = scored.slice(0, clamp(Number(k) || 2, 1, 5));
        for (const { r } of picked) injected.set(r.id, now);
        return recallLines(picked, { peerId, crossGroup });
    } catch {
        return commitSync();
    }
}

export function recall(p = {}) {
    try {
        if (!enabled()) return '';
        const top = recallRank(p, Date.now(), true);
        return recallLines(top, { peerId: p?.peerId ?? '', crossGroup: p?.crossGroup === true });
    } catch {
        return '';   
    }
}

function eventLogFile() {
    return process.env.QQBOT_MEMORY_LOG || join(dirname(memFile()), 'memory-log.jsonl');
}
export function memoryLogFile() { return eventLogFile(); }
export function logMemoryEvent(o = {}) {
    try {
        const f = eventLogFile();
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify({ t: nowIso(), ...o }) + '\n', 'utf8');
        return true;
    } catch { return false; }
}


const RE_PROMISE = /(答应|回头|下次|欠|说好|约好)/;
const RE_SELF_PROMISE = /(我会|我帮|下次我|待会我|回头我|记得提醒|我提醒你|包在我|我保证)/;
const SELF_PROMISE_DAILY_CAP = 10;   

function captureSelfPromise({ text, scope, peerId }) {
    try {
        if (!enabled()) return false;
        const f = promiseFile();
        let rows = [];
        try {
            rows = readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean)
                .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        } catch { rows = []; }                                     
        const today = dayKey(Date.now());
        if (rows.filter((r) => dayKey(parseTs(r.ts)) === today).length >= SELF_PROMISE_DAILY_CAP) return false;
        const norm = normText(text);
        if (rows.some((r) => normText(r.text) === norm)) return false;   
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify({
            ts: nowIso(), scope, peerId: String(peerId ?? ''), src: 'assistant',
            text: cut(text, TEXT_MAX), status: 'proposed',   
        }) + '\n', 'utf8');
        return true;
    } catch {
        return false;   
    }
}
const RE_PROMISE_DONE = /(做完了?|搞定了?|弄好了?|办好了?|已经做了|帮你弄完|弄完了|写好了|跑通了|发你了|给你了|改好了)/;

export function settlePromises({ text = '', now = Date.now() } = {}) {
    const s = String(text ?? '');
    if (!RE_PROMISE_DONE.test(s)) return 0;
    const f = promiseFile();
    let rows;
    try {
        rows = readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return 0; }                    
    let best = -1; let bestSim = 0;
    for (let i = 0; i < rows.length; i += 1) {
        if (String(rows[i]?.status ?? '') === 'done') continue;
        const sim = similarity(rows[i]?.text, s);
        if (sim > bestSim) { bestSim = sim; best = i; }
    }
    if (best < 0 || bestSim < 0.3) return 0;  
    rows[best].status = 'done';
    rows[best].doneAt = new Date(now).toISOString();
    rows[best].doneBy = 'self-report';
    return writeFileAtomicSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n') ? 1 : 0;
}

export function openPromises({ limit = 20 } = {}) {
    const f = promiseFile();
    let rows = [];
    try {
        rows = readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
    return rows.filter((r) => String(r?.status ?? '') !== 'done').slice(-Math.max(1, Number(limit) || 20));
}

const RE_EPISODIC = /(第一次|终于|气死|笑死|记住)/;
const RE_EPISODIC_MAX = /最(开心|烦|气|好|棒|喜欢|讨厌|难受|惨|满意)/;
const RE_JUDGE = /(是|就是|属于|算是|算不上|其实是)/;
const RE_ID = /\d{6,}/;

function stripMentions(s) {
    return String(s ?? '').replace(/<@[^>]{1,64}>/g, ' ').replace(/\s+/g, ' ').trim();
}

function classifySentence(s) {
    const t = stripMentions(s);
    if (RE_PROMISE.test(t)) return { kind: 'promise', imp: 4 };
    if (RE_EPISODIC.test(t) || RE_EPISODIC_MAX.test(t)) return { kind: 'episodic', imp: 4 };
    if (RE_ID.test(t) && RE_JUDGE.test(t)) return { kind: 'semantic', imp: 3 };
    return null;
}

const CUR_MARK = '[Current message]';
function cleanTurn(raw) {
    let t = String(raw ?? '');
    const i = t.lastIndexOf(CUR_MARK);
    if (i >= 0) t = t.slice(i + CUR_MARK.length);
    const keep = [];
    for (const line of t.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        if (/^〔[^〕]{1,8}〕/.test(s)) continue;          
        if (/〔(群档|档案|记忆|交情|群档·内部)[^〕]{0,40}〕/.test(s)) continue;
        if (/^\[(Chat history|Quoted message|Current message)/.test(s)) continue;
        keep.push(s);
    }
    return keep.join('\n').trim();
}

function speakerOf(s) {
    const m = String(s ?? '').match(/\[[^\]]*\(([A-Za-z0-9_-]{6,})\)\]/);
    return m ? m[1] : '';
}

function splitSentences(text) {
    return String(text ?? '')
        .split(/[。！？!?\n]+/)
        .map((x) => x.trim())
        .filter((x) => x.length >= 6);      
}

export function consolidate({ sessionId = '', scope = '', peerId = '', who = '', turns = [] } = {}) {
    try {
        if (!enabled()) { logMemoryEvent({ ev: 'consolidate', reason: 'disabled' }); return { added: 0, kinds: [] }; }
        if (scope !== 'group' && scope !== 'c2c') { logMemoryEvent({ ev: 'consolidate', reason: 'bad-scope', scope: String(scope) }); return { added: 0, kinds: [] }; }
        const list = Array.isArray(turns) ? turns : [];
        if (!list.length) { logMemoryEvent({ ev: 'consolidate', reason: 'no-turns', scope, peerId: String(peerId ?? '') }); return { added: 0, kinds: [] }; }

        const now = Date.now();
        const today = dayKey(now);
        const capRaw = Number(process.env.QQBOT_MEMORY_DAILY_CAP ?? 20);
        const cap = Number.isFinite(capRaw) ? Math.max(0, capRaw) : 20;

        for (const turn of list) {
            const role = typeof turn === 'string' ? 'user' : String(turn?.role ?? 'user');
            if (role !== 'assistant') continue;
            const cleanedA = cleanTurn(typeof turn === 'string' ? turn : turn?.text);
            if (!cleanedA) continue;
            for (const sentence of splitSentences(cleanedA)) {
                try { settlePromises({ text: sentence }); } catch {  }
                if (RE_SELF_PROMISE.test(sentence)) captureSelfPromise({ text: sentence, scope, peerId });
            }
        }

        if (String(process.env.QQBOT_MEMORY_ROWS ?? '0') !== '1') {
            logMemoryEvent({ ev: 'consolidate', reason: 'rows-off', scope, peerId: String(peerId ?? '') });
            return { added: 0, kinds: [], skipped: 'rows-off' };
        }

        const rows = readRows();
        const used = rows.filter((r) => dayKey(parseTs(r.ts)) === today).length;
        let room = Math.min(PER_CALL_MAX, cap - used);
        if (room <= 0) {
            logMemoryEvent({ ev: 'consolidate', reason: 'cap-full', scope, peerId: String(peerId ?? ''), used, cap });
            return { added: 0, kinds: [] };      
        }

        const seen = new Set(rows.map((r) => `${r.kind}|${normText(r.text)}`));
        const picked = [];
        for (const turn of list) {
            if (picked.length >= room) break;
            const role = typeof turn === 'string' ? 'user' : String(turn?.role ?? 'user');
            if (role === 'assistant') continue;             
            if (role !== 'user') continue;                  
            const cleaned = cleanTurn(typeof turn === 'string' ? turn : turn?.text);
            if (!cleaned) continue;
            const speaker = speakerOf(cleaned) || String(who ?? '');
            const body = stripMentions(cleaned.replace(/\[[^\]]*\(([A-Za-z0-9_-]{6,})\)\]\s*/, '').replace(/\s*\(@you\)\s*$/, ''));
            for (const sentence of splitSentences(body)) {
                if (picked.length >= room) break;
                const hit = classifySentence(sentence);
                if (!hit) continue;
                const text = cut(sentence, TEXT_MAX);
                const key = `${hit.kind}|${normText(text)}`;
                if (seen.has(key)) continue;                
                seen.add(key);
                picked.push({
                    id: 'm' + now.toString(36) + Math.random().toString(36).slice(2, 6),
                    ts: nowIso(),
                    kind: hit.kind,
                    who: String(speaker ?? ''),
                    peerId: String(peerId ?? ''),
                    scope,                                      
                    text,
                    ev: [{ date: today, quote: cut(sentence, 80), by: String(speaker ?? '') }],
                    imp: hit.imp,
                    str: 0.5,
                    lastHit: null,
                    hits: 0,
                });
            }
        }
        picked.sort((a, b) => Number(b.imp ?? 0) - Number(a.imp ?? 0));
        const written = [];
        for (const row of picked) if (appendRow(row)) written.push(row);
        const added = written.length;
        const failed = picked.length - added;
        const kinds = [...new Set(written.map((p) => p.kind))];
        let tomb = 0;
        try { tomb = written.length ? _supersedeScan(rows, written, { scope, peerId }) : 0; } catch { tomb = 0; }
        void sessionId;   
        logMemoryEvent({ ev: 'consolidate', reason: added > 0 ? 'ok' : failed > 0 ? 'write-failed' : 'all-filtered', scope, peerId: String(peerId ?? ''), candidates: picked.length, added, failed, tomb, kinds: kinds.join('/') });
        return { added, kinds, tomb, failed };
    } catch (e) {
        logMemoryEvent({ ev: 'consolidate', reason: 'error', err: String(e && e.message ? e.message : e) });
        return { added: 0, kinds: [] };
    }
}


export function reinforce(id) {
    const want = String(id ?? '');
    if (!want) return false;
    return rewriteLines((row) => {
        if (String(row.id) !== want) return row;
        row.str = clamp(Number(row.str ?? 0) + 0.15, 0, 1);
        row.hits = Number(row.hits ?? 0) + 1;
        row.lastHit = nowIso();
        return row;
    });
}

export function weaken(id) {
    const want = String(id ?? '');
    if (!want) return false;
    const now = Date.now();
    return rewriteLines((row) => {
        if (String(row.id) !== want) return row;
        row.str = clamp(Number(row.str ?? 0) - 0.2, 0, 1);
        const lastMs = parseTs(row.lastHit ?? row.ts);
        if (row.str < FORGET_STR && now - lastMs > FORGET_DAYS * DAY_MS) return false;   
        return row;
    });
}

export function forget(id) {
    const want = String(id ?? '');
    if (!want) return false;
    return rewriteLines((row) => (String(row.id) === want ? false : row));
}

const TOMB_FILE_DEFAULT = 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/自述/墓碑.jsonl';
const RE_UPDATE = /(改|换|不再|现在|以后|从今|不是了|已经|取消|更新)/;

function tombFile() { return String(process.env.QQBOT_TOMB_FILE ?? TOMB_FILE_DEFAULT); }

function appendTomb(row) {
    try {
        mkdirSync(dirname(tombFile()), { recursive: true });
        appendFileSync(tombFile(), JSON.stringify(row) + '\n', 'utf8');
        return true;
    } catch { return false; }
}

function bigrams(raw) {
    const s = String(raw ?? '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    const out = new Set();
    if (s.length === 1) out.add(s);
    for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2));
    return out;
}

export function similarity(a, b) {
    const A = bigrams(a); const B = bigrams(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter += 1;
    const bigram = inter / (A.size + B.size - inter);
    const ua = new Set(splitChars(a)); const ub = new Set(splitChars(b));
    let ui = 0; for (const x of ua) if (ub.has(x)) ui += 1;
    const unigram = ua.size && ub.size ? ui / (ua.size + ub.size - ui) : 0;
    return Math.max(bigram, unigram);
}
function splitChars(raw) {
    return String(raw ?? '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').split('');
}

export function supersede(oldId, newId = '', why = 'newer-statement') {
    const want = String(oldId ?? '');
    if (!want) return false;
    let hit = null;
    const done = rewriteLines((row) => {
        if (String(row.id) !== want) return row;
        hit = row;
        row.status = 'superseded';
        row.supersededBy = String(newId ?? '');
        row.str = Math.min(Number(row.str ?? 0.5), 0.25);
        return row;                       
    });
    if (!done || !hit) return false;
    appendTomb({
        t: nowIso(),
        kind: 'tombstone',
        oldId: want,
        newId: String(newId ?? ''),
        why: String(why ?? ''),
        text: cut(String(hit.text ?? ''), 60),
    });
    return true;
}

export function _supersedeScan(prevRows = [], picked = [], { scope = '', peerId = '' } = {}) {
    const freshIds = new Set(picked.map((p) => String(p.id)));
    let n = 0;
    for (const nrow of picked) {
        for (const o of prevRows) {
            if (freshIds.has(String(o.id))) continue;
            if (String(o.status ?? '') === 'superseded') continue;
            if (String(o.peerId) !== String(peerId) || String(o.scope) !== String(scope)) continue;
            if (String(o.who) !== String(nrow.who)) continue;
            const sim = similarity(o.text, nrow.text);
            const updated = RE_UPDATE.test(String(nrow.text));
            if (sim >= 0.75 || (sim >= 0.5 && updated)) {
                if (supersede(o.id, nrow.id, sim >= 0.75 ? 'high-overlap' : 'updated-statement')) n += 1;
            }
        }
    }
    return n;
}


export function _selftest() {
    const results = [];
    const ok = (name, cond) => { results.push({ name, ok: !!cond }); };
    const dir = join(tmpdir(), 'qqbot-mem-store-' + Math.random().toString(36).slice(2, 8));
    const file = join(dir, 'memory.jsonl');
    const savedFile = process.env.QQBOT_MEMORY_FILE;
    const savedOn = process.env.QQBOT_MEMORY;
    try {
        process.env.QQBOT_MEMORY_FILE = file;
        delete process.env.QQBOT_MEMORY;
        _reset();
        mkdirSync(dir, { recursive: true });
        const now = Date.now();
        const iso = new Date(now).toISOString();
        const row = (o) => JSON.stringify(o) + '\n';
        writeFileSync(file, [
            row({ id: 'g1', ts: iso, kind: 'promise', who: 'u1', peerId: 'grp', scope: 'group', text: '答应了给阿明找紫卡价格', ev: [], imp: 4, str: 0.5, lastHit: null, hits: 0 }),
            row({ id: 'g2', ts: iso, kind: 'promise', who: 'u9', peerId: 'other-group', scope: 'group', text: '别的群聊过紫卡深渊爆率', ev: [], imp: 4, str: 0.5, lastHit: null, hits: 0 }),
            row({ id: 'c1', ts: iso, kind: 'promise', who: 'u1', peerId: 'u1', scope: 'c2c', text: '私聊里说要给主人买紫卡', ev: [], imp: 4, str: 0.5, lastHit: null, hits: 0 }),
            row({ id: 'c2', ts: iso, kind: 'episodic', who: 'u2', peerId: 'u2', scope: 'c2c', text: '别人的紫卡私聊不该被看到', ev: [], imp: 4, str: 0.5, lastHit: null, hits: 0 }),
            '{这一行是坏 JSON\n',
            '',
        ].join(''));

        _reset();
        const hit = recall({ text: '紫卡价格怎么样', who: 'u1', scope: 'group', peerId: 'grp' });
        ok('召回命中原句（群）', hit.includes('紫卡') && hit.startsWith(PREFIX));

        _reset();
        ok('负控·掺假词必须 0 条', recall({ text: 'zz捏造词zz', who: 'u1', scope: 'group', peerId: 'grp' }) === '');

        _reset();
        const inGroup = recall({ text: '主人 买 紫卡 私聊', who: 'u1', scope: 'group', peerId: 'grp' });
        ok('负控·c2c 行不进群', inGroup !== '' && !inGroup.includes('私聊'));

        _reset();
        const mine = recall({ text: '紫卡 私聊 主人 买', who: 'u1', scope: 'c2c', peerId: 'u1' });
        ok('私聊召回自己的 c2c 行', mine.includes('私聊里说要给主人买紫卡'));
        ok('负控·别人的 c2c 行不可见', !mine.includes('别人的紫卡私聊'));
        _reset();
        ok('私聊也能看到群聊行', recall({ text: '紫卡价格', who: 'u1', scope: 'c2c', peerId: 'u1' }).includes('给阿明找紫卡'));

        _reset();
        ok('负控·缺 scope 一律不召', recall({ text: '紫卡价格', who: 'u1' }) === '');

        _reset();
        const localOnly = recall({ text: '紫卡深渊爆率', who: 'u1', scope: 'group', peerId: 'grp' });
        ok('默认·不跨群（别的群的爆率行召不回）', !localOnly.includes('爆率'));
        _reset();
        const crossed = recall({ text: '紫卡深渊爆率', who: 'u1', scope: 'group', peerId: 'grp', crossGroup: true });
        ok('跨群·能召回别的群的行', crossed.includes('爆率'));
        ok('跨群·结果带来源群标签', crossed.includes('〔记忆·其它〕'));
        _reset();
        const crossNoC2c = recall({ text: '主人 买 紫卡 私聊', who: 'u1', scope: 'group', peerId: 'grp', crossGroup: true });
        ok('负控·跨群也不让 c2c 进群', !crossNoC2c.includes('私聊'));

        _reset();
        ok('坏行跳过（同一文件里还有好行）', recall({ text: '紫卡价格', who: 'u1', scope: 'group', peerId: 'grp' }) !== '');
    } catch (e) {
        ok('自检主体不抛（' + (e instanceof Error ? e.message : String(e)) + '）', false);
    } finally {
        try { rmSync(dir, { recursive: true, force: true }); } catch {  }
        if (savedFile === undefined) delete process.env.QQBOT_MEMORY_FILE; else process.env.QQBOT_MEMORY_FILE = savedFile;
        if (savedOn === undefined) delete process.env.QQBOT_MEMORY; else process.env.QQBOT_MEMORY = savedOn;
        _reset();
    }
    const pass = results.filter((r) => r.ok).length;
    return { pass, fail: results.length - pass, results };
}
