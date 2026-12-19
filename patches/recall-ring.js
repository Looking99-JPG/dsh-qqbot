const MAX_PER_BUCKET = 40;
const TTL_MS = 5 * 60 * 1000;   

const inbox = new Map();
const outbox = new Map();

let botRef = null;
export function setBot(b) {
    if (b && typeof b.recallMessage === 'function') botRef = b;
}
export function getBot() {
    return botRef;
}

const key = (scope, targetId) => `${scope}:${targetId}`;
const trim = (arr, now) => {
    const keep = arr.filter((e) => e && e.msgId && now - e.t <= TTL_MS);
    return keep.slice(-MAX_PER_BUCKET);
};
const clip = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 80);

export function eventTimeMs(t, fallback = Date.now()) {
    if (typeof t === 'number' && Number.isFinite(t)) return (t >= 1e9 && t < 1e11) ? t * 1000 : t;
    if (typeof t === 'string') {
        const s = t.trim();
        if (!s) return fallback;
        if (/^\d+(?:\.\d+)?$/.test(s)) {
            const n = Number(s);
            return (n >= 1e9 && n < 1e11) ? n * 1000 : n;
        }
        const p = Date.parse(s);
        if (Number.isFinite(p)) return p;
    }
    return fallback;
}

export function noteInbound({ scope = 'group', targetId, msgId, senderId, text, t } = {}) {
    if (!targetId || !msgId) return false;
    const k = key(scope, targetId);
    const now = Date.now();
    const arr = trim(inbox.get(k) ?? [], now);
    arr.push({ msgId: String(msgId), senderId: String(senderId ?? ''), text: clip(text), t: eventTimeMs(t, now) });
    inbox.set(k, arr);
    return true;
}

export function noteOutbound({ scope = 'group', targetId, msgId, text, t } = {}) {
    if (!targetId || !msgId) return false;
    const k = key(scope, targetId);
    const now = Date.now();
    const arr = trim(outbox.get(k) ?? [], now);
    arr.push({ msgId: String(msgId), text: clip(text), t: eventTimeMs(t, now) });
    outbox.set(k, arr);
    return true;
}

export function findOwn(scope, targetId) {
    const arr = trim(outbox.get(key(scope, targetId)) ?? [], Date.now());
    outbox.set(key(scope, targetId), arr);
    return arr.length ? arr[arr.length - 1] : null;
}

export function findFrom(scope, targetId, senderHint) {
    const hint = String(senderHint ?? '').trim();
    if (!hint) return null;
    const arr = trim(inbox.get(key(scope, targetId)) ?? [], Date.now());
    inbox.set(key(scope, targetId), arr);
    const exact = arr.filter((e) => e.senderId === hint);
    if (exact.length) return { ...exact[exact.length - 1] };
    if (hint.length < 6) return null;                       
    const loose = arr.filter((e) => e.senderId.endsWith(hint));
    const ids = [...new Set(loose.map((e) => e.senderId))];
    if (ids.length !== 1) return null;                      
    return { ...loose[loose.length - 1] };
}

export function _state() {
    return {
        inbox: [...inbox.entries()].map(([k, v]) => [k, v.length]),
        outbox: [...outbox.entries()].map(([k, v]) => [k, v.length]),
        hasBot: !!botRef,
    };
}

export function _reset() {
    inbox.clear();
    outbox.clear();
    botRef = null;
}
