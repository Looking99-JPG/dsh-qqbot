import { readFileSync, existsSync, statSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FILE = () => process.env.QQBOT_GROUP_FEATURES_FILE || 'D:/qqbot-data/QQ群数据/群功能开关.json';
const ROSTER = () => process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
const NAMES = () => join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'group-names.json');
const LOG = () => join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'group-features.log');

let cache = { key: '', map: null };
let aliasCache = { key: '', map: null };

function loadSwitch() {
  const p = FILE();
  let mt = 0;
  try { mt = existsSync(p) ? statSync(p).mtimeMs : 0; } catch { mt = 0; }
  const key = `${p}|${mt}`;
  if (cache.key === key) return cache.map;
  let map = null;
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (j && typeof j === 'object' && j['群'] && typeof j['群'] === 'object') map = j;
  } catch { map = null; }
  cache = { key, map };
  return map;
}

function loadAliases() {
  const rp = ROSTER(); const np = NAMES();
  let mt1 = 0; let mt2 = 0;
  try { mt1 = existsSync(rp) ? statSync(rp).mtimeMs : 0; } catch { mt1 = 0; }
  try { mt2 = existsSync(np) ? statSync(np).mtimeMs : 0; } catch { mt2 = 0; }
  const key = `${rp}|${mt1}|${np}|${mt2}`;
  if (aliasCache.key === key) return aliasCache.map;
  const edges = new Map();               
  const link = (a, b) => {
    if (!a || !b) return;
    if (!edges.has(a)) edges.set(a, new Set());
    if (!edges.has(b)) edges.set(b, new Set());
    edges.get(a).add(b); edges.get(b).add(a);
  };
  try {
    const j = JSON.parse(readFileSync(rp, 'utf8'));
    const g = j && j.group;
    if (g && typeof g === 'object') link(String(g.openid || ''), String(g.qq || ''));
  } catch {  }
  try {
    const m = JSON.parse(readFileSync(np, 'utf8'));
    for (const [k, v] of Object.entries(m || {})) {
      if (/^\d+$/.test(k)) link(k, String(v));            
      else link(k, String(v));                            
    }
  } catch {  }
  aliasCache = { key, map: edges };
  return edges;
}

export function aliasesOf(id) {
  const k = String(id ?? '').trim();
  if (!k) return [];
  const edges = loadAliases();
  const out = new Set([k]);
  const q = [k];
  for (let depth = 0; depth < 3 && q.length; depth += 1) {
    const cur = q.shift();
    for (const n of edges.get(cur) ?? []) if (!out.has(n)) { out.add(n); q.push(n); }
  }
  return [...out];
}

export function featureOn(feature, peerId) {
  try {
    const m = loadSwitch();
    if (!m) return true;
    const g = m['群'] || {};
    for (const id of aliasesOf(peerId)) {
      const v = g[id];
      if (v && Object.prototype.hasOwnProperty.call(v, feature)) return v[feature] !== false;
    }
    const d = m['未登记的群'];
    if (d && Object.prototype.hasOwnProperty.call(d, feature)) return d[feature] !== false;
    return true;
  } catch { return true; }
}

export function gamesOnFor(peerId) {
  return featureOn('games', peerId);
}

export function featureValue(feature, peerId, dflt = false) {
  try {
    const m = loadSwitch();
    if (!m) return dflt;
    const g = m['群'] || {};
    for (const id of aliasesOf(peerId)) {
      const v = g[id];
      if (v && Object.prototype.hasOwnProperty.call(v, feature)) return v[feature] !== false;
    }
    const d = m['未登记的群'];
    if (d && Object.prototype.hasOwnProperty.call(d, feature)) return d[feature] !== false;
    return dflt;
  } catch { return dflt; }
}

export function _reset() { cache = { key: '', map: null }; aliasCache = { key: '', map: null }; }
