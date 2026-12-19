import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isAggressive, BOT_NAME_RE, JOKE_RE, THIRD_PARTY_RE } from './affect-lexicon.js';

const HOUR = 3600000;
const DAY = 86400000;
const qqDir = () => process.env.QQBOT_QQ_DIR || 'D:/qqbot-data/QQ群数据';
export const conflictStorePath = () => process.env.QQBOT_CONFLICT_FILE || join(qqDir(), '冲突降噪.json');
export const conflictLogPath = () => process.env.QQBOT_CONFLICT_LOG || join(qqDir(), '冲突降噪日志.jsonl');
export const DEFAULTS = Object.freeze({
    decayPerHour: 6,
    suppression: 0.9,
    abuseSeverity: 40,
    semanticSeverity: 30,
    provokeSeverity: 24,
    illogicalSeverity: 20,
    maxHeat: 100,
    cooldownMs: 30 * 60000,
    coldMinHeat: 1,
    group: Object.freeze({ gain: 0.8, floor: 0.25, minActive: 3, activeWindowMs: 7 * DAY }),
});

function clamp(x, a, b) { const n = Number(x); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : a; }
function r3(x) { return Math.round((Number(x) || 0) * 1000) / 1000; }
function tail(id, n = 8) { return String(id ?? '').slice(-n); }
const envNum = (k, d) => { const v = Number(process.env[k]); return Number.isFinite(v) ? v : d; };

export function conflictEnabled() {
    return !/^(0|off|false|no)$/i.test(String(process.env.QQBOT_CONFLICT ?? '1').trim());
}

export function conflictParams() {
    const d = DEFAULTS;
    return {
        decayPerHour: Math.max(0, envNum('QQBOT_CONFLICT_DECAY_PER_HOUR', d.decayPerHour)),
        suppression: clamp(envNum('QQBOT_CONFLICT_SUPPRESSION', d.suppression), 0, 1),
        abuseSeverity: clamp(envNum('QQBOT_CONFLICT_ABUSE_SEVERITY', d.abuseSeverity), 0, d.maxHeat),
        semanticSeverity: clamp(envNum('QQBOT_CONFLICT_SEMANTIC_SEVERITY', d.semanticSeverity), 0, d.maxHeat),
        provokeSeverity: clamp(envNum('QQBOT_CONFLICT_PROVOKE_SEVERITY', d.provokeSeverity), 0, d.maxHeat),
        illogicalSeverity: clamp(envNum('QQBOT_CONFLICT_ILLOGICAL_SEVERITY', d.illogicalSeverity), 0, d.maxHeat),
        maxHeat: d.maxHeat,
        cooldownMs: Math.max(0, envNum('QQBOT_CONFLICT_COOLDOWN_MS', d.cooldownMs)),
        coldMinHeat: Math.max(0, envNum('QQBOT_CONFLICT_COLD_MIN_HEAT', d.coldMinHeat)),
        group: {
            gain: clamp(envNum('QQBOT_CONFLICT_GROUP_GAIN', d.group.gain), 0, 1),
            floor: clamp(envNum('QQBOT_CONFLICT_GROUP_FLOOR', d.group.floor), 0, 1),
            minActive: Math.max(1, Math.floor(envNum('QQBOT_CONFLICT_GROUP_MIN_ACTIVE', d.group.minActive))),
            activeWindowMs: Math.max(1, envNum('QQBOT_CONFLICT_GROUP_WINDOW_MS', d.group.activeWindowMs)),
        },
    };
}

