import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, relative } from 'node:path';

export const HOME = process.env.QQBOT_HOME_DIR || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';

const DIRS = ['核心', '自述', join('自述', '日记'), '他述'];
const WRITABLE = ['自述/', '他述/'];
const NOT_FOUND = '（文件不存在）';
const MAX_APPEND = 800;
const MAX_FILE = 256 * 1024;
const MAX_READ = 4000;

const REVIVE_STATE = join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'home-revive.json');
const PROMISE_FILE = process.env.QQBOT_PROMISE_FILE || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'promise-candidates.jsonl');
const AUDIT_FILE = join(HOME, '写入审计.jsonl');
const REVIVE_GAP_MS = 30 * 60 * 1000;   

function nowUtc8() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().replace('T', ' ').slice(0, 16);
}
const stamp = (t = nowUtc8()) => `[${t}]`;

export function todayDiaryPath() {
    return join('自述', '日记', `${nowUtc8().slice(0, 10)}.md`);
}

export function ensureHome() {
    try {
        for (const d of DIRS) mkdirSync(join(HOME, d), { recursive: true });
        return true;
    } catch {
        return false;
    }
}

function abs(rel) {
    const r = String(rel ?? '').replace(/\\/g, '/').trim();
    if (!r) return null;
    if (r.startsWith('/') || /^[a-zA-Z]:/.test(r) || r.split('/').includes('..')) return null;
    return join(HOME, r);
}

export function isWritable(rel) {
    const r = String(rel ?? '').replace(/\\/g, '/');
    return WRITABLE.some((p) => r.startsWith(p)) && !r.includes('..');
}

export function listHome() {
    ensureHome();
    const out = [];
    for (const zone of ['核心', '自述', '他述']) {
        const base = join(HOME, zone);
        if (!existsSync(base)) continue;
        const stack = [base];
        while (stack.length) {
            const dir = stack.pop();
            let entries = [];
            try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
            for (const e of entries) {
                const full = join(dir, e.name);
                if (e.isDirectory()) { stack.push(full); continue; }
                const rel = relative(HOME.replace(/\\/g, '/'), full.replace(/\\/g, '/')).replace(/\\/g, '/');
                let size = 0, lines = 0;
                try {
                    size = statSync(full).size;
                    lines = readFileSync(full, 'utf8').split('\n').length;
                } catch {  }
                out.push(`${zone === '核心' ? '🔒' : '✏️'} ${rel} · ${size}B · ${lines} 行`);
            }
        }
    }
    return out.length ? out.join('\n') : '（家还是空的）';
}

export function readHome(rel, maxChars = MAX_READ) {
    const p = abs(rel);
    if (!p) return { ok: false, text: '路径不合法（只许家目录内的相对路径）' };
    if (!existsSync(p)) return { ok: false, text: `${rel} ${NOT_FOUND}` };
    try {
        const text = readFileSync(p, 'utf8');
        if (text.length <= maxChars) return { ok: true, text };
        return { ok: true, text: `${text.slice(0, maxChars)}\n…（还有 ${text.length - maxChars} 字没读，换 offset 或用 grep 定位）` };
    } catch (e) {
        return { ok: false, text: `读失败：${e?.message || e}` };
    }
}

function rotatedNameFor(p) {
    const tag = nowUtc8().replace(/[-: ]/g, '');   
    const m = /^(.*?)(\.[^./\\]+)?$/.exec(p);
    const base = m ? m[1] : p;
    const ext = m && m[2] ? m[2] : '';
    let n = 1;
    let target = `${base}-${tag}${ext}`;
    while (existsSync(target) && n < 1000) {
        n += 1;
        target = `${base}-${tag}-${n}${ext}`;
    }
    return target;
}

