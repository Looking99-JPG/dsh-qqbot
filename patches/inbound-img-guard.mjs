export function evaluateGroupImageGuard({ msg, scope, peerId, wasMentioned, hasImage, askedImage, agentBody, records, logger, env = process.env, deps }) {
    const { inConversationWindow, imgConvMinutes, featureValue, shouldSuppressImageTurn, recordAttendance, noteImageMention, traceInbound, stageNote } = deps;
    let attendanceRecorded = false;
    let imgGroupTrusted = false;
    let imageGuardTurn = false;
    let stop = false;
    let body = agentBody;
    if (scope === 'group') {
        let convRecords = [];
        try { convRecords = [peerId, `${peerId}#proactive`].map((k) => records.getSessionRecord(scope, k)); }
        catch { convRecords = []; }
        const inConversation = convRecords.some((r) => inConversationWindow(r, imgConvMinutes()));
        const imgGateOff = String(env.QQBOT_IMG_GATE ?? '1') === '0';
        imgGroupTrusted = featureValue('images', peerId, false);
        if (!imgGateOff && !imgGroupTrusted && shouldSuppressImageTurn({ scope, mentioned: wasMentioned, hasImage, inConversation, askedImage })) {
            logger.info('[img-guard] group-image non-mention skip');
            try {
                recordAttendance({
                    scope, peerId, senderId: msg.senderId, senderName: msg.senderName,
                    text: String(msg.content ?? ''), rawEventType: msg.rawEventType,
                    attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
                    mixed: /〔[^〕]+〕/.test(String(msg.content ?? '')),
                });
                attendanceRecorded = true;
            } catch {  }
            traceInbound({ ev: 'img', gid: peerId, who: msg.senderId, n: 0, m: wasMentioned, why: 'img-guard-exit', hasImage });
            stageNote('earlyExit', { peer: String(peerId).slice(-8), why: 'img-guard' });
            if (String(env.QQBOT_IMAGE_FREE_MODE ?? '') !== '1') { stop = true; return { stop, imageGuardTurn, attendanceRecorded, imgGroupTrusted, agentBody: body }; }
            logger.warn('[img-guard] FREE-DEBUG admitted (QQBOT_IMAGE_FREE_MODE=1)：图不落盘，出站会被二次拦');
            imageGuardTurn = true;
        }
        if (hasImage && wasMentioned) {
            const spam = noteImageMention({ senderId: msg.senderId });
            if (spam.ignoreImages) {
                body = body.replace(/^.*- Image:.*$/gm, '').trim() || '（发了图）';
                logger.info(`[local-pace] ignore images from ${msg.senderId} (count=${spam.count})`);
            }
        }
    }
    return { stop, imageGuardTurn, attendanceRecorded, imgGroupTrusted, agentBody: body };
}
