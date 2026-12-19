import { applyToolPolicy } from './knowledge-gate.mjs';
import { createReadStream, readFileSync, statSync, openSync, readSync, closeSync, fstatSync, appendFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { parseQuery, matchScore, describeQuery } from './query-parse.js';
import { budgetText } from './out-budget.mjs';
const { currentGroupScope: readGroupScope } = await (async () => {
    try { return await import('../transport/inbound-runtime-state.mjs'); } catch { const flat = './inbound-' + 'runtime-state.mjs'; return await import(flat); }
})();

const HIST_FILE = () => process.env.QQBOT_HIST_FILE || 'D:/qqdec/two-groups.jsonl';
const ATTEND_FILE = () => process.env.QQBOT_HIST_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const VEC_ATTEND = 'D:/qqbot-data/runtime/embed-index/attend.json';
const VEC_EP = process.env.QQBOT_VEC_ENDPOINT || 'http://127.0.0.1:11434/api/embed';
const VEC_MDL = process.env.QQBOT_VEC_MODEL || 'bge-m3:latest';
let _attendVec = null, _attendVecTried = false, _attendVecMt = 0;
function loadAttendVec() {
  try {
    if (!existsSync(VEC_ATTEND)) return null;
    const mt = statSync(VEC_ATTEND).mtimeMs;
    if (_attendVecTried && _attendVec && mt === _attendVecMt) return _attendVec;
    const j = JSON.parse(readFileSync(VEC_ATTEND, 'utf8'));
    const docs = j.docs.map((d) => {
      const buf = Buffer.from(d.vec, 'base64');
      return { id: d.id, vec: new Int8Array(buf.buffer, buf.byteOffset, buf.length), scale: d.scale || 1 };
    });
    _attendVec = { dim: j.dim, docs };
    _attendVecMt = mt;
    _attendVecTried = true;
  } catch { _attendVec = null; }
  return _attendVec;
}
async function embedQuery(text) {
  try {
    const r = await fetch(VEC_EP, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: VEC_MDL, input: [text], keep_alive: '10m' }), signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return (j.embeddings && j.embeddings[0]) || null;
  } catch { return null; }
}
const cosQ = (a, b, sb) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { const y = b[i] * sb; d += a[i] * y; na += a[i] * a[i]; nb += y * y; } return d / Math.sqrt(na * nb); };
function resolveAttendPath(fname) {
  try {
    const cur = ATTEND_FILE();
    if (basename(cur) === fname) return cur;
    const dir = join(dirname(cur), '归档', '出勤');
    const p = join(dir, fname);
    return existsSync(p) ? p : null;
  } catch { return null; }
}


function attendRows() {
  const out = [];
  const paths = [];
  try { if (existsSync(ATTEND_FILE())) paths.push(ATTEND_FILE()); } catch {  }
  try {
    const dir = join(dirname(ATTEND_FILE()), '归档', '出勤');
    if (existsSync(dir)) {
      for (const f of readdirSync(dir).sort()) {
        if (/^出勤-.*\.jsonl$/.test(f)) paths.push(join(dir, f));
      }
    }
  } catch {  }
  for (const p of paths) {
    try {
      for (const line of readFileSync(p, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { out.push(JSON.parse(line)); } catch {  }
      }
    } catch {  }
  }
  return out;
}
const UIDMAP_FILE = 'D:/qqdec/stats/uid-qq-map.json';
const MEMBERS_FILE = 'D:/qqbot-data/QQ群数据/成员.json';
const GROUP_LABEL = { '764000034': '老群', '1060000001': '示例群', recent: '近期' };
function currentGroupScope() {
    try {
        const g = readGroupScope();
        const openid = g && typeof g === 'object' ? String(g.openid ?? '') : String(g ?? '');
        if (!openid) return { openid: '', why: 'no-scope' };
        return { openid, why: 'current-group' };
    } catch {
        return { openid: '', why: 'err' };
    }
}
let _groupQq = { at: 0, openid: '', qq: '' };
function groupQqOf(openid) {
    const now = Date.now();
    if (_groupQq.openid === openid && _groupQq.qq && now - _groupQq.at < 60000) return _groupQq.qq;
    try {
        const j = JSON.parse(readFileSync(MEMBERS_FILE, 'utf8'));
        const g = j?.group;
        const qq = g && String(g.openid ?? '') === String(openid) ? String(g.qq ?? '') : '';
        _groupQq = { at: now, openid, qq };
        return qq;
    } catch {
        return '';
    }
}
const UTC8_MS = 8 * 3600 * 1000;
const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 180;
const TEXT_CAP = 120;
const SCAN_CAP = 20000;   
const TOP_KEEP = 400;     
const HALF_LIFE_DAYS = 3650; 

export const HISTORY_TOOL_NAME = 'qqbot_history_search';


let uidState = { mtime: -1, byUid: new Map(), nickOf: new Map() };

function uidMap() {
    try {
        const st = statSync(UIDMAP_FILE);
        if (st.mtimeMs === uidState.mtime) return uidState;
        const arr = JSON.parse(readFileSync(UIDMAP_FILE, 'utf8'));
        const byUid = new Map();
        for (const x of Array.isArray(arr) ? arr : []) {
            if (!x?.uid) continue;
            byUid.set(x.uid, { nick: String(x.nick ?? ''), qq: x.c1002 == null ? '' : String(x.c1002) });
        }
        uidState = { mtime: st.mtimeMs, byUid, nickOf: byUid };
        return uidState;
    } catch {
        return uidState;
    }
}

function memberAliases() {
    const out = new Map(); 
    try {
        const j = JSON.parse(readFileSync(MEMBERS_FILE, 'utf8'));
        for (const m of Object.values(j?.members ?? {})) {
            const qq = m?.qq == null ? '' : String(m.qq);
            if (!qq) continue;
            for (const v of [m.call, m.nick, m.card]) {
                if (v) out.set(String(v).toLowerCase(), qq);
            }
        }
    } catch {  }
    return out;
}

function resolveWho(who) {
    const raw = String(who ?? '').trim();
    if (!raw) return null;
    const { byUid } = uidMap();
    const set = new Set();
    const lower = raw.toLowerCase();

    if (/^\d{5,12}$/.test(raw)) {
        for (const [uid, v] of byUid) if (v.qq === raw) set.add(uid);
        if (set.size) return set;
    }
    const aliases = memberAliases();
    const qq = aliases.get(lower);
    if (qq) {
        for (const [uid, v] of byUid) if (v.qq === qq) set.add(uid);
        if (set.size) return set;
    }
    for (const [uid, v] of byUid) {
        if (v.nick && v.nick.toLowerCase().includes(lower)) set.add(uid);
    }
    return set;
}


function fmtTs(ts) {
    const d = new Date(Number(ts) * 1000 + UTC8_MS);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function dayStartSec(s, endOfDay = false) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? '').trim());
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]) - UTC8_MS;
    return Math.floor(t / 1000) + (endOfDay ? 86399 : 0);
}

