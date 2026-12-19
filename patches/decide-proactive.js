export const DECIDE_DEFAULTS = Object.freeze({
    startHour: 10,             
    endHour: 22.5,             
    balanceFloor: null,        
    quotaReserve: null,        
    recencyMin: 10,            
    minGapMin: 5,              
    timeZoneOffsetMin: 480,    
});

export function runtimeZoneOffsetMin(d = new Date()) {
    return -d.getTimezoneOffset();
}

export function decideProactive(o = {}) {
    const now = Number(o.now ?? Date.now());
    const offsetMin = Number(o.timeZoneOffsetMin ?? DECIDE_DEFAULTS.timeZoneOffsetMin);
    const localMs = now + offsetMin * 60000;
    const hour = new Date(localMs).getUTCHours() + new Date(localMs).getUTCMinutes() / 60;

    const startHour = Number(o.startHour ?? DECIDE_DEFAULTS.startHour);
    const endHour = Number(o.endHour ?? DECIDE_DEFAULTS.endHour);
    const enabled = o.enabled !== false;
    const balance = o.balance === undefined ? null : o.balance;
    const rawBF = o.balanceFloor === undefined ? DECIDE_DEFAULTS.balanceFloor : o.balanceFloor;
    const balanceFloor = Number.isFinite(Number(rawBF)) ? Number(rawBF) : null;
    const quotaLeft = o.quotaLeft === undefined ? null : o.quotaLeft;
    const rawQR = o.quotaReserve === undefined ? DECIDE_DEFAULTS.quotaReserve : o.quotaReserve;
    const quotaReserve = Number.isFinite(Number(rawQR)) ? Number(rawQR) : null;
    const recencyMin = Number(o.recencyMin ?? DECIDE_DEFAULTS.recencyMin);
    const minGapMin = Number(o.minGapMin ?? DECIDE_DEFAULTS.minGapMin);
    const lastSpokeAt = Number(o.lastSpokeAt ?? 0);
    const skip = (reason) => ({ action: 'skip', reason, peerId: null, rows: [], hour });

    if (hour < startHour || hour >= endHour) return skip('off-hours');
    if (!enabled) return skip('disabled');
    if (balanceFloor !== null && balance !== null && balance !== undefined && Number(balance) < balanceFloor) return skip('balance');
    if (quotaReserve !== null && quotaLeft !== null && quotaLeft !== undefined && Number(quotaLeft) < quotaReserve) return skip('quota');
    const since = now - recencyMin * 60000;
    const recent = (o.messages || []).filter((m) => {
        if (m.scope !== 'group') return false;
        if (!m.text) return false;
        const t = typeof m.t === 'number' ? m.t : Date.parse(m.t);
        return Number.isFinite(t) && t >= since;
    });
    if (!recent.length) return skip('quiet');
    const peerId = recent[recent.length - 1].peerId;
    const rows = recent.filter((m) => String(m.peerId) === String(peerId));
    if (!rows.length) return skip('quiet');
    let lastForPeer = lastSpokeAt;
    if (o.lastSpokeAtByPeer && typeof o.lastSpokeAtByPeer === 'object') {
        const v = o.lastSpokeAtByPeer[peerId];
        lastForPeer = Number.isFinite(Number(v)) ? Number(v) : 0;
    }
    if (minGapMin > 0 && lastForPeer > 0 && now - lastForPeer < minGapMin * 60000) return skip('gap');

    return { action: 'say', reason: 'ok', peerId, rows, hour };
}