function emptyDb() { return { version: 1, users: {}, groups: {} }; }
function normalizeDb(j) {
    if (!j || typeof j !== 'object' || Array.isArray(j)) return emptyDb();
    const users = j.users && typeof j.users === 'object' && !Array.isArray(j.users) ? j.users : {};
    const groups = j.groups && typeof j.groups === 'object' && !Array.isArray(j.groups) ? j.groups : {};
    return { version: 1, users, groups };
}
function loadDb() {
    try {
        const p = conflictStorePath();
        if (!existsSync(p)) return emptyDb();
        return normalizeDb(JSON.parse(readFileSync(p, 'utf8')));
    } catch { return emptyDb(); }
}
function saveDb(db) {
    try {
        const p = conflictStorePath();
        mkdirSync(dirname(p), { recursive: true });
        const tmp = p + '.tmp-' + process.pid;
        writeFileSync(tmp, JSON.stringify(db, null, 1), 'utf8');
        renameSync(tmp, p);
        return true;
    } catch { return false; }
}
function audit(row) {
    try {
        const p = conflictLogPath();
        mkdirSync(dirname(p), { recursive: true });
        appendFileSync(p, JSON.stringify({ t: new Date(row.at ?? Date.now()).toISOString(), ...row }) + '\n', 'utf8');
    } catch {  }
}

export function neutralState() {
    return { active: false, heat: 0, conflictWeight: 1, reason: '', lastSeen: 0, hits: 0, kind: '', cooldownUntil: 0 };
}

export function decayedHeat(rec, now = Date.now(), params = conflictParams()) {
    try {
        if (!rec) return 0;
        const heat = clamp(Number(rec.heat) || 0, 0, params.maxHeat);
        const anchor = Number.isFinite(Number(rec.lastSeen)) ? Number(rec.lastSeen) : (Number(rec.updatedAt) || Number(now));
        const hours = Math.max(0, (Number(now) - anchor) / HOUR);
        if (!Number.isFinite(hours)) return heat;
        return clamp(heat - hours * params.decayPerHour, 0, params.maxHeat);
    } catch { return 0; }
}

export function weightFromHeat(heat, params = conflictParams()) {
    const h = clamp(Number(heat) || 0, 0, params.maxHeat);
    return clamp(1 - params.suppression * (h / params.maxHeat), 0, 1);
}

export function conflictStateOf(senderId, opts = {}) {
    try {
        const { now = Date.now(), db = null, params = null } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled()) return neutralState();
        const id = String(senderId ?? '');
        if (!id) return neutralState();
        const d = db || loadDb();
        const rec = d.users[id];
        if (!rec || typeof rec !== 'object') return neutralState();
        const p = params || conflictParams();
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const heat = r3(decayedHeat(rec, nowMs, p));
        const threshold = Math.max(1e-9, p.coldMinHeat);
        if (!(heat >= threshold)) {
            return { ...neutralState(), lastSeen: Number(rec.lastSeen) || 0, reason: String(rec.reason || ''), hits: Number(rec.hits) || 0, kind: String(rec.lastKind || '') };
        }
        const w = r3(weightFromHeat(heat, p));
        const active = w < 1;
        return {
            active,
            heat,
            conflictWeight: active ? w : 1,
            reason: String(rec.reason || ''),
            lastSeen: Number(rec.lastSeen) || 0,
            hits: Number(rec.hits) || 0,
            kind: String(rec.lastKind || ''),
            cooldownUntil: Number(rec.cooldownUntil) || 0,
        };
    } catch { return neutralState(); }
}

export function conflictWeightOf(senderId, opts = {}) {
    const s = conflictStateOf(senderId, opts);
    return s.active ? s.conflictWeight : 1;
}