function clean(s) {
    return String(s ?? '').replace(/\s+/g, ' ').trim();
}

let tailCache = { mtime: -1, ts: null };
function corpusLastTs() {
    try {
        const st = statSync(HIST_FILE());
        if (tailCache.mtime === st.mtimeMs) return tailCache.ts;
        const fd = openSync(HIST_FILE(), 'r');
        const len = Math.min(8192, st.size);
        const buf = Buffer.alloc(len);
        readSync(fd, buf, 0, len, st.size - len);
        closeSync(fd);
        const s = buf.toString('utf8');
        const i = s.lastIndexOf('"ts":');
        const m = i >= 0 ? /^"ts":(\d+)/.exec(s.slice(i)) : null;
        tailCache = { mtime: st.mtimeMs, ts: m ? Number(m[1]) : null };
        return tailCache.ts;
    } catch {
        return null;
    }
}


function buildProbe(parsed) {
    const all = [...new Set(parsed.terms.flatMap((g) => g.alts.map((a) => String(a))))];
    if (all.length <= 2) return { list: all, re: null };
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { list: [], re: new RegExp(all.map(esc).join('|'), 'i') };
}

function roughHit(line, probe) {
    if (probe.re) return probe.re.test(line);
    if (!probe.list.length) return true;
    for (const t of probe.list) if (line.includes(t)) return true;
    return false;
}

function scoreOf(o, parsed, loose) {
    const body = String(o.a ?? '');
    const s = matchScore(body, parsed, { loose });
    if (s) return { s, viaRef: false };
    const terms = parsed.terms.flatMap((g) => g.alts).map((x) => String(x).toLowerCase()).filter((x) => x.length >= 2);
    const nick = String(o.nick ?? '').toLowerCase();
    if (nick && terms.some((t) => nick.includes(t))) return { s: 0.8, viaRef: false, viaNick: true };
    if (o.b) {
        const r = matchScore(String(o.b), parsed, { loose }) * 0.6;
        if (r) return { s: r, viaRef: true };
    }
    return { s: 0, viaRef: false };
}

const HOME_DIR = 'D:/qqbot-data/QQ群数据/鲸鱼娘的家';
const OPINION_FILE = HOME_DIR + '/自述/观点.jsonl';
const HOME_MEMO = HOME_DIR + '/自述/记事.md';
const HOME_WHO = HOME_DIR + '/他述/对谁.md';
const RELATION_FILE = 'D:/qqbot-data/QQ群数据/交付-20261019/群友关系-20261019.json';
const EXTRA_FILE = 'D:/qqbot-data/QQ群数据/交付-20261019/侧写补层-20261019.json';
const STYLE_FILE = 'D:/qqbot-data/QQ群数据/交付-20261019/风格档案-20261019.json';
const ROBOT_FILE = 'D:/qqbot-data/QQ群数据/交付-20261019/机器人档案-20261019.json';
const SCRIPT_FILE = 'D:/qqbot-data/QQ群数据/话术库-20261019.json';
const QA_FILE = 'D:/qqbot-data/QQ群数据/问答.jsonl';
const SEARCH_LOG = 'D:/qqbot-data/QQ群数据/检索日志.jsonl';

function logSearch(row) {
    try {
        appendFileSync(SEARCH_LOG, JSON.stringify({ t: new Date().toISOString(), ...row }) + '\n', 'utf8');
    } catch {  }
}
const STOPWORDS = new Set([
    '的', '了', '吧', '吗', '呢', '啊', '呀', '哦', '嗯', '是', '在', '有', '和', '就', '都', '也', '还', '要',
    '我', '你', '他', '她', '它', '这', '那', '什么', '怎么', '为什么', '可以', '一个', '这个', '那个',
]);
const SEARCH_CACHE = new Map();
const SEARCH_CACHE_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 200;

function judgeQuery(q) {
    const t = String(q ?? '').replace(/[\s\p{P}\p{S}]/gu, '');
    if (!t) return { skip: true, why: 'empty' };
    if (t.length < 2) return { skip: true, why: 'too-short' };
    if (STOPWORDS.has(t)) return { skip: true, why: 'stopword' };
    return { skip: false, why: '' };
}

const GENERIC_AVOID = /别问真名住址|别替他和别人表态/;

