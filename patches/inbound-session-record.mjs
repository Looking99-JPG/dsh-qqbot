export const SESSION_RECORD_PORT_FIELDS = Object.freeze([
    'sessionId', 'sessionKey', 'agent',
    '__lastMentionAt', 'thinkStartedAt', 'thinkFloorMs',
    '__lastHumanText', '__lastSenderId', '__lastSenderName',
    '__lastSay', '__lastSayAt',
    '__turnStartedAt', '__sentCount', '__stale', '__staleAll',
]);

export function sessionIdentityOf(record) {
    return { sessionId: record.sessionId, sessionKey: record.sessionKey };
}
export function sessionIdOf(record) {
    return record?.sessionId;
}
export function agentOf(record) {
    return record.agent;
}
export function lastSayOf(record) {
    return { lastSay: record.__lastSay, lastSayAt: record.__lastSayAt };
}
export function markTurnStarted(record, at) {
    record.__turnStartedAt = at;
    record.__sentCount = 0;
    record.__stale = null;
    record.__staleAll = false;
}
export function noteMentionAt(record, at) {
    record.__lastMentionAt = at;
}
export function noteThinkStart(record, { at, floorMs }) {
    record.thinkStartedAt = at;
    record.thinkFloorMs = floorMs;
    return { sessionId: record.sessionId, thinkStartedAt: at, thinkFloorMs: floorMs };
}
export function noteHumanText(record, { text, senderId, senderName }) {
    record.__lastHumanText = text;
    record.__lastSenderId = senderId;
    record.__lastSenderName = senderName;
}
export function noteLastSay(record, text, at) {
    record.__lastSay = String(text ?? '').slice(0, 200);
    record.__lastSayAt = at;
}

export function managerRecordPort(manager) {
    return {
        getSessionRecord(scope, peerId) {
            return manager.getSessionRecord?.(scope, peerId) ?? null;
        },
        getOrCreate(scope, peerId, senderId, replyTarget) {
            return manager.getOrCreate(scope, peerId, senderId, replyTarget);
        },
        shouldNotifyFailure(scope, peerId, kind) {
            if (typeof manager.shouldNotifyFailure !== 'function') return true;
            return Boolean(manager.shouldNotifyFailure(scope, peerId, kind));
        },
    };
}


export function takeThinkStart(record) {
    if (!Number.isFinite(record?.thinkStartedAt)) return null;
    const think = { at: record.thinkStartedAt, floor: record.thinkFloorMs };
    delete record.thinkStartedAt;
    return think;
}
export function clearThinkStart(record) {
    record.thinkStartedAt = 0;
    record.thinkFloorMs = 0;
}
export function readStale(record) {
    return record?.__stale;
}
export function clearStale(record) {
    record.__stale = null;
}
export function staleAllOf(record) {
    return record?.__staleAll;
}
export function setStaleAll(record, value) {
    record.__staleAll = value;
}
export function readRefPrefix(record) {
    return record?.__refPrefix;
}
export function setRefPrefix(record, prefix) {
    record.__refPrefix = prefix;
}
export function clearRefPrefix(record) {
    record.__refPrefix = null;
}
export function sentCountOf(record) {
    return record?.__sentCount ?? 0;
}
export function bumpSentCount(record) {
    record.__sentCount = (record.__sentCount ?? 0) + 1;
    return record.__sentCount;
}
export function msgCountOf(record) {
    return record?.__msgCount;
}
export function setMsgCount(record, n) {
    record.__msgCount = n;
}
export function lastHumanTextOf(record) {
    return record?.__lastHumanText;
}
export function lastMentionAtOf(record) {
    return record?.__lastMentionAt;
}
export function lastSenderIdOf(record) {
    return record?.__lastSenderId;
}
export function turnStartedAtOf(record) {
    return record?.__turnStartedAt;
}
export function setStale(record, value) {
    record.__stale = value;
}
export function lastSenderNameOf(record) {
    return record?.__lastSenderName;
}

export const SESSION_RECORD_PROACTIVE_FIELDS = Object.freeze(['__proactive', '__proactiveTargetId', '__proactiveSpoke']);
export function isProactiveRecord(record) {
    return record?.__proactive === true;
}
export function markProactive(record, value) {
    record.__proactive = value;
}
export function setProactiveTargetId(record, id) {
    record.__proactiveTargetId = id;
}
export function proactiveTargetIdOf(record) {
    return record?.__proactiveTargetId;
}
export function markProactiveSpoke(record) {
    record.__proactiveSpoke = true;
}
export function takeProactiveSpoke(record) {
    const spoke = record?.__proactiveSpoke === true;
    delete record.__proactiveSpoke;
    return spoke;
}