export function appendHome(rel, text) {
    const r = String(rel ?? '').replace(/\\/g, '/').trim();
    if (!isWritable(r)) {
        return { ok: false, text: `⛔ ${r || '(空路径)'} 不可写：核心/ 是只读的（改设定只走主人批），可写区只有 自述/ 和 他述/` };
    }
    const body = String(text ?? '').replace(/\r/g, '').trim();
    if (!body) return { ok: false, text: '内容为空，没写' };
    const clipped = clipTextSafe(body, MAX_APPEND, '…').text;
    const p = abs(r);
    if (!p) return { ok: false, text: '路径不合法' };
    try {
        mkdirSync(dirname(p), { recursive: true });
        let rotatedTo = '';
        if (existsSync(p) && statSync(p).size > MAX_FILE) {
            const target = rotatedNameFor(p);
            try {
                renameSync(p, target);
                rotatedTo = target;
                console.warn(`[home] ${r} 超过 ${Math.round(MAX_FILE / 1024)}KB，旧文件已滚动归档到 ${target}`);
            } catch (rotErr) {
                return { ok: false, text: `写失败：${r} 已超过 ${Math.round(MAX_FILE / 1024)}KB，自动滚动归档失败（${rotErr?.message || rotErr}）；原文件未动，本次没写` };
            }
        }
        const line = `${stamp()} ${clipped.replace(/\n/g, ' ')}\n`;
        appendFileSync(p, line, 'utf8');
        auditWrite(r, body);
        const note = rotatedTo ? `（旧的超限文件已归档为 ${rotatedTo.replace(/\\/g, '/').split('/').pop()}，可随时回退）` : '';
        return rotatedTo
            ? { ok: true, text: `已写入 ${r}：${line.trim()}${note}`, rotated: true, rotatedTo }
            : { ok: true, text: `已写入 ${r}：${line.trim()}` };
    } catch (e) {
        return { ok: false, text: `写失败：${e?.message || e}` };
    }
}

function auditWrite(rel, body) {
    try {
        mkdirSync(HOME, { recursive: true });
        appendFileSync(AUDIT_FILE, JSON.stringify({
            t: nowUtc8(), rel,
            chars: body.length,
            bytes: Buffer.byteLength(body, 'utf8'),
        }) + '\n', 'utf8');
    } catch {  }
}

export function botLine({ peerId, text }) {
    if (process.env.QQBOT_HOME === '0') return;
    const body = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!body) return;
    if (/〔宿主|交接守卫|precheck\.mjs|evo-\d{3,}|\[team: 条目/.test(body)) return;
    if (/^\[\[SKIP\]\]$/.test(body)) return;   
    const p = join(HOME, '自述', '我说过的话.jsonl');
    try {
        mkdirSync(join(HOME, '自述'), { recursive: true });
        if (existsSync(p) && statSync(p).size > MAX_FILE) {
            const tag = nowUtc8().replace(/[-: ]/g, '');
            let n = 1;
            let rotated = join(HOME, '自述', `我说过的话-${tag}.jsonl`);
            while (existsSync(rotated) && n < 100) {
                n += 1;
                rotated = join(HOME, '自述', `我说过的话-${tag}-${n}.jsonl`);
            }
            try {
                renameSync(p, rotated);
                console.warn(`[home] 我说过的话.jsonl 超过 ${Math.round(MAX_FILE / 1024)}KB，已轮转到 ${rotated}`);
            } catch {
                return; 
            }
        }
        appendFileSync(p, JSON.stringify({ t: new Date().toISOString(), peerId: String(peerId ?? ''), len: body.length, text: body }) + '\n', 'utf8');
        if (String(peerId ?? '').startsWith('group:')) {
            try {
                import('../transport/local-pace.js').then((m) => m.noteReplySent?.()).catch(() => {  });
            } catch {  }
        }
    } catch {  }
}

function tailLines(rel, n, cap = 100) {
    const p = abs(rel);
    if (!p || !existsSync(p)) return [];
    const linesOf = (s) => s
        .split('\n')
        .map((x) => x.trim().replace(/^[-*]\s+/, ''))
        .filter((x) => x && !x.startsWith('#') && !x.startsWith('>'))
        .map((x) => clipTextSafe(x, cap, '…').text);   
    try {
        const all = linesOf(readFileSync(p, 'utf8'));
        const stamped = all.filter((x) => x.startsWith('['));
        return (stamped.length ? stamped : all).slice(-n);
    } catch { return []; }
}

export const OWNER_REL = join('核心', '主人.md');

