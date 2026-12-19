import { applyToolPolicy } from './knowledge-gate.mjs';
import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseQuery, matchScore } from './query-parse.js';
const { currentGroupScope } = await (async () => {
    try { return await import('../transport/inbound-runtime-state.mjs'); } catch { const flat = './inbound-' + 'runtime-state.mjs'; return await import(flat); }
})();

const DATA_ROOT = process.env.QQBOT_MEMORY_DATA_DIR || 'D:/qqbot-data/QQ群数据';
const MEMBERS_FILE = process.env.QQBOT_MEMORY_MEMBERS_FILE || join(DATA_ROOT, '成员.json');
const ATTEND_FILE = process.env.QQBOT_MEMORY_ATTEND_FILE || join(DATA_ROOT, '出勤.jsonl');
const DISTILL_FILE = process.env.QQBOT_MEMORY_DISTILL_FILE || join(DATA_ROOT, '侧写-按QQ-20261019.json');
const DISTILL_LEGACY = process.env.QQBOT_MEMORY_DISTILL_LEGACY || join(DATA_ROOT, '全量蒸馏.json');
const ARCHIVE_DIR = process.env.QQBOT_MEMORY_ARCHIVE_DIR || join(dirname(ATTEND_FILE), '归档', '出勤');
const CACHE_TTL_MS = 60_000;
const PRESENCE_SLOT_MAX = 64;   

export const MEMORY_TOOL_NAME = 'qqbot_memory_search';

const cache = new Map(); 

