import { readFileSync, existsSync } from 'node:fs';

const MEMBERS = 'D:/qqbot-data/QQ群数据/成员.json';
const ATTEND = 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const MAX = () => {
    const n = Number(process.env.QQBOT_MENTION_MAX ?? 2);
    return Number.isFinite(n) && n >= 0 ? n : 2;
};

let cache = null;         

const NAME_TAIL = '\\s，。！？、,.!?：；:;（）()【】\\[\\]「」『』《》〈〉～~…—“”‘’"\'<>';
const TAIL_RE = new RegExp('[' + NAME_TAIL + ']');

export function mentionTagMode(env = process.env) {
    const mode = String(env.QQBOT_MENTION ?? 'strip').trim().toLowerCase();
    if (mode === 'strip' || mode === '0') return 'strip';
    return String(env.QQBOT_MENTION_MARKUP ?? '0').trim() === '1' ? 'markup' : 'plain';
}

export function mentionLedgerFields(content) {
    const ids = new Set();
    const re = /<qqbot-at-user\s+id\s*=\s*"([A-Fa-f0-9]{16,})"\s*\/?\s*>/gi;
    const s = String(content ?? '');
    let m;
    while ((m = re.exec(s)) !== null) ids.add(m[1].toUpperCase());
    return { at: ids.size, tagMode: mentionTagMode() };
}

function nameOfId(id) {
    const want = String(id || '').toUpperCase();
    for (const [name, oid] of nameMap()) {
        if (String(oid || '').toUpperCase() === want) return name;
    }
    return '';
}

function safeName(name, id) {
    const t = String(name || '').trim();
    const core = t.replace(/[\p{Extended_Pictographic}\p{S}\p{M}\p{P}\s]/gu, '');
    if (core.length >= 1) return t;
    const tail = String(id || '').replace(/[^A-Za-z0-9]/g, '').slice(-4);
    return '群友' + (tail || '????');
}

function stripMentions(src, names) {
    let out = String(src ?? '')
        .replace(/<qqbot-at-user[^>]*>/gi, '@')
        .replace(/<@!?[A-Fa-f0-9]{16,}>?/g, '@');
    for (const name of names) {
        const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp('@' + esc + '(?=$|[' + NAME_TAIL + '])', 'g'), '@');
    }
    return out
        .replace(/@\s*@/g, '@')          
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[ \t]+/gm, '')
        .trim();
}

function buildMap() {
    const map = new Map();
    try {
        const j = JSON.parse(readFileSync(MEMBERS, 'utf8'));
        for (const [openid, m] of Object.entries(j.members || {})) {
            if (!/^[A-Fa-f0-9]{16,}$/.test(openid)) continue;
            for (const k of [m.call, m.nick]) {
                const s = String(k ?? '').trim();
                if (s.length >= 1) map.set(s, openid);
            }
            if (m.qq) map.set(String(m.qq), openid);
        }
    } catch {  }
    try {
        const lines = readFileSync(ATTEND, 'utf8').split('\n').filter(Boolean).slice(-800);
        for (const line of lines) {
            let o;
            try { o = JSON.parse(line); } catch { continue; }
            const nick = String(o.nick ?? '').trim();
            const sid = String(o.senderId ?? '');
            if (nick && /^[A-Fa-f0-9]{16,}$/.test(sid) && !map.has(nick)) map.set(nick, sid);
        }
    } catch {  }
    try {
        const core = (s) => String(s ?? '').replace(/^[^\p{L}]+/u, '').replace(/[^\p{L}]+$/u, '').trim();
        const extra = new Map();
        for (const [k, v] of map) {
            const c = core(k);
            if (!c || c === k || c.length < 2) continue;
            if (!extra.has(c)) extra.set(c, new Set());
            extra.get(c).add(v);
        }
        for (const [c, set] of extra) if (set.size === 1 && !map.has(c)) map.set(c, [...set][0]);
    } catch {  }
    return map;
}

function nameMap() {
    const now = Date.now();
    if (cache && now - cache.at < 10 * 60 * 1000) return cache.map;
    const map = buildMap();
    cache = { at: now, map };
    return map;
}

export function lookupNameId(name) {
    const s = String(name ?? '').trim();
    if (!s) return null;
    try {
        const id = nameMap().get(s);
        return id ? String(id) : null;
    } catch { return null; }
}

export function resolveMentions(text) {
    let src = String(text ?? '');
    src = src.replace(/<\/?@([^>\n]{1,64})>/g, (all, label, off, whole) => {
        const s = String(label).trim();
        if (/^[A-Fa-f0-9]{16,}$/.test(s)) return all;
        const next = String(whole || '')[off + all.length] || '';
        const separated = !next || TAIL_RE.test(next);
        return '@' + s + (separated ? '' : ' ');
    });
    const tagMode = mentionTagMode();
    if (tagMode === 'strip') {
        const nm = [...nameMap().keys()].sort((a, b) => b.length - a.length);
        return { text: stripMentions(src, nm), ids: [], names: 0 };
    }
    const BOT_ID = String(process.env.QQBOT_BOT_OPENID || 'FAKE0000000000000000000000000002').toUpperCase();
    const TAG_MODE = tagMode === 'markup';
    const asPlain = (id) => {
        if (String(id).toUpperCase() === BOT_ID) return '';
        const n = nameOfId(id);
        return n ? '@' + safeName(n, id) : '';
    };
    if (tagMode !== 'markup') {
        src = src.replace(/<qqbot-at-user\s+id="([A-Fa-f0-9]{16,})"\s*\/?\s*>/gi, (all, id) => asPlain(id));
        src = src.replace(/<@!?([A-Fa-f0-9]{16,})>?/g, (all, id) => asPlain(id));
    }
    if (!src.includes('@')) return { text: src, ids: [], names: 0 };
    const normIds = [];
    src = src.replace(/<@!?([A-Fa-f0-9]{16,})>?/g, (all, id) => {
        if (String(id).toUpperCase() === BOT_ID) return '';
        if (normIds.length >= MAX()) return all;
        normIds.push(String(id));
        return '<qqbot-at-user id="' + id + '" />';
    });
    if (!src.includes('@')) return { text: src, ids: normIds, names: normIds.length };
    const map = nameMap();
    if (map.size === 0) return { text: src, ids: normIds, names: normIds.length };
    src = src.replace(/@[^\p{L}\p{N}]{1,3}(?=[\p{L}])/gu, '@');
    const names = [...map.keys()].sort((a, b) => b.length - a.length);
    const ids = [...normIds];
    const used = [];
    let out = src;
    for (const name of names) {
        if (ids.length >= MAX()) break;
        const needle = '@' + name;
        let idx = out.indexOf(needle);
        while (idx >= 0) {
            const end = idx + needle.length;
            const nextCh = out[end];
            const overlap = used.some(([a, b]) => idx < b && end > a);
            if (!overlap && (nextCh === undefined || TAIL_RE.test(nextCh))) {
                const openid = map.get(name);
                used.push([idx, end]);
                out = out.slice(0, idx) + (TAG_MODE ? '<qqbot-at-user id="' + openid + '" />' : '@' + safeName(name, openid)) + out.slice(end);
                ids.push(openid);
                break;
            }
            idx = out.indexOf(needle, idx + 1);
        }
    }
    return { text: out, ids, names: ids.length };
}
