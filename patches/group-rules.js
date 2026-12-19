import { existsSync, readFileSync, statSync } from 'node:fs';
import { groupQqFor } from './group-name.js';

export const HOME_GROUP_QQ = '1060000001';
export const HOME_GROUP_OPENID = 'FAKE0000000000000000000000000004';

export const RULE_TEXT = '〔群规〕这游戏只说「星际战甲 / Warframe / 沃肥」，别起新名；ID 一律不说，被问就「不太方便说」。';

const FILE = () => process.env.QQBOT_GROUP_RULE_FILE || 'D:/qqbot-data/QQ群数据/群规-黑暗森林.json';

let cache = { key: '', map: null };

function load() {
    const p = FILE();
    let mt = 0;
    try { mt = existsSync(p) ? statSync(p).mtimeMs : 0; } catch { mt = 0; }
    const key = `${p}|${mt}`;
    if (cache.key === key) return cache.map;
    let map = null;
    try {
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (j && typeof j === 'object' && j.groups && typeof j.groups === 'object') map = j;
    } catch { map = null; }
    cache = { key, map };
    return map;
}

export function normRule(v) {
    return String(v ?? '').trim().toLowerCase() === 'exempt' ? 'exempt' : 'guard';
}

export function isHomeGroup(id) {
    const k = String(id ?? '').trim();
    if (!k) return false;
    if (k === HOME_GROUP_OPENID || k === HOME_GROUP_QQ) return true;
    try {
        return groupQqFor(k) === HOME_GROUP_QQ;
    } catch {
        return false;
    }
}

export function ruleFor(id) {
    const k = String(id ?? '').trim();
    if (!k) return 'guard';
    if (isHomeGroup(k)) return 'exempt';
    const m = load();
    if (!m) return 'guard';                       
    const g = m.groups || {};
    if (g[k]) return normRule(g[k].rule);
    let qq = '';
    try { qq = groupQqFor(k) || ''; } catch { qq = ''; }
    if (qq && g[qq]) return normRule(g[qq].rule);
    for (const v of Object.values(g)) {
        if (v && String(v.qq ?? '').trim() === k) return normRule(v.rule);
    }
    return normRule(m['未登记的群'] ?? 'guard');
}

export function groupRuleLine({ scope = '', peerId = '', isOwner = false } = {}) {
    if (process.env.QQBOT_GROUP_RULE === '0') return '';
    if (scope === 'group') {
        if (ruleFor(peerId) === 'exempt') return '';
        return RULE_TEXT + '\n';
    }
    if (scope === 'c2c') {
        if (isOwner) return '';                 
        return RULE_TEXT + '\n';
    }
    return '';
}

export function _reset() { cache = { key: '', map: null }; }