function scriptLines(terms = []) {
    const out = [];
    const sc = loadCached(SCRIPT_FILE);
    if (!sc?.modes?.length) return out;
    out.push('[话术] ' + sc.modes.map((m) => `${m.mode}（${(m.triggers || []).slice(0, 3).join('/')}）`).join('｜'));
    if (sc.rules?.length) out.push(`[铁律] ${sc.rules.slice(0, 4).join(' · ')}`);
    if (sc.moves?.length) {
        const hay = String(terms.join(' ')).toLowerCase();
        const score = (m) => {
            const body = [m.name, m.desc, ...(m.examples || [])].join(' ').toLowerCase();
            let s = 0;
            for (const k of terms) { const kk = String(k).toLowerCase(); if (kk.length >= 2 && body.includes(kk)) s += 2; }
            return s;
        };
        const ranked = sc.moves.map((m) => ({ m, s: score(m) })).sort((a, b) => b.s - a.s);
        const hit = ranked.filter((x) => x.s > 0).slice(0, 2).map((x) => x.m);
        const pick = hit.length ? hit : ranked.slice(0, 2).map((x) => x.m);
        const tag = hit.length ? '' : '（无关键词命中，先看这两招）';
        out.push(`[招式]${tag} ` + pick.map((m) => `${m.name}（${(m.examples || []).slice(0, 2).join('/')}）`).join(' · '));
        const rest = sc.moves.filter((m) => !pick.includes(m)).map((m) => m.name);
        if (rest.length) out.push('[其他招式] ' + rest.join(' / '));
    }
    return out;
}

function qaLines(parsed, limit = 2) {
    const out = [];
    const terms = parsed.terms.flatMap((g) => g.alts).map((s) => String(s).toLowerCase()).filter((s) => s.length >= 2);
    if (!terms.length) return out;
    let rows;
    try {
        rows = readFileSync(QA_FILE, 'utf8').trim().split('\n').filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return out; }
    const has = (t) => { const l = String(t ?? '').toLowerCase(); return terms.some((k) => l.includes(k)); };
    for (const r of rows) {
        if (out.length >= limit) break;
        if (!r.a || !has(r.text)) continue;
        out.push(`[被问过] ${r.nick} 问「${String(r.text).slice(0, 24)}」→ 你当时答「${String(r.a).slice(0, 60)}」`);
    }
    return out;
}

const fileCache = new Map();
function loadCached(path) {
    try {
        const st = statSync(path);
        const hit = fileCache.get(path);
        if (hit && hit.mtime === st.mtimeMs) return hit.data;
        const data = JSON.parse(readFileSync(path, 'utf8'));
        fileCache.set(path, { mtime: st.mtimeMs, data });
        return data;
    } catch {
        return null;
    }
}

function qqOfUid(u, byUid) {
    if (!u) return null;
    const v = byUid.get(u);
    if (v?.qq) return String(v.qq);
    try {
        const mem = JSON.parse(readFileSync(MEMBERS_FILE, 'utf8'))?.members ?? {};
        const m = mem[u];
        if (m?.qq) return String(m.qq);
    } catch {  }
    return null;
}

function replyLines(picked, byUid, limit = 3) {
    const out = [];
    const robot = loadCached(ROBOT_FILE);
    if (!robot?.members) return out;
    const seen = new Set();
    for (const { o } of picked) {
        if (out.length >= limit) break;
        const qq = qqOfUid(o?.u, byUid);
        if (!qq || seen.has(qq)) continue;
        seen.add(qq);
        const m = robot.members[qq];
        if (!m) continue;
        const nick = m.call || m.nick || qq;

        const alias = (m.aliases || []).filter((a) => a && String(a).length <= 16).slice(0, 2);

        const isDesc = (s) => /^(爱|常|招牌|喜欢|会|平均|均长|高频|短句|说话|半夜|他)/.test(s)
            || /均长|高频句|短句占/.test(s)
            || (String(s).length > 22 && !/别|要|给|答|回|用/.test(s));
        const doBits = (m.replyDo || []).filter((s) => !isDesc(s)).slice(0, 2);
        const dontBits = (m.replyDont || []).slice(0, 2);
        const how = [...doBits, ...dontBits.map((s) => `别${s.replace(/^别/, '')}`)].join(' · ');
        if (how) out.push(`[怎么回] ${nick}：${how}${alias.length ? `（也叫 ${alias.join(' / ')}）` : ''}`);

        const tail = [];
        if (m.botUse) tail.push(`他拿我当：${String(m.botUse).slice(0, 60)}`);
        if (m.closeTo) tail.push(`最熟 ${String(m.closeTo).slice(0, 40)}`);
        const avoid = (m.avoid || []).filter((s) => !GENERIC_AVOID.test(s)).slice(0, 2);
        if (avoid.length) tail.push(`雷区：${avoid.join('；')}`);
        if (tail.length) out.push(`[相处] ${nick}：${tail.join(' · ')}`);
    }
    return out;
}

