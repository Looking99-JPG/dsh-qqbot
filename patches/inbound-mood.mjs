export async function collectMood({ msg, scope, peerId, wasMentioned, replyTarget, logger, env = process.env, conflictSeen = undefined, deps }) {
    const { masterOpenid, insultFallbackGate, bindLlm, classifyInsult, updateMood, bumpAnger, stateLine, selfAffectLine, LINES, personaHint, jokeHint, desireHint, crossGroupBrief, echoHint, pendingQuestionHint, layerTrace } = deps;
    let __isOwner = false;
    try { __isOwner = String(msg.senderId ?? '') === String(masterOpenid() ?? ''); } catch { __isOwner = false; }
    let __semanticInsult = false;
    try {
        if (insultFallbackGate({ text: String(msg.content ?? ''), wasMentioned, isOwner: __isOwner })) {
            bindLlm();
            __semanticInsult = await classifyInsult({ text: String(msg.content ?? ''), peerId, senderId: msg.senderId });
        }
    } catch { __semanticInsult = false; }
    const mood0 = updateMood({
        senderId: msg.senderId,
        text: String(msg.content ?? ''),
        wasMentioned,
        isOwner: __isOwner,
    });
    if (__semanticInsult) {
        try {
            if (!String(mood0).includes('〔心情〕') && !(conflictSeen && conflictSeen.hit === true)) bumpAnger(msg.senderId, 20);
        } catch {  }
        if (deps && typeof deps.noteSemanticConflict === 'function') { try { deps.noteSemanticConflict({ peerId, senderId: msg.senderId, alreadyHit: conflictSeen && conflictSeen.hit === true }); } catch {  } }
    }
    let mood = mood0;
    if (String(env.QQBOT_DUALAFFECT ?? '1') !== '0') {
        try { const sl = stateLine(msg.senderId); if (sl) mood = sl + mood0; } catch {  }
    }
    try { const sa = selfAffectLine(); if (sa) mood = sa + mood; } catch {  }
    try {
        const bare = !String(msg.content ?? '')
            .replace(/<@[^>]*>/g, '')
            .replace(/<qqbot-at-user[^>]*>/gi, '')
            .trim();
        if (bare && wasMentioned) {
            mood = LINES.emptyAtHint + mood;
        }
    } catch {  }
    try {
        const ph = personaHint(String(msg.content ?? ''));
        if (ph) {
            mood = ph + mood;
            layerTrace('persona', peerId, 'hit', { scope, short: ph });
        }
    } catch {  }
    try {
        const jh = jokeHint(String(msg.content ?? ''), { peerId });
        if (jh) { mood = jh + mood; logger.info('[joke] 玩笑场提示已注入'); }
        if (jh) layerTrace('joke', peerId, 'injected', { scope, short: jh });
    } catch {  }
    try { const dh = desireHint(String(msg.content ?? '')); if (dh) mood = dh + mood; } catch {  }
    if (scope === 'group') {
        try { const cg = crossGroupBrief(msg.groupOpenid ?? msg.senderId ?? ''); if (cg) mood = cg + mood; } catch {  }
        try { const eh = echoHint(msg.groupOpenid ?? ''); if (eh) mood = eh + mood; } catch {  }
        try {
            const pq = pendingQuestionHint({ groupId: msg.groupOpenid ?? '', currentText: String(msg.content ?? '') });
            if (pq) {
                mood = pq + mood;
                try { replyTarget.noQuote = true; } catch {  }
                logger.info('[pending-q] 已挂上一句未答的问题（本轮不挂引用）');
            }
        } catch {  }
    }
    return { mood, isOwner: __isOwner, semanticInsult: __semanticInsult };
}
