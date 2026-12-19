import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export function ledgerFile() {
    return process.env.QQBOT_MEMORY_FILE || join(homedir(), '.dsh-qqbot', 'memory.jsonl');
}

export function ledgerEnabled() {
    return String(process.env.QQBOT_EVENT_LEDGER ?? '').trim() !== '0';
}

const TOPIC_ZH = {
    exam: '考试/面试',
    overtime: '加班/熬夜',
    move: '搬家/租房',
    sick: '生病/不舒服',
    travel: '出差/旅行',
    emo: '情绪不好',
};

export function bjDate(ms) {
    try {
        return new Date(Number(ms) + 8 * 3600_000).toISOString().slice(0, 10);
    } catch {
        return '';
    }
}

const JUNK_RE = /^\s*(〔系统|〔群档|〔职分|〔今天|〔今日|〔作用域|群里最近|\[Chat history|\[Current message|本鲸|她\s*\(|上次留下的交接)/;

const SUSPECT_RE = [/[谁哪][^。！!？?]{0,8}[啊呢嘛呀吧][^。！!？?]{0,4}$/, /[？?]$/];
const THIRD_PARTY_RE = /(他|她|刘姐|老板|同事|同学|朋友|队友|别人|人家)[^。！!？?]{0,6}(走了|离职|辞职|分手|跑了|不干了)/;
export function isSuspect(quote) {
  const q = String(quote || '').trim();
  if (!q) return false;
  if (THIRD_PARTY_RE.test(q)) return true;
  return SUSPECT_RE.some((re) => re.test(q));
}

const PRIVATE_MATTER_RE = /(加班|熬夜|上到|上班|找了个|找班|工时|生病|发烧|住院|结婚|婚礼|离婚|分手|怀孕|体检|工资|辞职|离职|考试|面试)/;
const ROSTER = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
let __names = { at: 0, list: [] };
function rosterNames() {
    try {
        const mt = existsSync(ROSTER) ? statSync(ROSTER).mtimeMs : 0;
        if (__names.at === mt) return __names.list;
        const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
        const list = [];
        for (const v of Object.values(j.members || {})) {
            for (const k of [v.call, v.nick]) {
                const n = String(k || '').trim();
                if (n.length >= 2 && n.length <= 12) list.push(n);
            }
        }
        __names = { at: mt, list };
        return list;
    } catch { return []; }
}
const NAME_LIKE_RE = /(^|[\s，。、])([\u4e00-\u9fa5]{2,3})(最近|这两天|昨天|今天|刚才|刚|在|又|已经)?(找了|找|上班|加班|生病|发烧|住院|结婚|婚礼|离婚|分手|怀孕|体检|辞职|离职|考试|面试|搬)/;
const UNNAMED_ORDER = [
    ['我朋友', '未具名:朋友'], ['朋友', '未具名:朋友'], ['舍友', '未具名:舍友'], ['室友', '未具名:室友'],
    ['同事', '未具名:同事'], ['同学', '未具名:同学'], ['老板', '未具名:老板'], ['领导', '未具名:领导'],
    ['我妈', '未具名:妈'], ['我爸', '未具名:爸'], ['她', '未具名:她'], ['他', '未具名:他'],
];

let __aliasIdx = { at: 0, map: new Map() };
function aliasIndex() {
    try {
        const mt = existsSync(ROSTER) ? statSync(ROSTER).mtimeMs : 0;
        if (__aliasIdx.at === mt && __aliasIdx.map.size) return __aliasIdx.map;
        const j = JSON.parse(readFileSync(ROSTER, 'utf8'));
        const map = new Map();
        for (const [id, v] of Object.entries(j.members || {})) {
            const names = [v.nick, v.call, v.gameId];
            const aka = v.aka;
            if (typeof aka === 'string') names.push(aka);
            else if (Array.isArray(aka)) names.push(...aka);
            for (const n of names) {
                const s = String(n || '').trim();
                if (s.length >= 2 && s.length <= 24) { if (!map.has(s)) map.set(s, id); }
            }
        }
        __aliasIdx = { at: mt, map };
        return map;
    } catch { return new Map(); }
}

export function resolveAlias(name = '') {
    const raw = String(name || '').trim();
    if (!raw) return { canonical: '', aboutRaw: '', aliasHit: false, aliasUnknown: false };
    const hit = aliasIndex().get(raw);
    if (hit) return { canonical: hit, aboutRaw: raw, aliasHit: true, aliasUnknown: false };
    return { canonical: '', aboutRaw: raw, aliasHit: false, aliasUnknown: true };
}
export function classifyAbout(quote = '', { speakerId = '', names = null } = {}) {
    const t = String(quote || '');
    const list = Array.isArray(names) ? names : rosterNames();
    for (const n of list) {
        const s = String(n || '').trim();
        if (s.length < 2) continue;
        if (t.includes(s)) return { about: s, aboutRaw: s, attrib: '转述' };
    }
    const nm = NAME_LIKE_RE.exec(t);
    if (nm && nm[2] && !/^(我|你|他|她|它|我们|你们|他们|朋友|舍友|同事|同学)/.test(nm[2])) return { about: nm[2], aboutRaw: nm[2], attrib: '转述' };
    for (const k of aliasIndex().keys()) {
        if (k.length >= 2 && t.includes(k)) return { about: k, aboutRaw: k, attrib: '转述' };
    }
    for (const [w, label] of UNNAMED_ORDER) {
        if (t.includes(w)) return { about: label, aboutRaw: w, attrib: '转述' };
    }
    if (/^\s*(我|咱|本鲸)/.test(t)) return { about: String(speakerId || ''), aboutRaw: '', attrib: 'self' };
    if (/(大家|群里|群友|我们群|今天群里|各位)/.test(t)) return { about: '', aboutRaw: '', attrib: '群事件' };
    return { about: String(speakerId || ''), aboutRaw: '', attrib: 'self' };
}

export function buildEventRow({ topic = '', nick = '', senderId = '', peerId = '', quote = '', saidMs = Date.now(), scope = 'group', ctx = [], about = null, attrib = null, names = [] } = {}) {
    const d = bjDate(saidMs);
    const name = String(nick || '群友').trim().slice(0, 24);
    const q = String(quote || '').trim().slice(0, 80);
    if (!d || !q || JUNK_RE.test(q)) return null;
    const label = TOPIC_ZH[topic] || topic || '某件事';
    const att = (about !== null && attrib !== null)
        ? { about: String(about), attrib: String(attrib) }
        : classifyAbout(q, { speakerId: String(senderId || ''), names: (Array.isArray(names) && names.length ? names : null) });
    return {
        id: `ev-${senderId || 'x'}-${topic || 't'}-${d}`.slice(0, 60),
        ts: new Date(Date.now()).toISOString(),
        kind: 'episodic',
        who: String(senderId || ''),
        about: att.attrib === '转述' ? (resolveAlias(att.aboutRaw || att.about).canonical || String(att.about || '')) : att.about,
        aboutRaw: String(att.aboutRaw || att.about || ''),
        aliasHit: att.attrib === '转述' && resolveAlias(att.aboutRaw || att.about).aliasHit,
        aliasUnknown: att.attrib === '转述' && resolveAlias(att.aboutRaw || att.about).aliasUnknown,
        attrib: att.attrib,
        peerId: String(peerId || ''),
        scope,
        text: att.attrib === '转述'
            ? `${name}（${d}）转述：「${q}」`
            : `${name}（${d}）${label}：「${q}」`,
        ev: [{ date: d, quote: q, by: String(senderId || ''), about: att.about, aboutRaw: att.aboutRaw, attrib: att.attrib }],
        imp: 4,
        str: 0.6,
        lastHit: null,
        hits: 0,
        validFrom: new Date(Number(saidMs)).toISOString(),
        validTo: null,
        ctx: Array.isArray(ctx) ? ctx.slice(0, 2).map((x) => String(x).slice(0, 60)) : [],
        suspect: isSuspect(quote),
        src: 'callback-rule',
    };
}

let cache = { key: '', ids: null };

function existingIds() {
    const f = ledgerFile();
    let mt = 0;
    try { mt = existsSync(f) ? statSync(f).mtimeMs : 0; } catch { mt = 0; }
    const key = `${f}|${mt}`;
    if (cache.key === key && cache.ids) return cache.ids;
    const ids = new Set();
    try {
        for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
            if (!line.trim()) continue;
            try { const r = JSON.parse(line); if (r?.id) ids.add(String(r.id)); } catch {  }
        }
    } catch {  }
    cache = { key, ids };
    return ids;
}

export function recordEvent(payload = {}) {
    if (!ledgerEnabled()) return 'skip';
    const row = buildEventRow(payload);
    if (!row) return 'skip';
    try {
        if (existingIds().has(row.id)) return 'dup';
        appendFileSync(ledgerFile(), JSON.stringify(row) + '\n', 'utf8');
        existingIds().add(row.id);
        cache.key = '';                       
        return 'added';
    } catch {
        return 'skip';
    }
}

export function recordEvents(list = []) {
    let added = 0;
    for (const c of list) if (recordEvent(c) === 'added') added += 1;
    return added;
}

export function _reset() { cache = { key: '', ids: null }; }