function styleLines(picked, byUid, limit = 3) {
    const out = [];
    const style = loadCached(STYLE_FILE);
    if (!style?.members) return out;
    const seen = new Set();
    for (const { o } of picked) {
        if (out.length >= limit) break;
        const qq = qqOfUid(o?.u, byUid);
        if (!qq || seen.has(qq)) continue;
        seen.add(qq);
        const m = style.members[qq];
        if (!m || m.lowConfidence) continue;
        const nick = m.nick || o.nick || qq;
        let frag = String(m.system_prompt_fragment || '').trim();
        frag = frag.replace(/^你是[^。]{1,20}。/, '').replace(/别替他表态.*$/, '').trim();
        if (!frag) {
            const bits = [];
            if (Number.isFinite(m.avg_length)) bits.push(`平均 ${m.avg_length} 字`);
            if (Number.isFinite(m.short5_ratio)) bits.push(`≤5 字占 ${Math.round(m.short5_ratio * 100)}%`);
            if (Number.isFinite(m.burst_pct)) bits.push(`连发 ${Math.round(m.burst_pct)}%`);
            if (Number.isFinite(m.emoji_ratio)) bits.push(`表情 ${Math.round(m.emoji_ratio * 100)}%`);
            frag = bits.join(' · ');
        }
        const cp = Array.isArray(m.catchphrases) && m.catchphrases.length
            ? ` · 口头禅「${m.catchphrases.slice(0, 5).join('/')}」` : '';
        const n = Number(m.analyzed_messages) || 0;
        out.push(`[风格] ${nick}：${frag}${cp}（样本 ${n} 条）`);
    }
    return out;
}

function relationLines(picked, byUid, limit = { rel: 2, gap: 2 }) {
    const out = [];
    const people = [];
    const seen = new Set();
    for (const { o } of picked) {
        const qq = qqOfUid(o?.u, byUid);
        if (!qq || seen.has(qq)) continue;
        seen.add(qq);
        people.push({ qq, nick: o.nick || byUid.get(o.u)?.nick || qq });
        if (people.length >= 4) break;
    }

    const rel = loadCached(RELATION_FILE);
    if (rel?.pairs && people.length >= 2) {
        const pairs = [];
        for (let i = 0; i < people.length; i++) {
            for (let j = i + 1; j < people.length; j++) {
                const a = people[i].qq;
                const b = people[j].qq;
                const p = rel.pairs[a + '|' + b] || rel.pairs[b + '|' + a]
                    || (Array.isArray(rel.pairs) ? rel.pairs.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)) : null);
                if (p) pairs.push({ ...p, x: people[i].nick, y: people[j].nick });
            }
        }
        pairs.sort((m, n) => (n.w || 0) - (m.w || 0));
        for (const p of pairs.slice(0, limit.rel)) {
            out.push(`[关系] ${p.x} ↔ ${p.y} 互动 ${p.w} 次${p.mutual ? '（互相）' : ''}`);
        }
    }

    const extra = loadCached(EXTRA_FILE);
    if (extra?.members) {
        let n = 0;
        for (const p of people) {
            if (n >= limit.gap) break;
            const m = extra.members[p.qq];
            if (!m?.last) continue;
            const days = Math.floor((Date.now() - Date.parse(m.last + 'T00:00:00+08:00')) / 86400000);
            if (!Number.isFinite(days) || days < 7) continue;   
            out.push(`[近况] ${p.nick} 最后一次说话是 ${m.last}（${days} 天前）`);
            n++;
        }
    }
    return out;
}

function profileOfUid(uidOrOpenid, byUid) {
    try {
        const mem = JSON.parse(readFileSync(MEMBERS_FILE, 'utf8'))?.members ?? {};
        if (mem[uidOrOpenid]) return mem[uidOrOpenid];
        const v = byUid.get(uidOrOpenid);
        if (v?.qq) {
            for (const m of Object.values(mem)) {
                if (String(m.qq) === String(v.qq)) return m;
            }
        }
    } catch {  }
    return null;
}

function contextLines(parsed, picked, byUid, limit = { people: 3, views: 3, home: 2 }) {
    const out = [];
    const terms = parsed.terms.flatMap((g) => g.alts).map((s) => String(s).toLowerCase()).filter((s) => s.length >= 2);
    if (!terms.length) return out;
    const has = (t) => {
        const l = String(t ?? '').toLowerCase();
        return terms.some((k) => l.includes(k));
    };

    const seen = new Set();
    let np = 0;
    for (const { o } of picked) {
        if (np >= limit.people) break;
        if (!o?.u || seen.has(o.u)) continue;
        seen.add(o.u);
        const m = profileOfUid(o.u, byUid);
        if (!m) continue;
        const bits = [m.call || m.nick];
        if (m.relation) bits.push(m.relation);
        if (m.who) bits.push(m.who);
        if (m.likes) bits.push('爱干：' + m.likes);
        if (m.tone) bits.push('语气=' + m.tone);
        out.push('[谁] ' + bits.filter(Boolean).join('｜'));
        np++;
    }

    try {
        const rows = readFileSync(OPINION_FILE, 'utf8').trim().split('\n').filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        let n = 0;
        for (const v of rows) {
            if (n >= limit.views) break;
            if (v.status && v.status !== 'active') continue;
            if (!has(v.topic) && !has(v.stance) && !has(v.quote)) continue;
            const anc = v.anchor
                ? ` · 原话可查（${v.anchor.gid === 'hers' ? '我说过的话' : (GROUP_LABEL[v.anchor.gid] || '群史')} ${fmtTs(v.anchor.ts).slice(0, 10)}）`
                : '';
            out.push(`[我观点] ${v.topic}：${v.stance}${v.date ? `（${v.date}）` : ''}${anc}`);
            n++;
        }
    } catch {  }

    let nh = 0;
    for (const f of [HOME_MEMO, HOME_WHO]) {
        if (nh >= limit.home) break;
        try {
            const lines = readFileSync(f, 'utf8').split('\n').filter((l) => /^[-·]\s/.test(l));
            for (let i = lines.length - 1; i >= 0 && nh < limit.home; i--) {
                if (!has(lines[i])) continue;
                out.push('[家] ' + lines[i].replace(/^[-·]\s*/, '').slice(0, 120));
                nh++;
            }
        } catch {  }
    }

    out.push(...replyLines(picked, byUid));
    out.push(...styleLines(picked, byUid));
    out.push(...scriptLines(terms));
    out.push(...qaLines(parsed));
    out.push(...relationLines(picked, byUid));

    return out;
}

