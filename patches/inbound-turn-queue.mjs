import { markTurnStarted, turnStartedAtOf, sentCountOf, readStale, setStale, lastHumanTextOf, lastSenderIdOf, lastSenderNameOf } from './inbound-session-record.mjs';

export function groupKeyOf(msg) {
    return msg?.kind === 'group' ? String(msg.groupOpenid ?? msg.senderId ?? '') : '';
}

export function createTurnQueue({ logger = null, now = Date.now, staleDrop = false } = {}) {
    const groupChains = new Map();     
    const groupPending = new Map();    
    const runningTurn = new Map();     
    const STALE_DROP = staleDrop === true;

    function state() {
        return {
            chains: [...groupChains.keys()],
            pending: [...groupPending.entries()],
            running: [...runningTurn.keys()],
            staleDrop: STALE_DROP,
        };
    }
    function reset() {
        groupChains.clear();
        groupPending.clear();
        runningTurn.clear();
    }
    function recordTurnStart(gid, record) {
        if (!gid || !record) return;
        runningTurn.set(gid, record);
        try {
            markTurnStarted(record, now());
        } catch {  }
    }
    function recordTurnEnd(gid) {
        if (gid) runningTurn.delete(gid);
    }
    function markStaleIfUnsent(gid, lgr) {
        if (!gid) return false;
        const rec = runningTurn.get(gid);
        if (!rec || turnStartedAtOf(rec) === undefined) return false;
        if (sentCountOf(rec) > 0) return false;         
        if (readStale(rec)) return false;               
        const cleanExcerpt = String(lastHumanTextOf(rec) ?? '')
            .replace(/<qqbot-at-user[^>]*\/?>/g, '')
            .replace(/<@[0-9A-Fa-f]+>?/g, '')
            .replace(/\s+/g, ' ').trim();
        const excerpt = (cleanExcerpt || '上一条').slice(0, 18);
        setStale(rec, {
            at: now(),
            drop: STALE_DROP,
            excerpt,
            senderId: String(lastSenderIdOf(rec) ?? ''),
            senderName: String(lastSenderNameOf(rec) ?? ''),
        });
        (lgr ?? logger)?.info?.(`[queue] stale 标记 group=${gid.slice(-8)} drop=${STALE_DROP ? 'yes' : 'log-only'} 回「${excerpt}」 who=${String(lastSenderIdOf(rec) ?? '').slice(-8)}`);
        return true;
    }
    function enqueue(gid, task, lgr) {
        if (!gid) return Promise.resolve().then(task);
        const log = lgr ?? logger;
        const prev = groupChains.get(gid) ?? Promise.resolve();
        const depth = (groupPending.get(gid) ?? 0) + 1;
        groupPending.set(gid, depth);
        if (depth > 1) log?.info?.(`[queue] 排队 group=${gid.slice(-8)} depth=${depth}`);
        const run = prev.then(async () => {
            const startedAt = now();
            log?.info?.(`[queue] 开始 group=${gid.slice(-8)} depth=${groupPending.get(gid) ?? 1}`);
            try {
                return await task();
            } finally {
                recordTurnEnd(gid);
                const left = Math.max(0, (groupPending.get(gid) ?? 1) - 1);
                if (left === 0) { groupPending.delete(gid); groupChains.delete(gid); }
                else groupPending.set(gid, left);
                log?.info?.(`[queue] 结束 group=${gid.slice(-8)} 耗时=${now() - startedAt}ms 剩=${left}`);
            }
        });
        groupChains.set(gid, run.then(() => { }, () => { }));   
        return run;
    }
    return { enqueue, recordTurnStart, recordTurnEnd, markStaleIfUnsent, state, reset };
}

export function createBurstDebouncer({ debounceMs, onFlush, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout }) {
    const pendingBurst = new Map();
    function hold(key, { text = '', ctx, meta } = {}) {
        const prev = pendingBurst.get(key);
        const entry = prev ?? { texts: [], ctx, timer: null };
        if (text) entry.texts.push(text);
        entry.ctx = ctx;
        if (meta !== undefined) entry.meta = meta;   
        if (entry.timer) clearTimeoutFn(entry.timer);
        entry.timer = setTimeoutFn(() => {
            pendingBurst.delete(key);
            const merged = entry.texts.join('\n').trim();
            onFlush(entry, merged);
        }, debounceMs);
        pendingBurst.set(key, entry);
        return entry;
    }
    function pendingCount() { return pendingBurst.size; }
    function peek(key) { return pendingBurst.get(key); }
    function take(key) {
        const entry = pendingBurst.get(key);
        if (!entry) return null;
        if (entry.timer) clearTimeoutFn(entry.timer);
        pendingBurst.delete(key);
        return entry;
    }
    return { hold, peek, take, pendingCount };
}