function stripSlang(s) { return String(s ?? '').replace(/[他她]妈(?:的)?/g, ''); }
function thirdPersonIn(s) { return THIRD_PARTY_RE.test(stripSlang(s)); }
const PROVOKE_RE = /(不服(?:来|啊|吗|就|？|\?)|嘴硬|你再说(?:一遍试试|试试)|来啊|你行你上|谁怕谁|能咋地|你试试(?:看|啊)?|你还敢|就凭你|装什么|少来这套|谁怕|继续编|接着编|就这点本事|就这水平|你也配|你算老几)/;
const ILLOGICAL_RE = /(我(?:就|偏)?不(?:听|讲理)|少(?:跟我|和我)讲(?:道理|逻辑)|别(?:跟我|和我)(?:讲道理|谈逻辑|扯)|你说(?:什么|啥)都没用|说(?:什么|啥)都没用|我不管你说(?:什么|啥)|反正(?:你|你说的)(?:就是)?(?:错|不对)|不讲理|强词夺理|胡搅蛮缠|你就是(?:来)?(?:找茬|抬杠)|你就是(?:在)?(?:胡说|乱说|瞎说|放屁|扯淡|狡辩|找茬)|你说的(?:都是)?(?:废话|屁话|胡话)|别(?:再)?(?:狡辩|装了)|少(?:在这)?装|你算(?:什么|老几|什么东西)|关你(?:屁事|什么事)|有你什么事|谁(?:让)?你(?:说话|插嘴|多嘴)|别插嘴|轮不到你|你(?:在)?(?:找茬|抬杠))/;
const WEAK_DISMISS_RE = /(你(?:根本|完全|压根)?(?:不懂|没懂|没听懂)|你(?:只会|就只会))/;
const CONTEMPT_RE = /(还(?:在这里|在这儿|在这)?装|装什么|你算(?:什么|老几|什么东西)|轮不到你|别插嘴|闭嘴|滚|废物|傻逼|蠢|胡说|乱说|瞎说|放屁|扯淡|废话|屁话)/;

export function detectConflictSignal(opts = {}) {
    const none = { hit: false, kind: '', severity: 0, reason: '', evidence: '', matched: [], quote: '' };
    try {
        const { text, wasMentioned = false, isOwner = false, semanticInsult = false, params = null } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled() || isOwner === true) return none;
        const p = params || conflictParams();
        const raw = String(text ?? '').trim();
        const trimLen = [...raw].length;
        const t = raw.slice(0, 600);
        const mentioned = wasMentioned === true;
        const nameM = BOT_NAME_RE.exec(t);
        const named = !!nameM;
        if (!named && !mentioned) return none;
        if (!raw && semanticInsult !== true) return none;
        const joke = JOKE_RE.test(t);
        const hits = [];
        if (isAggressive(t) && !joke) {
            let directed = false;
            let evidence = '';
            if (nameM) {
                const lo = Math.max(0, nameM.index - 24);
                const hi = Math.min(t.length, nameM.index + nameM[0].length + 24);
                const win = t.slice(lo, hi);
                if (isAggressive(win) && !thirdPersonIn(win)) { directed = true; evidence = '近邻辱骂'; }
            }
            if (!directed && mentioned && !nameM) {
                if (trimLen <= 40) { if (!thirdPersonIn(t)) { directed = true; evidence = '@后短句辱骂'; } }
                else if (/(你|您)/.test(t) && !thirdPersonIn(t)) { directed = true; evidence = '@后第二人称辱骂'; }
            }
            if (directed) hits.push({ kind: 'abuse', severity: p.abuseSeverity, evidence });
        }
        const thirdParty = !named && thirdPersonIn(t) && !/(你|您)/.test(t);
        const canArgue = !joke && !thirdParty && (named || mentioned);
        if (canArgue) {
            const pm = PROVOKE_RE.exec(t);
            if (pm) hits.push({ kind: 'provoke', severity: p.provokeSeverity, evidence: pm[0].slice(0, 16) });
            const im = ILLOGICAL_RE.exec(t);
            if (im) hits.push({ kind: 'illogical', severity: p.illogicalSeverity, evidence: im[0].slice(0, 16) });
            else {
                const wm = WEAK_DISMISS_RE.exec(t);
                const cm = wm ? CONTEMPT_RE.exec(t) : null;
                if (wm && cm) hits.push({ kind: 'illogical', severity: p.illogicalSeverity, evidence: (wm[0] + '…' + cm[0]).slice(0, 16) });
            }
        }
        if (semanticInsult === true && (named || mentioned)) {
            hits.push({ kind: 'semantic', severity: p.semanticSeverity, evidence: '语义腿判骂' });
        }
        if (!hits.length) return none;
        hits.sort((a, b) => b.severity - a.severity);
        const top = hits[0];
        return {
            hit: true,
            kind: top.kind,
            severity: clamp(top.severity, 0, p.maxHeat),
            reason: top.kind + ':' + top.evidence,
            evidence: top.evidence,
            matched: hits.map((h) => h.kind),
            quote: t.slice(0, 40),
        };
    } catch { return none; }
}