function clip(text, parsed, cap = TEXT_CAP) {
    const s = clean(text);
    if (s.length <= cap) return s;
    const lower = s.toLowerCase();
    const hits = [];
    for (let gi = 0; gi < (parsed?.terms?.length ?? 0); gi++) {
        let best = -1;
        for (const a of parsed.terms[gi].alts) {
            const i = lower.indexOf(String(a).toLowerCase());
            if (i >= 0 && (best < 0 || i < best)) best = i;
        }
        if (best >= 0) hits.push({ gi, pos: best });
    }
    if (!hits.length) return s.slice(0, cap) + '…';

    const first = Math.min(...hits.map((h) => h.pos));
    const last = Math.max(...hits.map((h) => h.pos));
    let start;
    if (last - first + 20 <= cap) start = Math.max(0, Math.min(first - 10, s.length - cap));
    else start = Math.max(0, Math.min(last - cap + 40, s.length - cap));

    const body = (start > 0 ? '…' : '') + s.slice(start, start + cap) + (start + cap < s.length ? '…' : '');
    const missing = hits.filter((h) => h.pos < start || h.pos >= start + cap).map((h) => parsed.terms[h.gi].alts[0]);
    return missing.length ? `${body}〔另含：${missing.join('/')}〕` : body;
}

export async function searchHistory(args = {}) {
    const t0 = Date.now();   
    if (process.env.QQBOT_HISTORY_TOOL === '0') {
        return { text: '历史检索工具已被 QQBOT_HISTORY_TOOL=0 关掉。', hits: 0 };
    }
    const q = clean(args.q);
    const who = clean(args.who);
    const scope = clean(args.group) || '全部';
    const limit = Math.max(1, Math.min(MAX_LIMIT, Number(args.limit) || DEFAULT_LIMIT));
    const mode = args.mode === 'count' ? 'count' : 'list';
    const groupBy = ['group', 'day', 'person'].includes(args.groupBy) ? args.groupBy : null;
    const loose = args.loose === true;
    const withContext = args.withContext === true;   

    const qJudge = judgeQuery(q);
    const noOtherCond = !who && !groupBy && args.from == null && args.to == null;
    if (q && qJudge.skip && noOtherCond) {
        logSearch({ q, who, from: null, to: null, hits: 0, capped: false, loose: false, withContext, ctx: 0, ms: Date.now() - t0, gate: qJudge.why });
        return { text: `「${q}」这种词翻不出有用的东西（要具体的人名 / 事件 / 日期 / 关键词）。换个词，或者直接问「谁说过什么」。`, hits: 0 };
    }
    const curScopeKey = String(readGroupScope() ?? '');
    const cacheKey = JSON.stringify([curScopeKey, q, who, scope, mode, groupBy, limit, loose, withContext, args.from ?? '', args.to ?? '']);
    {
        const hit = SEARCH_CACHE.get(cacheKey);
        if (hit && Date.now() - hit.at < SEARCH_CACHE_MS) {
            logSearch({ q, who, from: null, to: null, hits: hit.value?.hits ?? 0, capped: false, loose, withContext, ctx: 0, ms: Date.now() - t0, cached: true });
            return hit.value;
        }
    }

    const expFrom = dayStartSec(args.from, false);
    const expTo = dayStartSec(args.to, true);
    if (args.from && expFrom == null) return { text: `from 日期格式不对：${args.from}（要 YYYY-MM-DD）`, hits: 0 };
    if (args.to && expTo == null) return { text: `to 日期格式不对：${args.to}（要 YYYY-MM-DD）`, hits: 0 };

    const parsed = parseQuery(q);
    const from = expFrom ?? parsed.from;
    const to = expTo ?? parsed.to;
    const hasWin = from != null || to != null;   

    const curScope = currentGroupScope();
    const curQq = curScope.openid ? groupQqOf(curScope.openid) : '';
    const gids = curScope.openid ? null
        : scope === '老群' ? ['764000034'] : scope === '新群' ? ['1060000001'] : null;
    const uids = resolveWho(who);
    if (uids && uids.size === 0) {
        return { text: `没找到「${who}」这个人（昵称/QQ 都对不上，可先问 qqbot_memory_search 确认叫法）。`, hits: 0 };
    }

    if (!q && !who && from == null && to == null) {
        return { text: await statsText(), hits: 0 };
    }

    const { byUid } = uidMap();
    const uidList = uids ? [...uids] : null;
    const probe = buildProbe(parsed);
    const noTerms = parsed.terms.length === 0;
    const pureTime = noTerms && (from != null || to != null);
    if (noTerms && !pureTime) {
        return {
            text: `没查到 「${q}」：这句话里没认出可检索的关键词（疑问词剥掉就空了）。\n`
                + '· 给个具体词更好查：人名 / 游戏名 / 事件名，或者干脆说「谁说过 X」',
            hits: 0,
        };
    }
    const nowSec = Math.floor(Date.now() / 1000);

    let total = 0;        
    let orTotal = 0;      
    let timeOnlyTotal = 0; 
    let parsedCount = 0;
    const perGroup = { '764000034': 0, '1060000001': 0, recent: 0 };
    const bucket = new Map();   
    let top = [];               
    let capped = false;

    const consume = (o, ts) => {
        if (gids && !gids.includes(o.gid)) return;
        if (!gids && curScope.openid) {
            if (o.gid === 'recent') {
                if (String(o.peerId ?? '') !== curScope.openid) return;   
            } else if (curQq) {
                if (String(o.gid) !== curQq) return;                      
            } else {
                return;                                                   
            }
        }
        if (from != null && ts < from) return;
        if (to != null && ts > to) return;
        const hit = pureTime ? { s: 1, viaRef: false } : scoreOf(o, parsed, loose);
        if (!hit.s) {
            if (!pureTime && scoreOf(o, parsed, true).s > 0) orTotal += 1;
            return;
        }
        const s = hit.s;
        total += 1;
        perGroup[o.gid] = (perGroup[o.gid] ?? 0) + 1;
        if (groupBy) {
            const key = groupBy === 'group' ? (GROUP_LABEL[o.gid] || o.gid)
                : groupBy === 'day' ? fmtTs(ts).slice(0, 10)
                    : (o.nick || byUid.get(o.u)?.nick || String(o.u || '').slice(-8));
            bucket.set(key, (bucket.get(key) ?? 0) + 1);
        }
        if (mode !== 'list') return;

        const days = Math.max(0, (nowSec - ts) / 86400);
        const score = s * (1 / (1 + days / HALF_LIFE_DAYS));

        if (parsedCount >= SCAN_CAP) { capped = true; return; }
        parsedCount += 1;
        top.push({ o, score, viaRef: hit.viaRef });
        if (top.length >= TOP_KEEP * 1.5) {
            top.sort((a, b) => b.score - a.score || Number(b.o.ts) - Number(a.o.ts));
            top = top.slice(0, TOP_KEEP);
        }
    };

    const roughHitText = (text) => {
        if (probe.re) return probe.re.test(text);
        if (!probe.list.length) return true;
        return probe.list.some((t) => text.includes(t));
    };

    await new Promise((resolve, reject) => {
        const stream = createReadStream(HIST_FILE(), { encoding: 'utf8' });
        let buf = '';
        const onLine = (line) => {
            if (!line) return;
            if (from != null || to != null) {
                const ti = line.indexOf('"ts":');
                if (ti >= 0) {
                    let j = ti + 5;
                    let ts0 = 0;
                    let digits = 0;
                    while (j < line.length) {
                        const c = line.charCodeAt(j);
                        if (c < 48 || c > 57) break;
                        ts0 = ts0 * 10 + (c - 48);
                        j++;
                        digits++;
                    }
                    if (digits) {
                        if (from != null && ts0 < from) return;
                        if (to != null && ts0 > to) return;
                    }
                }
            }
            timeOnlyTotal += 1;   
            if (!roughHit(line, probe)) return;
            if (uidList && !uidList.some((u) => line.includes(`"u":"${u}"`))) return;
            let o;
            try { o = JSON.parse(line); } catch { return; }
            consume(o, Number(o.ts));
        };
        stream.on('data', (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                onLine(line);
            }
        });
        stream.on('end', () => { if (buf) onLine(buf); resolve(); });
        stream.on('error', reject);
    });

    const attendSince = corpusLastTs() ?? 0;
    try {
        for (const o of attendRows()) {
            if (o.scope !== 'group') continue;
            const ts = Math.floor(Date.parse(o.t) / 1000);
            if (!Number.isFinite(ts) || ts <= attendSince) continue;
            if (from != null && ts < from) continue;
            if (to != null && ts > to) continue;
            timeOnlyTotal += 1;
            let text = String(o.text ?? '');
            while (text.startsWith('[')) {
                const close = text.indexOf(']');
                if (close < 0) break;
                text = text.slice(close + 1).trim();
            }
            if (!text) continue;
            const whoL = String(who ?? '').toLowerCase();
            const fwdHit = Array.isArray(o.fwd) && o.fwd.some((x) => String(x?.s ?? '').toLowerCase().includes(whoL));
            if (who && !String(o.nick ?? '').toLowerCase().includes(whoL) && !fwdHit) continue;
            if (!roughHitText(text)) continue;
            consume({ gid: 'recent', peerId: o.peerId, ts, u: o.senderId, a: text, nick: o.nick, mixed: o.mixed === true, fwd: o.fwd }, ts);
        }
    } catch {  }

    if (process.env.QQBOT_HIST_VEC !== '0' && probe.list.length && mode === 'list' && !groupBy) {
        try {
            const idx = loadAttendVec();
            if (idx) {
                const qv = await embedQuery(String(q || '').slice(0, 200));
                if (qv) {
                    const scored = idx.docs.map((d) => ({ id: d.id, s: cosQ(qv, d.vec, d.scale) }))
                        .sort((a, b) => b.s - a.s).slice(0, 12);
                    const byFile = new Map();
                    for (const h of scored) {
                        if (h.s < 0.55) continue;
                        const cut = h.id.lastIndexOf(':');
                        const fname = h.id.slice(0, cut), lno = Number(h.id.slice(cut + 1));
                        if (!fname || !Number.isFinite(lno)) continue;
                        let rows = byFile.get(fname);
                        if (!rows) {
                            const p = resolveAttendPath(fname);
                            if (!p) continue;
                            try { rows = readFileSync(p, 'utf8').split(/\r?\n/); } catch { rows = []; }
                            byFile.set(fname, rows);
                        }
                        const line = rows[lno - 1];
                        if (!line) continue;
                        let o; try { o = JSON.parse(line); } catch { continue; }
                        if (o.scope !== 'group') continue;
                        const ts = Math.floor(Date.parse(o.t) / 1000);
                        if (!Number.isFinite(ts)) continue;
                        let text = String(o.text ?? '');
                        while (text.startsWith('[')) { const c2 = text.indexOf(']'); if (c2 < 0) break; text = text.slice(c2 + 1).trim(); }
                        if (!text) continue;
                        const whoL2 = String(who ?? '').toLowerCase();
                        if (who && !String(o.nick ?? '').toLowerCase().includes(whoL2)) continue;
                        consume({ gid: 'recent', peerId: o.peerId, ts, u: o.senderId, a: text, nick: o.nick, mixed: o.mixed === true, fwd: o.fwd }, ts);
                    }
                }
            }
        } catch {  }
    }

    const understand = describeQuery(parsed);
    const scopeNote = gids ? `（限${scope}）` : curScope.openid ? '（仅本群）' : '';

    if (!total) {
        const cond = [q && `「${q}」`, who && `发言人「${who}」`, args.from && `从 ${args.from}`, args.to && `到 ${args.to}`]
            .filter(Boolean).join(' · ');
        const tips = [];
        const hasTime = from != null || to != null;
        if (hasTime) {
            const lastTs = corpusLastTs();
            const lastNote = lastTs ? `语料最新到 ${fmtTs(lastTs)}（两群导出时点）` : '';
            if (timeOnlyTotal > 0) {
                tips.push(`这段时间内共 ${timeOnlyTotal} 条消息，但没有一条同时含这些词`
                    + (orTotal ? `（放宽为任一关键词可得 ${orTotal} 条）` : '（放宽也是 0 条，换个说法试试）'));
            } else {
                tips.push(`这个时间段内一条消息都没有${lastNote ? `，${lastNote}` : ''}`
                    + '（更晚的对话看 qqbot_memory_search 的本群出勤流水）');
            }
        } else if (orTotal > 0) {
            tips.push(`放宽为任一关键词可得 ${orTotal} 条 —— 要的话加 loose:true 重试`);
        }
        if (parsed.terms.length >= 2 && !orTotal && !hasTime) {
            tips.push('两个关键词可能没在同一句里出现过，拆成单词分别查更容易命中');
        }
        return {
            text: [`没查到 ${cond}${scopeNote}。`, `理解：${understand}`, ...tips.map((t) => `· ${t}`)].join('\n'),
            hits: 0,
        };
    }

    if (mode === 'count' || groupBy) {
        const parts = [`命中 ${total} 条（老群 ${perGroup['764000034'] ?? 0} · 新群 ${perGroup['1060000001'] ?? 0}${perGroup.recent ? ` · 近期 ${perGroup.recent}` : ''}）`
            + `${hasWin ? ` · 本窗共 ${timeOnlyTotal} 条` : ''}`];
        if (groupBy) {
            const topN = [...bucket.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
            const label = groupBy === 'day' ? '按天' : groupBy === 'person' ? '按人' : '按群';
            parts.push(`${label}（Top ${topN.length}）：` + topN.map(([k, v]) => `${k} ${v} 条`).join(' · '));
        }
        return { text: parts.join('\n'), hits: total };
    }

    top.sort((a, b) => b.score - a.score || Number(b.o.ts) - Number(a.o.ts));
    const picked = top.slice(0, limit);
    const head = `命中 ${total} 条${scopeNote}（老群 ${perGroup['764000034'] ?? 0} · 新群 ${perGroup['1060000001'] ?? 0}${perGroup.recent ? ` · 近期 ${perGroup.recent}` : ''}）`
        + `${hasWin ? ` · 本窗共 ${timeOnlyTotal} 条` : ''}`
        + `${capped ? ' · 命中过多，仅对最近 ' + SCAN_CAP + ' 条排序' : ''}`
        + ` · 理解：${understand}${loose ? '（已放宽为任一关键词）' : ''}，按相关度展示前 ${picked.length}（上限 ${MAX_LIMIT}）：`;
    const lines = picked.map(({ o, viaRef }) => {
        const u = byUid.get(o.u) || {};
        const nick = o.nick || u.nick || String(o.u || '').slice(-8);
        const g = GROUP_LABEL[o.gid] || o.gid;
        const mix = o.mixed ? '⚠️内容混合(归属不可信) ' : '';
        const fwdNote = Array.isArray(o.fwd) && o.fwd.length
            ? ' [转发·' + o.fwd.length + '条·名字可查: ' + [...new Set(o.fwd.map((x) => x.s).filter(Boolean))].slice(0, 6).join('/') + ']'
            : '';
        return `[${fmtTs(o.ts)}][${g}] ${nick}${u.qq ? `(${u.qq})` : ''}：${mix}${clip(o.a, parsed)}${fwdNote}${viaRef ? '（关键词在引用里）' : ''}`;
    });
    const ctx = withContext ? contextLines(parsed, picked, byUid) : [];
    const tail = ctx.length ? ['——相关（九向）——', ...ctx] : [];
    logSearch({ q, who, from, to, hits: total, capped, loose, withContext, ctx: ctx.length, ms: Date.now() - t0, scope: curScope.openid ? 'group' : curScope.why });
    const out = [head, ...lines, ...tail].join('\n');
    const budgetN = Number(process.env.QQBOT_OUT_BUDGET);
    const maxChars = Number.isFinite(budgetN) && budgetN > 0 ? Math.floor(budgetN) : 6000;
    const finalRes = { text: budgetText(out, { maxChars }).text, hits: total };
    try {
        if (SEARCH_CACHE.size > SEARCH_CACHE_MAX) SEARCH_CACHE.clear();
        SEARCH_CACHE.set(cacheKey, { at: Date.now(), value: finalRes });
    } catch {  }
    return finalRes;
}

