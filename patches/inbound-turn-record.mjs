export function recordTurnAttendance({ msg, scope, peerId, attendanceRecorded, deps }) {
    const { stageNote, recordAttendance, traceInbound } = deps;
    stageNote('preAttendance', { peer: String(peerId).slice(-8) });
    if (!attendanceRecorded) recordAttendance({ scope, peerId, senderId: msg.senderId, senderName: msg.senderName, text: String(msg.content ?? ''), rawEventType: msg.rawEventType, attachments: Array.isArray(msg.attachments) ? msg.attachments : [] });
    traceInbound({ ev: 'attend', scope, gid: peerId, who: msg.senderId, n: String(msg.content ?? '').length });
}

export function noteProfileRefresh({ scope, logger, deps }) {
    const { noteGroupMessageForRefresh } = deps;
    if (scope === 'group') return noteGroupMessageForRefresh(logger);
    return undefined;
}