export const SESSION_RECORD_STRUCTURAL_FIELDS = Object.freeze({
    owner: 'session-manager/host',
    fields: Object.freeze(['agent', 'handle', 'sessionId', 'sessionKey', 'scope', 'peerId', 'lastActivity', 'agentPreset', 'replyTarget']),
    portReadOnly: Object.freeze(['sessionId', 'sessionKey', 'agent']),
    note: '结构性字段仍由 SessionManager 直管（final3 未迁）；端口只对其中 sessionId/sessionKey/agent 提供只读访问器。',
});
export function hasThinkStartedAt(record) {
    return Number.isFinite(record?.thinkStartedAt);
}

export function sessionKeyOf(record) { return record?.sessionKey; }
export function handleOf(record) { return record?.handle; }
export function scopeOf(record) { return record?.scope; }
export function peerIdOf(record) { return record?.peerId; }
export function setForkedSession(record, childId, created) { record.sessionId = childId; record.agent = created.agent; record.handle = created; }

export const PROACTIVE_TURN_SOURCE_KIND = 'qqbot-proactive';
export function isProactivePromptSource(source) {
    return source?.kind === PROACTIVE_TURN_SOURCE_KIND;
}
export function proactiveTurnState() {
    let s = globalThis.__qqProactiveTurnState;
    if (!s || typeof s !== 'object' || !(s.leases instanceof Map) || !(s.humanAt instanceof Map) || !(s.humanActive instanceof Map)) {
        s = { leases: new Map(), humanAt: new Map(), humanActive: new Map(), seq: 0 };
        globalThis.__qqProactiveTurnState = s;
    }
    return s;
}
function turnKey(scope, peerId) {
    return `${String(scope ?? '')}:${String(peerId ?? '')}`;
}
export function noteHumanInboundAt(scope, peerId, at = Date.now()) {
    const s = proactiveTurnState();
    const k = turnKey(scope, peerId);
    const t = Number(at);
    if (Number.isFinite(t) && t > Number(s.humanAt.get(k) || 0)) s.humanAt.set(k, t);
    return t;
}
export function lastHumanInboundAt(scope, peerId) {
    return Number(proactiveTurnState().humanAt.get(turnKey(scope, peerId)) || 0);
}
export function beginHumanTurn(scope, peerId) {
    const s = proactiveTurnState();
    const k = turnKey(scope, peerId);
    s.humanActive.set(k, Number(s.humanActive.get(k) || 0) + 1);
    return { key: k };
}
export function endHumanTurn(ticket) {
    if (!ticket || typeof ticket.key !== 'string') return;
    const s = proactiveTurnState();
    const n = Math.max(0, Number(s.humanActive.get(ticket.key) || 0) - 1);
    if (n <= 0) s.humanActive.delete(ticket.key); else s.humanActive.set(ticket.key, n);
}
export function humanTurnActive(scope, peerId) {
    return Number(proactiveTurnState().humanActive.get(turnKey(scope, peerId)) || 0);
}
export function tryBeginProactiveLease(scope, peerId, sessionId, now = Date.now()) {
    const s = proactiveTurnState();
    const k = turnKey(scope, peerId);
    if (s.leases.has(k)) return null;
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    s.seq = Number(s.seq || 0) + 1;
    const lease = { token: s.seq, key: k, scope: String(scope ?? ''), peerId: String(peerId ?? ''), sessionId: String(sessionId ?? ''), startedAt: now, done, resolve };
    s.leases.set(k, lease);
    return lease;
}
export function endProactiveLease(lease) {
    if (!lease || typeof lease.key !== 'string') return false;
    const s = proactiveTurnState();
    const cur = s.leases.get(lease.key);
    if (cur !== lease) return false;
    s.leases.delete(lease.key);
    try { lease.resolve?.(); } catch {  }
    return true;
}
export function proactiveLeaseOf(scope, peerId) {
    return proactiveTurnState().leases.get(turnKey(scope, peerId)) || null;
}
export function isProactiveLeaseActiveForSession(sessionId) {
    const sid = String(sessionId ?? '');
    if (!sid) return false;
    for (const l of proactiveTurnState().leases.values()) {
        if (String(l.sessionId ?? '') === sid) return true;
    }
    return false;
}
export async function waitForProactiveLease(scope, peerId) {
    const s = proactiveTurnState();
    const k = turnKey(scope, peerId);
    for (;;) {
        const l = s.leases.get(k);
        if (!l) return;
        await l.done;
    }
}
export function resetProactiveTurnState() {
    const s = proactiveTurnState();
    s.leases.clear();
    s.humanAt.clear();
    s.humanActive.clear();
}