async function statsText() {
    let n = 0;
    const per = { '764000034': 0, '1060000001': 0 };
    let first = Infinity, last = 0;
    await new Promise((resolve, reject) => {
        const stream = createReadStream(HIST_FILE(), { encoding: 'utf8' });
        let buf = '';
        const onLine = (line) => {
            if (!line) return;
            let o;
            try { o = JSON.parse(line); } catch { return; }
            n += 1;
            per[o.gid] = (per[o.gid] ?? 0) + 1;
            const ts = Number(o.ts);
            if (ts < first) first = ts;
            if (ts > last) last = ts;
        };
        stream.on('data', (c) => {
            buf += c;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
        });
        stream.on('end', () => { if (buf) onLine(buf); resolve(); });
        stream.on('error', reject);
    });
    let an = 0, aFirst = Infinity, aLast = 0;
    try {
        for (const o of attendRows()) {
            if (o.scope !== 'group') continue;
            const ts = Math.floor(Date.parse(o.t) / 1000);
            if (!Number.isFinite(ts)) continue;
            an += 1;
            if (ts < aFirst) aFirst = ts;
            if (ts > aLast) aLast = ts;
        }
    } catch {  }
    return `两群历史共 ${n} 条：老群 ${per['764000034']}（764000034）· 新群 ${per['1060000001']}（1060000001），`
        + `覆盖 ${fmtTs(first)} ~ ${fmtTs(last)}（UTC+8）。\n`
        + (an ? `另有「近期」${an} 条（bot 在场时自己记的群消息），覆盖 ${fmtTs(aFirst)} ~ ${fmtTs(aLast)} —— 两个源都会查。\n` : '')
        + '查法：关键词 / 发言人 / 日期任给一个（可叠加）；**整句直接传也行**（会自己剥疑问词、认「去年5.1」「今天12点」这种时间，小时级取该整点起 60 分钟）。';
}