export function observeConflictMessage(opts = {}) {
    try {
        const { peerId, senderId, text, wasMentioned = false, isOwner = false, semanticInsult = false, now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled()) return { hit: false, kind: '', severity: 0, reason: '', state: neutralState() };
        const gid = String(peerId ?? '');
        const uid = String(senderId ?? '');
        if (!gid || !uid) return { hit: false, kind: '', severity: 0, reason: '', state: neutralState() };
        const p = conflictParams();
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const db = loadDb();
        let dirty = false;
        const g = db.groups[gid] && typeof db.groups[gid] === 'object' ? db.groups[gid] : { seen: {}, updatedAt: nowMs };
        if (!g.seen || typeof g.seen !== 'object') g.seen = {};
        const prevSeen = Number(g.seen[uid]);
        if (!Number.isFinite(prevSeen) || nowMs - prevSeen > 60000 || prevSeen > nowMs) { g.seen[uid] = nowMs; dirty = true; }
        const cutoff = nowMs - p.group.activeWindowMs;
        for (const k of Object.keys(g.seen)) {
            const ts = Number(g.seen[k]);
            if (!Number.isFinite(ts) || ts < cutoff || ts > nowMs + 60000) { delete g.seen[k]; if (k !== uid) dirty = true; }
        }
        g.updatedAt = nowMs;
        db.groups[gid] = g;
        const sig = detectConflictSignal({ text, wasMentioned, isOwner, semanticInsult, params: p });
        if (sig.hit) {
            const prevRec = db.users[uid] && typeof db.users[uid] === 'object' ? db.users[uid] : null;
            const before = r3(decayedHeat(prevRec, nowMs, p));
            const heat = r3(clamp(before + sig.severity, 0, p.maxHeat));
            const w = r3(weightFromHeat(heat, p));
            const prevHits = Number(prevRec?.hits) || 0;
            const rec = {
                conflictWeight: w,
                heat,
                reason: sig.reason,
                lastKind: sig.kind,
                lastSeen: nowMs,
                firstSeen: Number.isFinite(Number(prevRec?.firstSeen)) ? Number(prevRec.firstSeen) : nowMs,
                updatedAt: nowMs,
                hits: prevHits + 1,
                lastSeverity: sig.severity,
                cooldownUntil: Math.max(Number(prevRec?.cooldownUntil) || 0, nowMs + p.cooldownMs),
            };
            db.users[uid] = rec;
            dirty = true;
            const state = conflictStateOf(uid, { now: nowMs, db, params: p });
            audit({
                ev: 'signal', at: nowMs, peer: tail(gid), who: tail(uid), kind: sig.kind, severity: sig.severity,
                reason: sig.reason, quote: String(sig.quote || '').slice(0, 40), matched: sig.matched,
                heatBefore: before, heatAfter: heat, conflictWeight: w, hits: rec.hits,
            });
            if (dirty) saveDb(db);
            return { hit: true, kind: sig.kind, severity: sig.severity, reason: sig.reason, heat, conflictWeight: w, state };
        }
        if (dirty) saveDb(db);
        return { hit: false, kind: '', severity: 0, reason: '', state: conflictStateOf(uid, { now: nowMs, db, params: p }) };
    } catch { return { hit: false, kind: '', severity: 0, reason: '', state: neutralState() }; }
}

export function noteSemanticConflict(opts = {}) {
    try {
        const { peerId, senderId, alreadyHit = false, now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled() || alreadyHit === true) return { hit: false, skipped: true, state: neutralState() };
        return observeConflictMessage({ peerId, senderId, text: '', wasMentioned: true, semanticInsult: true, now });
    } catch { return { hit: false, skipped: true, state: neutralState() }; }
}