export function ownerDigest(cap = 600) {
    try {
        const text = readFileSync(join(HOME, OWNER_REL), 'utf8');
        const m = /<!--\s*brief:start\s*-->([\s\S]*?)<!--\s*brief:end\s*-->/.exec(text);
        let lines;
        if (m) {
            lines = m[1].split('\n').map((x) => x.trim()).filter(Boolean);
        } else {
            lines = text.split('\n')
                .map((x) => x.trim().replace(/^[-*]\s+/, ''))
                .filter((x) => x && !x.startsWith('#') && !x.startsWith('>') && !x.startsWith('|'))
                .slice(0, 6);
        }
        let out = lines.join('\n');
        if (out.length > cap) out = clipTextSafe(out, cap, '…').text;
        return out;
    } catch {
        return '';
    }
}

const BRIEFED_FILE = () => join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'briefed.json');
const BRIEFED_TTL_MS = 7 * 86400000;
const briefed = new Set();
let briefedState = { loaded: false, map: {} };
function loadBriefedFile() {
    if (briefedState.loaded) return briefedState.map;
    briefedState = { loaded: true, map: {} };
    try {
        const j = JSON.parse(readFileSync(BRIEFED_FILE(), 'utf8')) || {};
        const now = Date.now();
        for (const [k, v] of Object.entries(j)) {
            const at = Date.parse(String(v));
            if (Number.isFinite(at) && now - at <= BRIEFED_TTL_MS) briefedState.map[k] = String(v);
        }
    } catch {  }
    return briefedState.map;
}
function markBriefed(key) {
    briefed.add(key);
    try {
        const map = loadBriefedFile();
        map[key] = new Date().toISOString();
        const keys = Object.keys(map);
        if (keys.length > 500) {
            keys.sort((a, b) => Date.parse(map[a]) - Date.parse(map[b]));
            for (const k of keys.slice(0, keys.length - 500)) delete map[k];
        }
        mkdirSync(dirname(BRIEFED_FILE()), { recursive: true });
        writeFileSync(BRIEFED_FILE(), JSON.stringify(map), 'utf8');
    } catch {  }
}

export const PEER_REL = join('他述', '对谁.md');
const MAX_BRIEF = 2000;   
const PEER_CAP = 120;
const PEER_N = 2;

export function peerDigest(n = PEER_N, cap = PEER_CAP) {
    const p = abs(PEER_REL);
    if (!p || !existsSync(p)) return [];
    try {
        const all = readFileSync(p, 'utf8').split('\n')
            .map((x) => x.trim())
            .filter((x) => /^\[\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}\]/.test(x));
        return all.slice(-Math.max(1, n)).map((x) => clipTextSafe(x, cap, '…').text);
    } catch {
        return [];
    }
}

function clampBytes(s, max) {
    if (Buffer.byteLength(s, 'utf8') <= max) return s;
    let n = s.length;
    while (n > 0 && Buffer.byteLength(s.slice(0, n), 'utf8') > max) n -= 1;
    if (n > 0 && isHighSurrogate(s.charCodeAt(n - 1))) n -= 1;   
    return s.slice(0, n);
}

function isHighSurrogate(c) { return c >= 0xd800 && c <= 0xdbff; }
function isLowSurrogate(c) { return c >= 0xdc00 && c <= 0xdfff; }

export function scrubLoneSurrogates(s) {
    const str = String(s ?? '');
    let out = '';
    let dirty = false;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        if (isHighSurrogate(c)) {
            const d = str.charCodeAt(i + 1);
            if (isLowSurrogate(d)) { out += str[i] + str[i + 1]; i++; continue; }
            dirty = true;
            continue;
        }
        if (isLowSurrogate(c)) { dirty = true; continue; }
        out += str[i];
    }
    return dirty ? out : str;
}

export function clipTextSafe(s, n, tail = '') {
    const str = String(s ?? '');
    const limit = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    if (str.length <= limit) return { text: scrubLoneSurrogates(str), truncated: false };
    let end = limit;
    if (end > 0 && isHighSurrogate(str.charCodeAt(end - 1))) end -= 1;
    return { text: scrubLoneSurrogates(str.slice(0, end)) + tail, truncated: true };
}

const DIGEST_FILE = join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'session-digest.json');
export const DIGEST_MAX_CHARS = 400;
export const DIGEST_MAX_AGE_MS = 6 * 3600 * 1000;