const DESCRIPTION = 'Full chat-history search over BOTH Alice groups (old 764000034 + new 1060000001, '
    + 'static QQ export 430,545 msgs (2023-05 ~ 2026-10-18) + live attendance log (since 2026-10, bot-online only; grows daily), local read-only). Use when asked "谁说过X / 以前群里聊过X / 老群里有没有X / X 是哪天说的 / 发了多少条X / 哪天最热闹". '
    + '**q 可以直接传整句**（「最近谁在打深渊」「去年的5.1在干什么」都行）：会自动剥疑问词、认中文时间、扩同义词（紫卡=裂罅=riven，母牛=Hildryn）。'
    + '**时间支持小时级**：「今天12点」「昨天23点」「中午12点」「下午3点」「凌晨2点半」「12:30」⇒ 取该整点起 60 分钟窗（点半/12:30 从 30 分起 60 分钟）；「今天/昨天/前天」按日。'
    + '空格分隔 = 组间 AND；组内同义 OR。严格 0 条时会告诉放宽能得多少，按提示加 loose:true 重试，别自己换词瞎试。'
    + '**要一次拿全用 withContext:true**：同一条回包里带上「发言人是谁、我对这事的观点、家里记过什么」（四向连通）。 '
    + 'Params: q, who (nick/QQ/叫法), from/to (YYYY-MM-DD), group (老群|新群|全部), limit (default 15, max 180), '
    + 'mode ("list"|"count"，count = 只报总数不列原文), groupBy ("group"|"day"|"person"，给聚合 Top12，回答"多少条/哪天/谁"必用), loose (boolean). '
    + '**群聊回合永远只查当前这个群**（2026-10-22 主人更正：档案跨群、**聊天记录不跨群** —— 传 group:"全部" 也不放开；问别群的事就直说查不到）。';