export function groupConflictState(peerId, opts = {}) {
    const none = { factor: 1, flaggedCount: 0, activeCount: 0, denominator: 0, ratio: 0, flagged: [] };
    try {
        const { now = Date.now(), db = null, params = null } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled()) return none;
        const gid = String(peerId ?? '');
        if (!gid) return none;
        const p = params || conflictParams();
        const d = db || loadDb();
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const g = d.groups[gid];
        const seen = g && g.seen && typeof g.seen === 'object' ? g.seen : {};
        const cutoff = nowMs - p.group.activeWindowMs;
        const active = Object.keys(seen).filter((uid) => { const ts = Number(seen[uid]); return Number.isFinite(ts) && ts >= cutoff && ts <= nowMs + 60000; });
        const flagged = active.filter((uid) => conflictStateOf(uid, { now: nowMs, db: d, params: p }).active === true);
        const activeCount = active.length;
        const denom = Math.max(activeCount, p.group.minActive, 1);
        if (!flagged.length) return { ...none, activeCount, denominator: denom };
        const ratio = flagged.length / denom;
        const factor = r3(Math.max(p.group.floor, Math.min(1, 1 - p.group.gain * ratio)));
        return { factor, flaggedCount: flagged.length, activeCount, denominator: denom, ratio: r3(ratio), flagged };
    } catch { return none; }
}

export function groupConflictFactor(peerId, opts = {}) {
    return groupConflictState(peerId, opts).factor;
}

export function conflictDampForGate(opts = {}) {
    const neutral = { active: false, cold: false, userWeight: 1, groupFactor: 1, heat: 0, conflictWeight: 1, reason: '', group: { factor: 1, flaggedCount: 0, activeCount: 0, denominator: 0, ratio: 0, flagged: [] }, state: neutralState() };
    try {
        const { peerId, senderId, mentioned = false, now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        if (!conflictEnabled()) return neutral;
        const p = conflictParams();
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const db = loadDb();
        const st = conflictStateOf(senderId, { now: nowMs, db, params: p });
        const g = groupConflictState(peerId, { now: nowMs, db, params: p });
        const active = st.active === true;
        return {
            active,
            cold: active,                         
            userWeight: active ? st.conflictWeight : 1,
            groupFactor: g.factor,
            heat: st.heat,
            conflictWeight: active ? st.conflictWeight : 1,
            reason: st.reason || '',
            mentioned: mentioned === true,
            group: g,
            state: active ? st : neutralState(),
        };
    } catch { return neutral; }
}

export function coldDirective(state = {}) {
    const w = Number(state?.conflictWeight);
    const ws = Number.isFinite(w) ? w.toFixed(2) : '0.00';
    const why = String(state?.reason || '冲突信号');
    return '〔状态·内部〕冲突降噪·冷处理：这个人刚被判定在抬杠/不讲理（' + why + '，画像权重 ' + ws + '）。这一轮只做礼貌冷处理：'
        + '① 被 @ 也只礼貌、简短、平和地回一句（如「嗯，知道了」「这个先不聊了」），不解释、不辩解、不反问、不阴阳、不回怼、不翻旧账；'
        + '② 不接对方的吵架话头，不复述对方的脏话或挑衅，不 @ 对方、不扩音、不拉别人评理；'
        + '③ 不因为被骂而生气，也不使用任何攻击、阴阳或还嘴的表达；'
        + '④ 说完就收，不追问、不延长话题。\n';
}

export function noteColdReply(opts = {}) {
    try {
        const { peerId, senderId, now = Date.now(), state = null } = opts && typeof opts === 'object' ? opts : {};
        const st = state && typeof state === 'object' ? state : conflictStateOf(senderId, { now });
        audit({
            ev: 'cold-reply', at: now, peer: tail(peerId), who: tail(senderId),
            heat: Number(st?.heat) || 0, conflictWeight: Number(st?.conflictWeight ?? 1), reason: String(st?.reason || ''),
        });
        return true;
    } catch { return false; }
}

export function adminIdsFromEnv(env = process.env) {
    try {
        return String(env?.QQBOT_CONFLICT_ADMINS ?? '').split(/[,，\s]+/).map((s) => s.trim()).filter((s) => s.length >= 6);
    } catch { return []; }
}

export function parseConflictAdminCommand(text) {
    try {
        let t = String(text ?? '').trim();
        if (!t) return { handled: false };
        t = t.replace(/^(?:\s*(?:<qqbot-at-user[^>]*\/?>|<@!?[^>]+>|@?(?:鲸鱼娘|大肥鱼|本鲸)))+/u, '').trim();
        const m = /^(?:\/|／)?(?:冲突降噪|降噪)(?:\s+|$)([\s\S]*)$/.exec(t);
        if (!m) return { handled: false };
        const rest = String(m[1] ?? '').trim();
        if (!rest || /^(状态|status|查看)$/i.test(rest)) return { handled: true, action: 'status' };
        if (/^(名单|list)$/i.test(rest)) return { handled: true, action: 'list' };
        if (/^(帮助|help|\?|？)$/i.test(rest)) return { handled: true, action: 'help' };
        const um = /^(?:解封|unseal)\s+([\s\S]+)$/i.exec(rest);
        if (um) {
            const raw = um[1].trim();
            if (/^(全部|all|所有人)$/i.test(raw)) return { handled: true, action: 'unseal-all' };
            const tm = /<@!?([0-9A-Za-z_-]{4,64})>/.exec(raw) || /<qqbot-at-user\s+id="([^"]+)"/i.exec(raw);
            const target = tm ? String(tm[1]) : raw.replace(/^@/, '').trim();
            if (!target) return { handled: true, action: 'error', error: 'missing-target' };
            return { handled: true, action: 'unseal', target };
        }
        return { handled: true, action: 'help' };
    } catch { return { handled: false }; }
}

