import { appendFileSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
const { lastSenderIdOf, isProactiveRecord } = await (async () => {
    try { return await import('../transport/inbound-session-record.mjs'); } catch { const flat = './inbound-' + 'session-record.mjs'; return await import(flat); }
})();

export const CARE_MARK_TTL_MS = 24 * 3600 * 1000;
export const CANDIDATE_EXPIRE_MS = 36 * 3600 * 1000;
const MARK_KEEP_MS = 7 * 86400 * 1000;
export const DEFAULT_FEED_MS = 10 * 60 * 1000;

export function passiveCareEnabled() {
    return String(process.env.QQBOT_PASSIVE_CARE ?? '').trim() !== '0';
}

export function passiveCareFeedEnabled() {
    if (!passiveCareEnabled()) return false;
    return String(process.env.QQBOT_PASSIVE_CARE_FEED ?? '').trim() !== '0';
}

export function passiveCareStateFile() {
    const env = String(process.env.QQBOT_PASSIVE_CARE_STATE || '').trim();
    if (env) return env;
    return join(homedir(), '.dsh-qqbot', 'passive-care-state.json');
}

export function passiveCareLedgerFile() {
    const env = String(process.env.QQBOT_PASSIVE_CARE_LEDGER || '').trim();
    if (env) return env === '0' ? '' : env;
    return join(homedir(), '.dsh-qqbot', 'passive-care-ledger.jsonl');
}

export function appendPassiveCareLedger(stage, fields = {}) {
    try {
        const f = passiveCareLedgerFile();
        if (!f) return false;
        mkdirSync(dirname(f), { recursive: true });
        appendFileSync(f, JSON.stringify({ t: new Date().toISOString(), stage, ...fields }) + '\n');
        return true;
    } catch { return false; }
}

export function loadPassiveCareState() {
    try {
        const j = JSON.parse(readFileSync(passiveCareStateFile(), 'utf8'));
        if (j && typeof j === 'object' && j.marks && typeof j.marks === 'object') {
            return { version: 1, marks: j.marks, updatedAt: j.updatedAt };
        }
    } catch {  }
    return { version: 1, marks: {} };
}

export function savePassiveCareState(state) {
    const f = passiveCareStateFile();
    const tmp = f + '.' + process.pid + '.' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.tmp';
    try {
        mkdirSync(dirname(f), { recursive: true });
        writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
        renameSync(tmp, f);
        return true;
    } catch {
        try { unlinkSync(tmp); } catch {  }
        return false;
    }
}

export function lastCaredAt(state, senderId) {
    const marks = state && typeof state.marks === 'object' ? state.marks : null;
    if (!marks) return NaN;
    const v = marks[String(senderId || '')];
    const t = typeof v === 'number' ? v : Date.parse(String(v || ''));
    return Number.isFinite(t) ? t : NaN;
}

export function markCared(state, senderId, now = Date.now()) {
    if (!state || typeof state !== 'object') return false;
    if (!state.marks || typeof state.marks !== 'object') state.marks = {};
    const iso = new Date(now).toISOString();
    state.marks[String(senderId)] = iso;
    state.updatedAt = iso;
    for (const [k, v] of Object.entries(state.marks)) {
        const t = typeof v === 'number' ? v : Date.parse(String(v || ''));
        if (!Number.isFinite(t) || now - t > MARK_KEEP_MS) delete state.marks[k];
    }
    return true;
}

export function looksLikeSilence(text) {
    const s = String(text ?? '')
        .replace(/\[\[SKIP\]\]/g, '')
        .replace(/[\s\p{P}\p{S}]/gu, '');
    return s === '';
}

export function clipCareQuote(raw, n = 40) {
    let s = String(raw ?? '')
        .replace(/<qqbot-at-user[^>]*\/>|<@[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    s = s
        .replace(/^[「『"'“”]+/, '')
        .replace(/[」』"“”']+$/, '')
        .replace(/[。，、；：！？…~～\s]+$/g, '')
        .trim();
    const chars = Array.from(s);
    if (chars.length > n) s = chars.slice(0, n).join('') + '…';
    return s;
}

export function buildCareText(candidate, n = 40) {
    const q = clipCareQuote(candidate?.quote, n);
    if (!q) return '';
    return '对了，你上次说的「' + q + '」，后来怎么样了？';
}

export function buildSteerText(careText) {
    return [
        '（本机旁注：这一轮你在回人。请在结尾只补一句顺口关心，按下面这句原样发出，',
        '不要改写、不要 @ 任何人、不要连问第二句：）',
        String(careText || ''),
    ].join('');
}

export function decidePassiveCare({ record, turn, mark, candidate, state, now = Date.now(), gate, expireMs } = {}) {
    const no = (why) => ({ act: false, why });
    if (!record || typeof record !== 'object') return no('not-passive');
    const scope = String(record.scope || '');
    if (scope !== 'group' && scope !== 'c2c') return no('not-passive');
    const peerId = String(record.peerId || '');
    if (!peerId) return no('not-passive');
    if (peerId.endsWith('#proactive') || isProactiveRecord(record)) return no('proactive-turn');   
    const senderId = String(lastSenderIdOf(record) || record.senderId || '');   
    if (!senderId) return no('no-sender');
    const t = Number(turn);
    if (!Number.isFinite(t)) return no('no-turn');
    if (!mark || !Number.isFinite(Number(mark.turn)) || Number(mark.turn) !== t) return no('no-reply');
    if (looksLikeSilence(mark.text)) return no('silent-reply');
    if (!candidate || typeof candidate !== 'object') return no('no-candidate');
    if (String(candidate.senderId || '') !== senderId) return no('other-person');
    if (candidate.hasFollowup !== true) return no('no-followup');
    if (String(candidate.status || 'pending') !== 'pending') return no('not-pending');
    const born = Date.parse(candidate.createdAt);
    if (!Number.isFinite(born)) return no('bad-createdAt');
    const ttl = Number(expireMs) > 0 ? Number(expireMs) : CANDIDATE_EXPIRE_MS;
    if (now - born > ttl) return no('expired');
    if (typeof gate !== 'function') return no('no-gate');
    const careText = buildCareText(candidate);
    if (!careText) return no('no-care-text');
    let verdict;
    try { verdict = gate({ text: careText, proactive: true }); }
    catch { return no('gate-error'); }
    if (!verdict || verdict.drop === true) return no('gate:' + String(verdict?.why || 'drop'));
    const last = lastCaredAt(state, senderId);
    if (Number.isFinite(last) && now - last < CARE_MARK_TTL_MS) return no('cooldown');
    return {
        act: true,
        why: 'ok',
        senderId,
        peerId,
        scope,
        careText,
        steerText: buildSteerText(careText),
        topic: String(candidate.topic || ''),
    };
}

export function readAttendanceTail(file, bytes = 128 * 1024) {
    try {
        const all = readFileSync(file, 'utf8');
        const cut = all.length > bytes ? all.slice(all.length - bytes) : all;
        const lines = cut.split(/\r?\n/);
        if (all.length > bytes) lines.shift();
        const rows = [];
        for (const line of lines) {
            const s = line.trim();
            if (!s) continue;
            try {
                const r = JSON.parse(s);
                if (r && typeof r === 'object') rows.push(r);
            } catch {  }
        }
        return rows;
    } catch { return []; }
}

export function installPassiveCare({ ctx, manager, logger = console, deps = {} } = {}) {
    if (!ctx || typeof ctx.on !== 'function') throw new Error('passive-care: ctx 不可用');
    if (!manager || typeof manager.findByAgent !== 'function') throw new Error('passive-care: manager 不可用');

    if (typeof globalThis.__qqPassiveCareOff === 'function') {
        try { globalThis.__qqPassiveCareOff(); } catch {  }
    }

    const marks = new WeakMap();      
    const pendingSteer = new Map();
    const deliverTimeoutMs = (() => {
        const n = Number(process.env.QQBOT_PASSIVE_CARE_DELIVER_MS);
        return Number.isFinite(n) && n > 0 ? n : 120000;
    })();
    let lastFeedAt = 0;
    const feedEveryMs = Number(process.env.QQBOT_PASSIVE_CARE_FEED_MS) > 0
        ? Number(process.env.QQBOT_PASSIVE_CARE_FEED_MS)
        : DEFAULT_FEED_MS;
    const debug = String(process.env.QQBOT_PASSIVE_CARE_DEBUG ?? '').trim() === '1';
    const loadState = typeof deps.loadState === 'function' ? deps.loadState : loadPassiveCareState;
    const saveState = typeof deps.saveState === 'function' ? deps.saveState : savePassiveCareState;

    const rollbackCared = (senderId, iso, reason, turn) => {
        let rolledBack = false;
        try {
            const cur = loadState();
            if (cur && cur.marks && typeof cur.marks === 'object' && String(cur.marks[String(senderId)] || '') === String(iso)) {
                delete cur.marks[String(senderId)];
                cur.updatedAt = new Date().toISOString();
                rolledBack = saveState(cur) === true;
            }
        } catch { rolledBack = false; }
        try {
            appendPassiveCareLedger('rollback', {
                reason, ok: rolledBack, person: String(senderId || '').slice(-6), turn,
            });
        } catch {  }
        if (!rolledBack) logger?.warn?.('[passive-care] 冷却标记回滚未落盘 reason=' + reason + ' person=…' + String(senderId || '').slice(-6));
        return rolledBack;
    };

    const onSessionEvent = (session, event) => {
        try {
            if (!passiveCareEnabled() || !session || !event) return;
            if (event.type !== 'assistant/message') return;
            if (pendingSteer.has(session)) {
                const p = pendingSteer.get(session) || {};
                pendingSteer.delete(session);
                if (p.timer) { try { clearTimeout(p.timer); } catch {  } }
                appendPassiveCareLedger('delivered', {
                    deltaMs: Date.now() - Number(p.at || Date.now()),
                    person: String(p.senderId || '').slice(-6),
                    topic: p.topic || '-',
                    turn: p.turn,
                });
            }
            const data = event.data ?? {};
            const turn = Number(data.turn);
            let text = '';
            try {
                const blocks = Array.isArray(data.message?.content) ? data.message.content : [];
                text = blocks.filter((b) => b && b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
            } catch { text = ''; }
            marks.set(session, { turn: Number.isFinite(turn) ? turn : -1, text, at: Date.now() });
        } catch {  }
    };

    const feedCandidates = (now) => {
        if (!passiveCareFeedEnabled()) return;
        if (typeof deps.refreshCallbacks !== 'function' || typeof deps.readAttendanceRows !== 'function') return;
        if (now - lastFeedAt < feedEveryMs) return;
        lastFeedAt = now;
        try {
            if (typeof deps.callbackEnabled === 'function' && !deps.callbackEnabled()) return;  
            const rows = deps.readAttendanceRows();
            if (!Array.isArray(rows) || rows.length === 0) return;
            deps.refreshCallbacks({ rows, now });
        } catch (err) {
            logger?.warn?.('[passive-care] 喂料失败（已忽略）：' + (err instanceof Error ? err.message : String(err)));
        }
    };

    const onTurnStopping = async (payload) => {
        try {
            if (!passiveCareEnabled()) return;
            const agent = payload?.agent;
            const turn = Number(payload?.turn);
            if (!agent || !Number.isFinite(turn)) return;
            if (typeof agent.steer !== 'function') {
                if (debug) logger?.warn?.('[passive-care] agent.steer 不可用（宿主 API 变了？）⇒ 不关心');
                return;
            }
            if (payload?.signal?.aborted === true) return;
            const record = manager.findByAgent(agent);
            if (!record) return;                                  
            const now = Date.now();
            feedCandidates(now);
            const senderId = String(lastSenderIdOf(record) || record.senderId || '');   
            let candidate = null;
            try {
                if (senderId && typeof deps.loadCallbacks === 'function' && typeof deps.pickPending === 'function') {
                    const items = deps.loadCallbacks();
                    if (Array.isArray(items)) {
                        candidate = deps.pickPending(items.filter((it) => it && String(it.senderId) === senderId), record.peerId, now);
                    }
                }
            } catch { candidate = null; }
            const state = loadState();
            const d = decidePassiveCare({
                record, turn,
                mark: marks.get(agent.session),
                candidate, state, now,
                gate: deps.gate,
                expireMs: deps.expireMs,
            });
            if (d.act !== true) {
                if (debug) logger?.info?.('[passive-care] 不关心 why=' + d.why + ' peer=' + String(record.peerId || '').slice(-6));
                appendPassiveCareLedger('decide', {
                    act: false, why: d.why || '-', person: senderId.slice(-6),
                    topic: d.topic || '-', turn, peer: String(record.peerId || '').slice(-6),
                    hasCandidate: candidate ? 1 : 0,
                });
                return;
            }
            if (typeof deps.createUserMessage !== 'function') {
                appendPassiveCareLedger('decide', { act: true, gaveUp: 'no-createUserMessage', person: String(d.senderId || '').slice(-6), turn });
                return;
            }
            if (!markCared(state, d.senderId, now)) {
                appendPassiveCareLedger('decide', { act: true, gaveUp: 'mark-failed', person: String(d.senderId || '').slice(-6), turn });
                return;
            }
            const caredIso = String(state.marks[String(d.senderId)] || '');
            if (!saveState(state)) {
                logger?.warn?.('[passive-care] 24h 状态写不下 ⇒ 本次不关心（fail-closed）');
                appendPassiveCareLedger('decide', { act: true, gaveUp: 'state-write-failed', person: String(d.senderId || '').slice(-6), turn });
                return;
            }
            appendPassiveCareLedger('decide', {
                act: true, why: d.why || '-', person: String(d.senderId || '').slice(-6),
                topic: d.topic || '-', turn, peer: String(record.peerId || '').slice(-6),
                careText: String(d.careText || d.steerText || '').slice(0, 120),
            });
            let steered = false;
            let steerErr = '';
            try {
                agent.steer(deps.createUserMessage({
                    content: [{ type: 'text', text: d.steerText }],
                    source: { kind: 'qqbot-passive-care' },
                }));
                steered = true;
            } catch (err) {
                steerErr = err instanceof Error ? err.message : String(err);
            }
            appendPassiveCareLedger('steer', {
                ok: steered, err: steerErr || undefined,
                person: String(d.senderId || '').slice(-6), topic: d.topic || '-', turn,
            });
            if (steered) {
                const prevPending = pendingSteer.get(agent.session);
                if (prevPending && prevPending.timer) { try { clearTimeout(prevPending.timer); } catch {  } }
                const entry = { at: Date.now(), senderId: d.senderId, iso: caredIso, topic: d.topic, turn, timer: null };
                const timer = setTimeout(() => {
                    try {
                        if (pendingSteer.get(agent.session) !== entry) return;   
                        pendingSteer.delete(agent.session);
                        rollbackCared(entry.senderId, entry.iso, 'not-delivered', entry.turn);
                    } catch {  }
                }, deliverTimeoutMs);
                if (timer && typeof timer.unref === 'function') timer.unref();   
                entry.timer = timer;
                pendingSteer.set(agent.session, entry);
            } else {
                rollbackCared(d.senderId, caredIso, 'steer-failed', turn);
            }
            if (steered) {
                try {
                    if (typeof deps.markDone === 'function' && typeof deps.saveCallbacks === 'function' && typeof deps.loadCallbacks === 'function') {
                        const items = deps.loadCallbacks();
                        if (Array.isArray(items) && deps.markDone(items, candidate, now)) deps.saveCallbacks(items);
                    }
                } catch {  }
            }
            logger?.info?.('[passive-care] 顺口关心一次 topic=' + (d.topic || '-') + ' person=…' + d.senderId.slice(-6) + ' scope=' + d.scope + ' turn=' + turn + ' gate=ok');
        } catch (err) {
            logger?.warn?.('[passive-care] turn-stopping 处理失败（已忽略）：' + (err instanceof Error ? err.message : String(err)));
            appendPassiveCareLedger('error', { msg: (err instanceof Error ? err.message : String(err)).slice(0, 200) });
        }
    };

    const offSession = ctx.on('session/event', onSessionEvent);
    const offTurn = ctx.on('agent/turn-stopping', onTurnStopping, { global: true });
    const dispose = () => {
        try { if (typeof offSession === 'function') offSession(); } catch {  }
        try { if (typeof offTurn === 'function') offTurn(); } catch {  }
        try {
            for (const p of pendingSteer.values()) { if (p && p.timer) clearTimeout(p.timer); }
            pendingSteer.clear();
        } catch {  }
        try { if (globalThis.__qqPassiveCareOff === dispose) globalThis.__qqPassiveCareOff = null; } catch {  }
    };
    globalThis.__qqPassiveCareOff = dispose;
    return dispose;
}