const DIGEST_LOCK_WAIT_MS = () => {
    const n = Number(process.env.QQBOT_DIGEST_LOCK_MS ?? 3000);
    return Number.isFinite(n) && n >= 0 ? n : 3000;
};
const DIGEST_LOCK_STALE_MS = () => {
    const n = Number(process.env.QQBOT_DIGEST_LOCK_STALE_MS ?? 30000);
    return Number.isFinite(n) && n > 0 ? n : 30000;
};
function digestSleepSync(ms) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {  }
}
function digestPidAlive(pid) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) return false;
    try { process.kill(n, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}
function acquireDigestLock() {
    const lockPath = DIGEST_FILE + '.lock';
    const deadline = Date.now() + DIGEST_LOCK_WAIT_MS();
    let attempt = 0;
    for (;;) {
        attempt += 1;
        try {
            const fd = openSync(lockPath, 'wx');
            try { writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token: randomBytes(6).toString('hex') })); } catch {  }
            return { fd, path: lockPath };
        } catch (e) {
            if (e?.code !== 'EEXIST') throw e;
            let stale = false;
            try {
                const st = statSync(lockPath);
                if (Date.now() - st.mtimeMs > DIGEST_LOCK_STALE_MS()) stale = true;
                const c = JSON.parse(readFileSync(lockPath, 'utf8'));
                if (c && Number.isInteger(Number(c.pid)) && !digestPidAlive(Number(c.pid))) stale = true;
            } catch {  }
            if (stale) {
                try { unlinkSync(lockPath); } catch {  }
                continue;
            }
            if (Date.now() >= deadline) return null;
            digestSleepSync(Math.min(25, 5 + attempt * 2));
        }
    }
}
function releaseDigestLock(lock) {
    if (!lock) return;
    try { closeSync(lock.fd); } catch {  }
    try { unlinkSync(lock.path); } catch {  }
}
function parseDigestState(raw) {
    let j;
    try { j = JSON.parse(raw); } catch { return { items: {}, corrupt: true }; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { items: {}, corrupt: true };
    if (j.version === 2 && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) {
        const items = {};
        for (const [k, v] of Object.entries(j.items)) {
            if (!k || !v || typeof v !== 'object' || typeof v.text !== 'string' || typeof v.at !== 'string') continue;
            items[k] = { at: v.at, text: v.text };
        }
        return { items };
    }
    if (typeof j.key === 'string' && j.key.trim() && typeof j.at === 'string' && typeof j.text === 'string') {
        return { items: { [j.key.trim()]: { at: j.at, text: j.text } } };
    }
    return { items: {}, corrupt: true };
}
function digestEntryAlive(atRaw, text, now, maxAgeMs) {
    if (typeof text !== 'string' || !text) return false;
    const at = Date.parse(String(atRaw ?? ''));
    return Number.isFinite(at) && now - at <= maxAgeMs;
}
export function writeSessionDigest(key, text) {
    const k = String(key ?? '').trim();
    const body = clipTextSafe(String(text ?? '').replace(/\s+/g, ' ').trim(), DIGEST_MAX_CHARS).text;
    if (!k || !body) return false;
    let lock = null;
    let tmp = '';
    try {
        mkdirSync(dirname(DIGEST_FILE), { recursive: true });
        lock = acquireDigestLock();
        if (!lock) return false;
        let raw = '';
        let state = { items: {} };
        try {
            raw = readFileSync(DIGEST_FILE, 'utf8');
            state = parseDigestState(raw);
        } catch {  }
        if (state.corrupt && raw) {
            try { writeFileSync(DIGEST_FILE + '.corrupt.' + Date.now(), raw, 'utf8'); } catch {  }
        }
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const items = {};
        for (const [ik, iv] of Object.entries(state.items || {})) {
            if (!ik || !iv || typeof iv !== 'object') continue;
            if (!digestEntryAlive(iv.at, iv.text, now, DIGEST_MAX_AGE_MS)) continue;
            items[ik] = { at: iv.at, text: iv.text };
        }
        items[k] = { at: nowIso, text: body };
        const doc = { version: 2, items, key: k, at: nowIso, text: body };
        tmp = DIGEST_FILE + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp';
        writeFileSync(tmp, JSON.stringify(doc), 'utf8');
        renameSync(tmp, DIGEST_FILE);
        tmp = '';
        return true;
    } catch {
        return false;
    } finally {
        if (tmp) { try { unlinkSync(tmp); } catch {  } }
        releaseDigestLock(lock);
    }
}

export function readSessionDigest(key, maxAgeMs = DIGEST_MAX_AGE_MS) {
    const k = String(key ?? '').trim();
    if (!k) return '';
    try {
        const j = JSON.parse(readFileSync(DIGEST_FILE, 'utf8'));
        let entry = null;
        if (j && typeof j === 'object' && j.version === 2 && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) {
            entry = Object.prototype.hasOwnProperty.call(j.items, k) ? j.items[k] : null;
        } else if (j && typeof j === 'object' && String(j.key ?? '') === k) {
            entry = { at: j.at, text: j.text };   
        }
        if (!entry || typeof entry !== 'object') return '';
        const at = Date.parse(String(entry.at ?? ''));
        if (!Number.isFinite(at) || Date.now() - at > maxAgeMs) return '';
        return clipTextSafe(String(entry.text ?? ''), DIGEST_MAX_CHARS).text;
    } catch {
        return '';
    }
}

const INJECTED_LINE = /^\s*(?:〔[^〕]{0,40}〕|【[^】]{0,24}】|\[\[SKIP\]\]|\[(?:Chat history|Reference attachments|Recent|系统|未答|本鲸|群档)|-\s*(?:Image|Voice|ASR)\s*:|（没点你|（这是)/i;
const LABEL_PREFIX = /^\s*(?:〔系统[^〕]{0,12}〕|【(?:主人本人|不是主人)】)\s*/;
export function scrubTurnText(raw, cap = 120) {
    const lines = String(raw ?? '').split(/\r?\n/);
    const kept = [];
    for (const rawLine of lines) {
        let s = rawLine.trim();
        if (!s) continue;
        const lab = s.match(LABEL_PREFIX);
        if (lab) s = s.slice(lab[0].length).trim();   
        if (!s) continue;
        if (INJECTED_LINE.test(s)) continue;          
        kept.push(s);
    }
    const joined = kept.join(' ').replace(/\s+/g, ' ').trim();
    if (!joined) return '';
    return clipTextSafe(joined, cap, '…').text;
}

export const HANDOFF_REL = join('自述', '交接.md');

export function handleEvicted({ key, sessionId, last, recent }) {
    if (process.env.QQBOT_HOME === '0') return;
    const tailOf = (v) => String(v ?? '').replace(/[^0-9A-Za-z]/g, '').slice(-8);
    const tag = tailOf(sessionId) || tailOf(key);
    const body = scrubTurnText(last, 60);
    if (!body) return;
    const quotes = (Array.isArray(recent) ? recent : [])
        .map((t) => scrubTurnText(t?.text, 40))
        .filter((x) => x && x !== body)
        .slice(-2);
    const line = `〔篇章 ${tag || '—'}〕聊到「${body}」${quotes.length ? ` · 原话：「${quotes.join('」「')}」` : ''}`;
    const wr = appendHome(HANDOFF_REL, clipTextSafe(line, 200).text);
    if (!wr || wr.ok !== true) {
        try { console.warn('[home] 交接写入失败（本篇未落盘）：' + String(wr?.text ?? 'unknown')); } catch {  }
    }
}

function reviveDigest(nowMs = Date.now()) {
    try {
        let prev = null;
        try { prev = JSON.parse(readFileSync(REVIVE_STATE, 'utf8')); } catch { prev = null; }
        const lastAt = prev?.lastAt ? Date.parse(prev.lastAt) : 0;
        try {
            mkdirSync(dirname(REVIVE_STATE), { recursive: true });
            writeFileSync(REVIVE_STATE, JSON.stringify({ lastAt: new Date(nowMs).toISOString() }), 'utf8');
        } catch {  }
        if (!Number.isFinite(lastAt) || !lastAt || nowMs - lastAt < REVIVE_GAP_MS) return [];
        const gap = nowMs - lastAt;
        const h = Math.floor(gap / 3600000);
        const m = Math.floor((gap % 3600000) / 60000);
        const span = h ? `${h} 小时${m ? ` ${m} 分` : ''}` : `${m} 分`;
        const from = new Date(lastAt + 8 * 3600 * 1000).toISOString().slice(5, 16).replace('T', ' ');
        const rows = [`〔复活〕距上次在场 ${span}（上次 ${from}）。中间你不在场，没有你的经验；下面是别人留下的记录——用来接话，别主动报「我走了多久」。`];
        const open = openPromises();
        if (open.length) rows.push('离开前你应下、还没见兑现：', ...open.map((x) => `· ${x}`));
        return rows;
    } catch {
        return [];
    }
}

function openPromises(n = 2) {
    try {
        const rows = readFileSync(PROMISE_FILE, 'utf8').split(/\r?\n/).filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .filter((x) => x && x.status !== 'done' && x.status !== 'rejected');
        return rows.slice(-n).map((r) => {
            const d = String(r.ts || '').slice(5, 10);
            const t = String(r.text || '').replace(/\s+/g, ' ').slice(0, 40);
            return `${d} 应下「${t}」`;
        });
    } catch {
        return [];
    }
}

const HANDOFF_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
function handoffTail(n = 2, cap = 160, nowMs = Date.now()) {
    const p = abs(HANDOFF_REL);
    if (!p || !existsSync(p)) return [];
    try {
        if (statSync(p).size > MAX_FILE) return [];   
        const fresh = [];
        for (const raw of readFileSync(p, 'utf8').split('\n')) {
            const line = raw.trim();
            if (!line) continue;
            const m = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\]/.exec(line);
            if (!m) continue;                          
            const ts = Date.parse(`${m[1]}T${m[2]}:00+08:00`);
            if (!Number.isFinite(ts) || nowMs - ts > HANDOFF_MAX_AGE_MS) continue;
            fresh.push(clipTextSafe(line, cap, '…').text);
        }
        return fresh.slice(-Math.max(1, n));
    } catch { return []; }
}

export function homeBrief(sessionId, opts = {}) {
    if (process.env.QQBOT_HOME === '0') return '';
    const key = String(sessionId ?? '');
    if (!key) return '';
    if (opts.scope === 'c2c' && opts.isOwner === false) return '';   
    if (briefed.has(key) || Object.prototype.hasOwnProperty.call(loadBriefedFile(), key)) return '';
    markBriefed(key);
    ensureHome();
    const owner = ownerDigest();
    const mem = tailLines(join('自述', '记事.md'), 3);
    const day = tailLines(todayDiaryPath(), 2);
    const hand = handoffTail(2, 160);   
    const peers = peerDigest();
    const parts = [];
    if (owner) parts.push(`〔主人·背景〕${owner}\n（以上是「主人是谁」的背景；当前这一轮说话的是不是主人，看消息标签。）`);
    const revive = reviveDigest();
    if (revive.length) parts.push(...revive);
    if (!mem.length && !day.length && !hand.length && !peers.length) {
        parts.push(`〔家〕${HOME}（核心=只读；自述/他述 只能追加）。家里还空着——想起什么就记一笔，用 \`qqbot_home\` 的 remember。`);
        return parts.join('\n') + '\n';
    }
    parts.push(`〔家〕${HOME}（核心=只读；自述/他述 只能追加，别删）`);
    const digest = readSessionDigest(opts.key ?? '');
    if (digest) parts.push(`〔上一段〕${digest}`);
    if (hand.length) parts.push('上次留下的交接：', ...hand.map((l) => `· ${l}`));
    if (mem.length) parts.push('记事最后几条：', ...mem.map((l) => `· ${l}`));
    if (day.length) parts.push('今天：', ...day.map((l) => `· ${l}`));
    const peerBlock = peers.length ? ['他对谁：', ...peers.map((l) => `· ${l}`)] : [];
    if (peerBlock.length) parts.push(...peerBlock);
    let text = parts.join('\n') + '\n';
    if (Buffer.byteLength(text, 'utf8') > MAX_BRIEF && peerBlock.length) {
        text = parts.filter((x) => !peerBlock.includes(x)).join('\n') + '\n';
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_BRIEF) {
        const rows = text.split('\n').filter((x) => x !== '');
        while (rows.length > 2 && Buffer.byteLength(rows.join('\n') + '\n', 'utf8') > MAX_BRIEF) rows.pop();
        text = rows.join('\n') + '\n';
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_BRIEF) {
        const tail = '…\n';
        text = clampBytes(text, MAX_BRIEF - Buffer.byteLength(tail, 'utf8')) + tail;
    }
    return text;
}

export function _resetBriefed() {
    briefed.clear();
    briefedState = { loaded: true, map: {} };   
}
