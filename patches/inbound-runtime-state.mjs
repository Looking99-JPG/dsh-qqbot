export const RUNTIME_STATE_KEYS = Object.freeze({
    groupScope: '__qqGroupScope',
    imgGuard: '__qqImgGuard',
    thinkFloor: '__qqThinkFloor',
    injectedText: '__qqInjectedText',
    wfSenderByAgent: '__wfSenderByAgent',
});

let groupScope = '';
let imgGuard = null;
let thinkFloor = null;
let injectedText = null;
let wfSenderByAgent = null;

function liveMap(key) {
    let m = globalThis[key];
    if (!(m instanceof Map)) {
        m = new Map();
        globalThis[key] = m;
    }
    return m;
}
function liveWeakMap(key) {
    let m = globalThis[key];
    if (!(m instanceof WeakMap)) {
        m = new WeakMap();
        globalThis[key] = m;
    }
    return m;
}

function refMap(key, fallback) {
    const live = globalThis[key];
    if (live instanceof Map) return live;
    return fallback instanceof Map ? fallback : null;
}
function refWeakMap(key, fallback) {
    const live = globalThis[key];
    if (live instanceof WeakMap) return live;
    return fallback instanceof WeakMap ? fallback : null;
}

export function publishGroupScope(value) {
    groupScope = String(value ?? '');
    globalThis[RUNTIME_STATE_KEYS.groupScope] = groupScope;
    return groupScope;
}
export function currentGroupScope() {
    const live = globalThis[RUNTIME_STATE_KEYS.groupScope];
    return live !== undefined ? live : groupScope;
}

export function armImageGuard(sessionId, why) {
    const m = liveMap(RUNTIME_STATE_KEYS.imgGuard);
    imgGuard = m;
    m.set(sessionId, why);
    return m;
}
export function peekImgGuard(sessionId) {
    const m = refMap(RUNTIME_STATE_KEYS.imgGuard, imgGuard);
    return m ? m.get(sessionId) : undefined;
}
export function consumeImgGuard(sessionId) {
    const m = refMap(RUNTIME_STATE_KEYS.imgGuard, imgGuard);
    if (!m || !sessionId || !m.has(sessionId)) return { hit: false };
    const why = m.get(sessionId);
    m.delete(sessionId);
    return { hit: true, why };
}

export function rememberWfSender(agent, senderId) {
    const m = liveWeakMap(RUNTIME_STATE_KEYS.wfSenderByAgent);
    wfSenderByAgent = m;
    m.set(agent, String(senderId ?? ''));
    return m;
}
export function peekWfSender(agent) {
    try {
        const m = refWeakMap(RUNTIME_STATE_KEYS.wfSenderByAgent, wfSenderByAgent);
        return m ? (m.get(agent) ?? '') : '';
    }
    catch { return ''; }
}

export function noteThinkFloor(sessionId, at, floor) {
    const m = liveMap(RUNTIME_STATE_KEYS.thinkFloor);
    thinkFloor = m;
    m.set(sessionId, { at, floor });
    if (m.size > 64) {
        m.delete(m.keys().next().value);
    }
    return m;
}
export function peekThinkFloor(sessionId) {
    const m = refMap(RUNTIME_STATE_KEYS.thinkFloor, thinkFloor);
    return m ? m.get(sessionId) : undefined;
}
export function takeThinkFloor(sessionId) {
    const m = refMap(RUNTIME_STATE_KEYS.thinkFloor, thinkFloor);
    if (!m || !sessionId || !m.has(sessionId)) return undefined;
    const v = m.get(sessionId);
    m.delete(sessionId);
    return v;
}

export function noteInjectedText(scope, peerId, text, at) {
    const m = liveMap(RUNTIME_STATE_KEYS.injectedText);
    injectedText = m;
    const rec = { at, text: String(text ?? '') };
    m.set(`${scope}:${peerId}`, rec);
    return rec;
}
export function peekInjectedText(scope, peerId) {
    return peekInjectedTextByKey(`${scope}:${peerId}`);
}
export function peekInjectedTextByKey(key) {
    const m = refMap(RUNTIME_STATE_KEYS.injectedText, injectedText);
    return m ? m.get(key) : undefined;
}