export function registerHistoryTool(ctx, logger, env = {}) {
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_history_search 工具未注册');
        return;
    }
    tools.register({
        name: HISTORY_TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
            type: 'object',
            properties: {
                q: { type: 'string', description: '关键词或整句（自动剥疑问词/认时间/扩同义；支持「今天12点」「中午12点」「12:30」这种小时级时间）；空格分隔 = 组间 AND' },
                who: { type: 'string', description: '可选：发言人（昵称/QQ号/群里叫法）' },
                from: { type: 'string', description: '可选：起始日 YYYY-MM-DD（UTC+8，含当日）' },
                to: { type: 'string', description: '可选：结束日 YYYY-MM-DD（含当日）' },
                group: { type: 'string', enum: ['全部', '老群', '新群'], description: '可选：查哪个群；**群聊回合永远只查当前群（传「全部」也不放开：聊天记录不跨群）**，仅私聊里按此参数查' },
                limit: { type: 'number', description: '最多返回几条（默认 15，上限 180）' },
                mode: { type: 'string', enum: ['list', 'count'], description: '可选：count = 只报命中总数（问「多少条」用这个）' },
                groupBy: { type: 'string', enum: ['group', 'day', 'person'], description: '可选：聚合 Top12（问「哪天/谁最多」用这个）' },
                loose: { type: 'boolean', description: '可选：true = 任一关键词命中即可（严格 0 条时按提示用）' },
                withContext: { type: 'boolean', description: '可选：true = 额外带「这句话谁说的（成员档）、我对这事什么观点、家里记过什么」—— 问某人/问看法时用' },
            },
            additionalProperties: false,
        },
        output: {
            schema: { type: 'object', properties: { text: { type: 'string' } } },
            render: (_args, value) => [{ type: 'text', text: value.text }],
        },
        async execute(args, exec) {
            const r = await searchHistory(args || {});
            logger.info(`qqbot_history_search: q=${JSON.stringify(args?.q ?? '')} who=${JSON.stringify(args?.who ?? '')} loose=${args?.loose === true} → ${r.hits} 条`);
            let out = { text: r.text };
            try {
                const p = await applyToolPolicy({ toolName: HISTORY_TOOL_NAME, raw: out, exec, env, logger });
                if (p && typeof p.text === 'string') out = { text: p.text };
            } catch {  }
            return out;
        },
    });
    logger.info('im-qqbot: qqbot_history_search 工具已注册');
}
