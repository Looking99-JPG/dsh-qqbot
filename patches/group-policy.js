import { existsSync, readFileSync, statSync } from 'node:fs';

export const DEFAULT_FILE = 'D:/qqbot-data/QQ群数据/群策略.json';
export const HISTORY_MIN = 5;
export const HISTORY_MAX = 100;
export const ALLOWED_KEYS = Object.freeze(['requireMention', 'ignoreOtherMentions', 'historyLimit']);
const WARN_CAP = 500;

const filePath = () => String(process.env.QQBOT_GROUP_POLICY_FILE || DEFAULT_FILE);

let cache = { key: '', map: null, reason: '' };
const warned = new Set();

function warnOnce(log, key, msg) {
    try {
        if (warned.has(key)) return;
        if (warned.size >= WARN_CAP) return;
        warned.add(key);
        const w = log && (log.warn || log.info);
        if (typeof w === 'function') w.call(log, msg);
    } catch {  }
}

function debugLine(log, msg) {
    try { if (log && typeof log.debug === 'function') log.debug(msg); } catch {  }
}

function load(log) {
    const p = filePath();
    let mt = 0;
    let size = -1;
    let exists = false;
    try {
        exists = existsSync(p);
        if (exists) {
            const st = statSync(p);
            mt = st.mtimeMs;
            size = st.size;
        }
    } catch {
        exists = false;
        mt = 0;
        size = -1;
    }
    const key = `${p}|${mt}|${size}`;
    if (cache.key === key) {
        if (!cache.map && cache.reason) {
            warnOnce(log, 'fail|' + key, `[group-policy] 配置不可用（${cache.reason}）⇒ 全部按默认行为（fail-closed）：${p}`);
        }
        return cache.map;
    }

    let map = null;
    let reason = '';
    if (!exists) {
        reason = '文件不存在';
    } else {
        try {
            const j = JSON.parse(readFileSync(p, 'utf8'));
            if (!j || typeof j !== 'object' || Array.isArray(j)) reason = '顶层不是对象';
            else map = j;
        } catch (e) {
            reason = '坏 JSON：' + (e && e.message ? e.message : String(e));
        }
    }
    cache = { key, map, reason };
    if (!map) {
        warnOnce(log, 'fail|' + key, `[group-policy] 配置不可用（${reason}）⇒ 全部按默认行为（fail-closed）：${p}`);
    }
    return map;
}

function normalizeOne(entry, gid, log) {
    const out = {};
    if (entry === undefined) return out;                       
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        warnOnce(log, `entry|${gid}`, `[group-policy] 丢弃群 ${gid} 的条目：应为对象，实为 ${Array.isArray(entry) ? 'array' : typeof entry}`);
        return out;
    }
    for (const [k, v] of Object.entries(entry)) {
        if (k.startsWith('_')) continue;                       
        if (k === 'requireMention' || k === 'ignoreOtherMentions') {
            if (typeof v === 'boolean') out[k] = v;
            else warnOnce(log, `bad|${gid}|${k}`, `[group-policy] 丢弃 group=${gid} key=${k}：只认 boolean，实为 ${JSON.stringify(v)}`);
            continue;
        }
        if (k === 'historyLimit') {
            if (Number.isInteger(v) && v >= HISTORY_MIN && v <= HISTORY_MAX) out[k] = v;
            else warnOnce(log, `bad|${gid}|${k}`, `[group-policy] 丢弃 group=${gid} key=historyLimit：只认 ${HISTORY_MIN}~${HISTORY_MAX} 的整数，实为 ${JSON.stringify(v)}`);
            continue;
        }
        warnOnce(log, `unknown|${gid}|${k}`, `[group-policy] 丢弃未知键 group=${gid} key=${k}（合法键只有 ${ALLOWED_KEYS.join(' / ')}）`);
    }
    return out;
}

function lookup(map, gid) {
    if (Object.prototype.hasOwnProperty.call(map, gid)) return { id: gid, entry: map[gid] };
    const i = gid.lastIndexOf(':');
    if (i >= 0 && i < gid.length - 1) {
        const tail = gid.slice(i + 1);
        if (Object.prototype.hasOwnProperty.call(map, tail)) return { id: tail, entry: map[tail] };
    }
    return { id: '', entry: undefined };
}

export function groupPolicyFor(peerId, log) {
    try {
        if (String(process.env.QQBOT_GROUP_POLICY ?? '') === '0') return {};
        const gid = String(peerId ?? '').trim();
        if (!gid) return {};
        const map = load(log);
        if (!map) return {};
        const hit = lookup(map, gid);
        const wildcard = map['*'];
        const merged = {
            ...normalizeOne(wildcard, '*', log),
            ...normalizeOne(hit.entry, hit.id || gid, log),
        };
        if (Object.keys(merged).length === 0) {
            debugLine(log, `[group-policy] 群 ${gid} 未登记且无 "*" ⇒ 用默认行为`);
        }
        return merged;
    } catch {
        return {};                                             
    }
}

export function historyLimitFor(peerId, fallback, log) {
    try {
        const n = groupPolicyFor(peerId, log).historyLimit;
        return Number.isInteger(n) ? n : fallback;
    } catch {
        return fallback;
    }
}

export function groupPolicyInjector({ logger } = {}) {
    return async function groupPolicy(ctx, next) {
        try {
            const msg = ctx && ctx.message;
            if (msg && msg.kind === 'group') {
                const gid = String(msg.groupOpenid ?? '');
                if (gid) {
                    const log = (ctx && ctx.log) || logger || null;
                    const group = groupPolicyFor(gid, log);
                    if (Object.keys(group).length > 0) {
                        const prev = (ctx.state && ctx.state.policy && typeof ctx.state.policy === 'object') ? ctx.state.policy : {};
                        const prevGroup = (prev.group && typeof prev.group === 'object') ? prev.group : {};
                        ctx.state.policy = { ...prev, group: { ...prevGroup, ...group } };
                        debugLine(log, `[group-policy] group=${gid} 生效 → ${JSON.stringify(group)}`);
                    }
                }
            }
        } catch {  }
        return next();
    };
}

export function _reset() {
    cache = { key: '', map: null, reason: '' };
    warned.clear();
}

export function _state() {
    return { key: cache.key, ok: !!cache.map, reason: cache.reason, warned: warned.size, file: filePath() };
}