function resolveTarget(users, target) {
    const raw = String(target ?? '').trim().replace(/^<@!?/, '').replace(/>$/, '');
    if (!raw) return { error: 'missing-target' };
    const keys = Object.keys(users || {});
    if (Object.prototype.hasOwnProperty.call(users, raw)) return { id: raw };
    const hits = keys.filter((k) => k.endsWith(raw));
    if (hits.length === 1) return { id: hits[0] };
    if (hits.length > 1) return { error: 'ambiguous' };
    return { error: 'not-found' };
}

export function unsealConflict(opts = {}) {
    try {
        const { target, by = '', actorId = '', isAdmin = true, reason = '', now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        if (isAdmin !== true) return { ok: false, error: 'not-admin' };
        const who = String(by ?? '').trim();
        if (!who) return { ok: false, error: 'missing-actor' };
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const db = loadDb();
        const r = resolveTarget(db.users, target);
        if (r.error) return { ok: false, error: r.error };
        const id = r.id;
        const prev = db.users[id] && typeof db.users[id] === 'object' ? db.users[id] : {};
        const before = r3(decayedHeat(prev, nowMs));
        db.users[id] = {
            ...prev,
            heat: 0,
            conflictWeight: 1,
            reason: 'unsealed:' + (String(reason || '').trim() || who),
            lastSeen: Number.isFinite(Number(prev.lastSeen)) ? Number(prev.lastSeen) : nowMs,
            updatedAt: nowMs,
            unsealedAt: nowMs,
            unsealedBy: who.slice(0, 40),
            unsealedReason: String(reason || '').slice(0, 80),
            hits: Number(prev.hits) || 0,
        };
        saveDb(db);
        audit({ ev: 'unseal', at: nowMs, by: who.slice(0, 40), actor: tail(actorId), target: tail(id), reason: String(reason || '').slice(0, 80), heatBefore: before });
        return { ok: true, targetId: id, state: conflictStateOf(id, { now: nowMs, db, params: conflictParams() }) };
    } catch { return { ok: false, error: 'internal' }; }
}

export function unsealAllConflict(opts = {}) {
    try {
        const { by = '', actorId = '', isAdmin = true, reason = '', now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        if (isAdmin !== true) return { ok: false, error: 'not-admin' };
        const who = String(by ?? '').trim();
        if (!who) return { ok: false, error: 'missing-actor' };
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const db = loadDb();
        let count = 0;
        for (const id of Object.keys(db.users)) {
            const prev = db.users[id];
            if (!prev || typeof prev !== 'object') continue;
            const heat = decayedHeat(prev, nowMs);
            if (!(heat > 0)) continue;
            db.users[id] = { ...prev, heat: 0, conflictWeight: 1, reason: 'unsealed:' + (String(reason || '').trim() || who), updatedAt: nowMs, unsealedAt: nowMs, unsealedBy: who.slice(0, 40), unsealedReason: String(reason || '').slice(0, 80) };
            count += 1;
        }
        if (count) saveDb(db);
        audit({ ev: 'unseal-all', at: nowMs, by: who.slice(0, 40), actor: tail(actorId), count, reason: String(reason || '').slice(0, 80) });
        return { ok: true, count };
    } catch { return { ok: false, error: 'internal' }; }
}

const HELP_TEXT = '冲突降噪用法：/冲突降噪 状态 ｜ /冲突降噪 名单 ｜ /冲突降噪 解封 <openid尾号/@某人> ｜ /冲突降噪 解封 全部（仅主人/管理员）';

export function handleConflictAdminCommand(opts = {}) {
    try {
        const { text, senderId = '', peerId = '', isOwner = false, mentioned = false, scope = 'group', adminIds = null, env = process.env, now = Date.now() } = opts && typeof opts === 'object' ? opts : {};
        const parsed = parseConflictAdminCommand(text);
        if (!parsed.handled) return { handled: false };
        const admins = Array.isArray(adminIds) ? adminIds : adminIdsFromEnv(env);
        const isAdmin = isOwner === true || admins.includes(String(senderId ?? ''));
        if (!isAdmin) {
            if (!(scope === 'group' && mentioned === true)) return { handled: false };
            audit({ ev: 'admin-denied', at: now, actor: tail(senderId), action: parsed.action });
            return { handled: true, ok: false, action: parsed.action, reply: '冲突降噪记录只有主人或管理员可以解封。' };
        }
        const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        const by = isOwner === true ? '主人' : '管理员';
        if (parsed.action === 'status') {
            const g = groupConflictState(peerId, { now: nowMs });
            audit({ ev: 'admin-status', at: now, actor: tail(senderId), peer: tail(peerId) });
            const reply = '冲突降噪状态：本群降权中 ' + g.flaggedCount + ' 人 / 活跃 ' + g.activeCount + ' 人（分母 ' + g.denominator + '），本群整体回复系数 ×' + g.factor.toFixed(2) + '。';
            return { handled: true, ok: true, action: 'status', reply, group: g };
        }
        if (parsed.action === 'list') {
            const g = groupConflictState(peerId, { now: nowMs });
            const db = loadDb();
            const parts = g.flagged.map((id) => {
                const st = conflictStateOf(id, { now: nowMs, db });
                return '尾号' + tail(id) + ' 权重' + st.conflictWeight.toFixed(2) + '（' + st.reason + '）';
            });
            return { handled: true, ok: true, action: 'list', reply: parts.length ? ('本群降权名单：' + parts.join('；')) : '本群当前没有降权中的记录。', group: g, rows: parts };
        }
        if (parsed.action === 'unseal') {
            const r = unsealConflict({ target: parsed.target, by, actorId: senderId, isAdmin: true, reason: 'chat-command', now: nowMs });
            if (r.ok) return { handled: true, ok: true, action: 'unseal', targetId: r.targetId, reply: '已解封（尾号 ' + tail(r.targetId) + '）：冲突降权清零，画像权重恢复 1.00。' };
            const map = { 'not-found': '没找到这条降权记录。', 'ambiguous': '尾号对上了不止一个人，请给更长的 openid。', 'missing-target': '要解封谁？用法：/冲突降噪 解封 <openid尾号/@某人>' };
            return { handled: true, ok: false, action: 'unseal', error: r.error, reply: map[r.error] || ('解封失败：' + r.error) };
        }
        if (parsed.action === 'unseal-all') {
            const r = unsealAllConflict({ by, actorId: senderId, isAdmin: true, reason: 'chat-command-all', now: nowMs });
            return { handled: true, ok: r.ok, action: 'unseal-all', count: r.count, reply: r.ok ? ('已全部解封：清理 ' + r.count + ' 条降权记录，权重恢复 1.00。') : '解封失败。' };
        }
        return { handled: true, ok: true, action: parsed.action, reply: HELP_TEXT };
    } catch { return { handled: false }; }
}
