import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { memberOf, tierOf } from './profile-inject.js';
import { BOT } from './persona.js';

const TTL_MS = 30 * 86400000;

const FILE = () => process.env.QQBOT_CALLEDBY_FILE || join(homedir(), '.dsh-qqbot', 'called-by.json');

export function selfNames() {
    const raw = String(process.env.QQBOT_SELF_NAMES || [BOT.name, '鲸鱼', BOT.nickname, BOT.self].join(',')).trim();
    return raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
}

let cache = null;   

function loadAll() {
    const p = FILE();
    let key = '';
    try {
        const st = existsSync(p) ? readFileSync(p, 'utf8') : '';
        key = p + '|' + st.length + '|' + (st.slice(0, 1));
        if (cache && cache.key === key) return cache.map;
        const j = st ? JSON.parse(st) : {};
        const map = (j && typeof j === 'object' && j.byId && typeof j.byId === 'object') ? j : { byId: {} };
        cache = { key, map };
        return map;
    } catch {
        return { byId: {} };            
    }
}

function saveAll(map) {
    const p = FILE();
    try {
        mkdirSync(dirname(p), { recursive: true });
        const tmp = p + '.tmp-' + process.pid;
        writeFileSync(tmp, JSON.stringify(map), 'utf8');
        renameSync(tmp, p);              
        cache = null;
    } catch {  }
}

export function noteCalledBy(senderId, text, { now = Date.now() } = {}) {
    try {
        const id = String(senderId ?? '');
        const t = String(text ?? '');
        if (!id || !t.trim()) return '';
        const names = selfNames();
        let hit = '';
        for (const n of names) {
            if (!n) continue;
            if (t.includes(n)) { hit = n; break; }
        }
        if (!hit) return '';
        const map = loadAll();
        const rec = map.byId[id];
        if (rec && rec.id === hit) { rec.at = now; return hit; }
        map.byId[id] = { id: hit, at: now };
        const keys = Object.keys(map.byId);
        if (keys.length > 400) {
            keys.sort((a, b) => (map.byId[a]?.at ?? 0) - (map.byId[b]?.at ?? 0));
            for (const k of keys.slice(0, keys.length - 400)) delete map.byId[k];
        }
        saveAll(map);
        return hit;
    } catch { return ''; }
}

export function calledByOf(senderId, now = Date.now()) {
    try {
        const rec = loadAll().byId[String(senderId ?? '')];
        if (!rec || !rec.id) return '';
        const at = Number(rec.at) || 0;
        if (!at || now - at > TTL_MS) return '';
        return String(rec.id);
    } catch { return ''; }
}

export function anchorLine(senderId, { gid = '', now = Date.now() } = {}) {
    if (String(process.env.QQBOT_PROFILE_INJECT ?? '1') === '0') return '';
    if (String(process.env.QQBOT_PEER_ANCHOR ?? '1') === '0') return '';
    try {
        const id = String(senderId ?? '');
        if (!id) return '';
        const m = memberOf(id);
        if (!m) return '';                       
        if (m.isBot || m.kind === 'bot') return '';
        const call = (m.call && m.call !== '待确认') ? String(m.call) : '';
        const nick = String(m.nick ?? '').trim();
        const name = call || nick;
        if (!name) return '';
        const rel = m.relation ? `（${m.relation}）` : '';
        const tier = tierOf(id, now);
        const how = calledByOf(id, now);
        return `〔谁〕${name}${rel}｜${tier}${how ? `｜他叫我${how}` : ''}\n`;
    } catch { return ''; }
}

export function _resetAnchorCache() { cache = null; }