function loadJson(path, fallback) {
    try {
        const st = statSync(path);
        const hit = cache.get(path);
        if (hit && hit.mtime === st.mtimeMs && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
        const text = readFileSync(path, 'utf8');
        let data;
        if (path.endsWith('.jsonl') || path.endsWith('全量蒸馏.json')) {
            data = text.trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        } else {
            data = JSON.parse(text);
        }
        cache.set(path, { mtime: st.mtimeMs, at: Date.now(), data });
        return data;
    } catch {
        return fallback;
    }
}

function members() {
    const raw = loadJson(MEMBERS_FILE, {});
    return raw.members ?? raw ?? {};
}

function attendance() {
    return loadJson(ATTEND_FILE, []);
}

function distill() {
    const fresh = loadJson(DISTILL_FILE, null);
    const legacy = loadJson(DISTILL_LEGACY, []);
    const legacyByNick = new Map(legacy.map((d) => [String(d.nick ?? ''), d]));
    const rows = [];
    const seen = new Set();
    if (fresh && fresh.members) {
        for (const [qq, m] of Object.entries(fresh.members)) {
            const old = legacyByNick.get(String(m.nick ?? ''));
            rows.push({
                qq, nick: m.nick, call: m.call, tone: m.tone, toneSource: m.toneSource,
                who: m.who, likes: m.likes, attitude: m.attitude, style: m.style,
                confidence: m.confidence, chatCount: m.chatCount, chatRange: m.chatRange,
                shape: m.shape, topics: m.topics, evidence: m.evidence || [], blind: m.blind,
                phrases: (old?.phrases || []).map((p) => (Array.isArray(p) ? p[0] : p)),
                bench: '两群蒸馏',
            });
            seen.add(String(m.nick ?? ''));
        }
    }
    for (const d of legacy) {
        if (seen.has(String(d.nick ?? ''))) continue;
        rows.push({
            nick: d.nick, chatCount: d.total, chatRange: d.range,
            shape: d.shape ? `均长${d.shape.avg}字/连发${d.shape.burstPct}%` : '',
            topics: (d.topics || []).map((t) => (Array.isArray(t) ? t[0] : t)),
            phrases: (d.phrases || []).map((p) => (Array.isArray(p) ? p[0] : p)),
            bench: '旧蒸馏',
        });
    }
    return rows;
}

const fmtTime = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '??';
    const z = new Date(d.getTime() + 8 * 3600_000);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(z.getUTCMonth() + 1)}-${p(z.getUTCDate())} ${p(z.getUTCHours())}:${p(z.getUTCMinutes())}`;
};

const nameOf = (m, id) => m.call || m.nick || String(id).slice(-8);

const presenceGidCache = new Map();   
const currentPresence = { sig: '', map: new Map() };
const archivePresence = { sig: '', map: new Map(), files: 0 };
const memToolStats = {
    archiveBuilds: 0, archiveFilesRead: 0, archiveBytesRead: 0,
    currentBuilds: 0, currentBytesRead: 0, unionBuilds: 0, archiveSigChecks: 0,
};
function fileSig(p) {
    try { const st = statSync(p); return st.size + ':' + st.mtimeMs; } catch { return 'missing'; }
}
function addPresence(map, gid, sender) {
    if (!gid || !sender) return;
    let set = map.get(gid);
    if (!set) { set = new Set(); map.set(gid, set); }
    set.add(sender);
}
function buildCurrentPresence() {
    const sig = fileSig(ATTEND_FILE);
    if (currentPresence.sig === sig) return currentPresence;
    const map = new Map();
    let bytes = 0;
    if (sig !== 'missing') {
        try {
            const text = readFileSync(ATTEND_FILE, 'utf8');
            bytes = Buffer.byteLength(text, 'utf8');
            for (const line of text.split('\n')) {
                if (!line || line.indexOf('"senderId"') < 0 || line.indexOf('"peerId"') < 0) continue;
                let r; try { r = JSON.parse(line); } catch { continue; }
                addPresence(map, String(r.peerId ?? ''), String(r.senderId ?? ''));
            }
        } catch {  }
    }
    currentPresence.sig = sig; currentPresence.map = map;
    memToolStats.currentBuilds += 1; memToolStats.currentBytesRead += bytes;
    return currentPresence;
}
const RE_PEER = /"peerId"\s*:\s*"([^"]*)"/;
const RE_SENDER = /"senderId"\s*:\s*"([^"]*)"/;
function archiveFiles() {
    const out = [];
    try {
        if (existsSync(ARCHIVE_DIR)) {
            for (const f of readdirSync(ARCHIVE_DIR).sort()) if (f.endsWith('.jsonl')) out.push(join(ARCHIVE_DIR, f));
        }
    } catch {  }
    return out;
}
function buildArchivePresence() {
    const files = archiveFiles();
    const sig = files.map((f) => f + '|' + fileSig(f)).join('\n');
    memToolStats.archiveSigChecks += 1;
    if (archivePresence.sig === sig) return archivePresence;
    const map = new Map();
    let bytes = 0;
    for (const f of files) {
        let text = '';
        try { text = readFileSync(f, 'utf8'); } catch { continue; }
        bytes += Buffer.byteLength(text, 'utf8');
        for (const line of text.split('\n')) {
            if (!line || line.indexOf('"senderId"') < 0 || line.indexOf('"peerId"') < 0) continue;
            const mp = RE_PEER.exec(line); if (!mp) continue;
            const ms = RE_SENDER.exec(line); if (!ms) continue;
            addPresence(map, mp[1], ms[1]);
        }
    }
    archivePresence.sig = sig; archivePresence.map = map; archivePresence.files = files.length;
    memToolStats.archiveBuilds += 1; memToolStats.archiveFilesRead += files.length; memToolStats.archiveBytesRead += bytes;
    return archivePresence;
}
function groupScopeId() {
    return String(currentGroupScope() ?? '').trim();
}
function attendeesOfGroup(gid) {
    const key = String(gid);
    const cur = buildCurrentPresence();
    const arch = buildArchivePresence();
    const hit = presenceGidCache.get(key);
    if (hit && hit.curSig === cur.sig && hit.archSig === arch.sig) {
        hit.at = Date.now();
        presenceGidCache.delete(key); presenceGidCache.set(key, hit);
        return hit.set;
    }
    const set = new Set();
    const a = cur.map.get(key); if (a) for (const x of a) set.add(x);
    const b = arch.map.get(key); if (b) for (const x of b) set.add(x);
    const entry = { curSig: cur.sig, archSig: arch.sig, at: Date.now(), set };
    presenceGidCache.delete(key); presenceGidCache.set(key, entry);
    while (presenceGidCache.size > PRESENCE_SLOT_MAX) {
        const oldest = presenceGidCache.keys().next().value;
        presenceGidCache.delete(oldest);
    }
    memToolStats.unionBuilds += 1;
    return set;
}
export function memorySearchCacheStats() {
    return {
        ...memToolStats,
        presenceSlots: presenceGidCache.size,
        presenceGroups: [...presenceGidCache.keys()],
        currentGroups: currentPresence.map.size,
        archiveGroups: archivePresence.map.size,
    };
}
export function _resetMemorySearchCaches() {
    cache.clear();
    presenceGidCache.clear();
    currentPresence.sig = '__reset__'; currentPresence.map = new Map();
    archivePresence.sig = '__reset__'; archivePresence.map = new Map(); archivePresence.files = 0;
    for (const k of Object.keys(memToolStats)) memToolStats[k] = 0;
}
function presentInGroup(openid) {
    const gid = groupScopeId();
    if (!gid) return true;
    return attendeesOfGroup(gid).has(String(openid));
}

function distillOpenids(d, mem) {
    const out = new Set();
    if (!d || typeof d !== 'object' || !mem) return [];
    const dqq = String(d.qq ?? '').trim();
    const dnick = String(d.nick ?? '').trim();
    for (const [id, m] of Object.entries(mem)) {
        if (!m || typeof m !== 'object') continue;
        if (dqq) {
            if (m.qq !== undefined && m.qq !== null && String(m.qq).trim() === dqq) out.add(String(id));
        } else if (dnick && String(m.nick ?? '').trim() === dnick) {
            out.add(String(id));
        }
    }
    return [...out];
}

function matchesWho(m, id, who) {
    if (!who) return false;
    const w = String(who).trim();
    if (!w) return false;
    return [m.call, m.nick, m.qq, String(id)].filter(Boolean).some((v) => String(v).includes(w) || String(v).slice(-8) === w);
}

function hitAll(text, parsed) {
    return matchScore(text, parsed) > 0;
}

export function searchMemory({ query = '', who = '', limit = 5 } = {}) {
    if (process.env.QQBOT_MEMORY_TOOL === '0') {
        return { text: '长期记忆检索已被 QQBOT_MEMORY_TOOL=0 关闭。', counts: { profile: 0, history: 0, distill: 0 } };
    }
    const q = String(query ?? '').trim();
    if (!q) return { text: 'query 不能为空。', counts: { profile: 0, history: 0, distill: 0 } };
    const parsed = parseQuery(q);
    const metaOnly = parsed.terms.length === 0;
    const whoStr = String(who ?? '').trim();
    if (metaOnly && !whoStr) {
        return {
            text: `「${q}」里没有可检索的实词（「画像/侧写/档案/资料」这类是问法，正文里不会出现）。`
                + `要查某个人请给 who（QQ 号或昵称），例如 query="画像"、who="1460000003"；`
                + `不知道对方 QQ 就先问「X 是谁 / 谁玩 X」，或换个具体说法再查。`,
            counts: { profile: 0, history: 0, distill: 0 },
        };
    }
    const terms = parsed.terms;
    const max = Math.max(1, Math.min(10, Number(limit) || 5));
    const mem = members();
    const out = [];
    const counts = { profile: 0, history: 0, distill: 0 };
    const whoHit = !!whoStr && Object.entries(mem).some(([id, m]) => matchesWho(m, id, whoStr));
    const direct = metaOnly || whoHit;

    const profHits = [];
    for (const [id, m] of Object.entries(mem)) {
        if (who && !matchesWho(m, id, who)) continue;
        if (!presentInGroup(id)) continue;
        if (!direct) {
            const hay = [m.call, m.nick, m.who, m.likes, m.attitude, Array.isArray(m.style) ? m.style.join(' ') : m.style, m.qq, m.tone].filter(Boolean).join(' ');
            if (!hitAll(hay, parsed)) continue;
        }
        profHits.push({ id, m });
    }
    for (const { id, m } of profHits.slice(0, Math.min(3, max))) {
        const bits = [];
        if (m.who) bits.push('是谁：' + m.who);
        if (m.likes) bits.push('爱干：' + m.likes);
        if (m.attitude) bits.push('对机器人：' + m.attitude);
        if (m.tone) bits.push('语气=' + m.tone);
        if (m.confidence) bits.push('置信=' + String(m.confidence).split(/[（(]/)[0].trim());
        out.push(`[画像] ${nameOf(m, id)}：${bits.join('｜')}`);
        counts.profile++;
    }

    const gidNow = groupScopeId();
    const rows = metaOnly ? [] : attendance().filter((x) => x.scope === 'group' && x.text && (!gidNow || String(x.peerId ?? '') === gidNow));
    const hist = [];
    for (let i = rows.length - 1; i >= 0; i--) {
        const x = rows[i];
        let text = String(x.text ?? '')
            .replace(/\[Chat history begins\][\s\S]*?\[Chat history ends\]\s*/g, '')
            .replace(/\[Quoted message begins\][\s\S]*?\[Quoted message ends\]\s*/g, '')
            .replace(/\[Chat history begins\]\s*/g, '')
            .replace(/\[Quoted message begins\]\s*/g, '')
            .replace(/\[Current message\]\s*/g, '')
            .replace(/<qqbot-at-user[^>]*\/>/g, '@')
            .replace(/<@[0-9A-Fa-f]+>/g, '@')
            .replace(/\(@you\)\s*$/g, '')
            .trim();
        while (text.startsWith('[')) {
            const close = text.indexOf(']');
            if (close < 0) break;
            text = text.slice(close + 1).trim();
        }
        if (!text) continue;
        if (text === q) continue;
        if (who) {
            const m = mem[x.senderId] ?? {};
            if (!matchesWho(m, x.senderId, who) && !String(x.nick ?? '').includes(who)) continue;
        }
        if (!hitAll(text, parsed)) continue;
        hist.push({ x, text });
        if (hist.length >= max) break;
    }
    for (const { x, text } of hist) {
        out.push(`[群史 ${fmtTime(x.t)}] ${x.nick || String(x.senderId).slice(-8)}：${text.slice(0, 120)}`);
        counts.history++;
    }

    const dist = distill().filter((d) => {
        if (gidNow) {
            const oids = distillOpenids(d, mem);
            if (!oids.length || !oids.some((id) => presentInGroup(id))) return false;
        }
        if (who) {
            const self = [d.nick, d.call, d.qq].filter(Boolean).some((v) => String(v).includes(who) || String(v).slice(-8) === who);
            const viaMember = !self && Object.entries(mem).some(([, m]) => matchesWho(m, '', who) && (m.nick === d.nick || (m.qq && String(m.qq) === String(d.qq))));
            if (!self && !viaMember) return false;
        }
        const hay = [d.nick, d.call, d.qq, d.who, d.likes, d.attitude,
            Array.isArray(d.style) ? d.style.join(' ') : d.style,
            ...(d.topics || []).map((t) => (Array.isArray(t) ? t[0] : t)),
            ...(d.phrases || []).map((p) => (Array.isArray(p) ? p[0] : p)),
            ...(d.evidence || []).map((e) => e.quote)].join(' ');
        return hitAll(hay, parsed);
    });
    for (const d of dist.slice(0, 2)) {
        const topics = (d.topics || []).slice(0, 5).map((t) => (Array.isArray(t) ? t[0] : t)).join('/');
        const range = Array.isArray(d.chatRange) ? `${d.chatRange[0]}~${d.chatRange[1]}` : '';
        const tone = d.tone ? `（${d.tone}${d.toneSource ? '/' + d.toneSource : ''}）` : '';
        const conf = d.confidence ? `｜置信 ${String(d.confidence).replace(/（.*$/, '')}` : '';
        out.push(`[蒸馏] ${d.nick}${tone}：${d.chatCount ?? '?'} 条（${range}）${d.shape ? '｜' + d.shape : ''}${topics ? '｜话题 ' + topics : ''}${conf}`);
        counts.distill++;
        for (const e of (d.evidence || []).filter((e2) => hitAll(e2.quote, parsed)).slice(0, 2)) {
            out.push(`[原话 ${e.date || '?'}] ${d.nick}：${String(e.quote).slice(0, 80)}`);
        }
    }

    if (!out.length) return { text: `没查到「${q}」相关的画像/群史/蒸馏。`, counts };
    return { text: out.join('\n'), counts };
}

export function describeMemoryTool() {
    let n = 0;
    try { n = attendance().filter((x) => x && x.scope === 'group').length; } catch { n = 0; }
    const scope = n > 0
        ? `本工具群史只扫本群当前出勤档 ${n} 条（不含归档原文；在场判定另用归档索引）`
        : '本工具群史只扫本群当前出勤档（不含归档原文；在场判定另用归档索引）';
    return 'Long-term memory search for this QQ group: member profiles (who/likes/attitude), this group\'s attendance log, and full-history distillation stats. '
        + 'Use it when asked "某人是谁 / 谁玩X / 某人平时怎么说话 / 谁对机器人什么态度" — i.e. **关于人**的问题。'
        + '要找「某句话/某件事在群里说过没有、哪天说的」请用 qqbot_history_search（它扫全量导出原文 + 出勤流水，含归档；' + scope + '）。'
        + 'query 可以直接传整句（会剥疑问词、扩同义词），空格分隔 = 组间 AND。Read-only and local. Params: query (required), who (optional: call/nick/QQ/id-tail), limit (default 5, max 10).';
}

export function registerMemoryTool(ctx, logger, env = {}) {
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_memory_search 工具未注册');
        return;
    }
    tools.register({
        name: MEMORY_TOOL_NAME,
        description: describeMemoryTool(),
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '关键词；空格分词 = AND' },
                who: { type: 'string', description: '可选：限定到一个人（称呼/昵称/QQ/尾号）' },
                limit: { type: 'number', description: '最多返回几条（默认 5，上限 10）' },
            },
            required: ['query'],
            additionalProperties: false,
        },
        output: {
            schema: { type: 'object', properties: { text: { type: 'string' } } },
            render: (_args, value) => [{ type: 'text', text: value.text }],
        },
        async execute(args, exec) {
            const r = searchMemory(args || {});
            logger.info(`qqbot_memory_search: q=${JSON.stringify(args?.query ?? '')} → 画像${r.counts.profile}/群史${r.counts.history}/蒸馏${r.counts.distill}`);
            let out = { text: r.text };
            try {
                const p = await applyToolPolicy({ toolName: MEMORY_TOOL_NAME, raw: out, exec, env, logger });
                if (p && typeof p.text === 'string') out = { text: p.text };
            } catch {  }
            return out;
        },
    });
    logger.info('im-qqbot: qqbot_memory_search 工具已注册');
}
