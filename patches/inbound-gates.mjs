const FACE_PLACEHOLDER_RE = /【表情[:：][^】]*】/g;
export function classifyVisualOnly(input = {}) {
    const { text, attachments } = input ?? {};
    const raw = String(text ?? '');
    const placeholders = raw.match(FACE_PLACEHOLDER_RE) ?? [];
    const rest = raw.replace(FACE_PLACEHOLDER_RE, '').replace(/[\s\u200b-\u200d\ufeff]+/g, '');
    if (rest) return { only: false, kind: '' };
    const atts = Array.isArray(attachments) ? attachments : [];
    const hasImage = atts.some((a) => {
        const ct = String(a?.content_type ?? a?.contentType ?? '').toLowerCase();
        if (ct) return ct === 'image' || ct.startsWith('image/');
        return /^https:\/\/multimedia\.nt\.qq\.com\.cn\//.test(String(a?.url ?? ''));
    });
    if (placeholders.length > 0) return { only: true, kind: hasImage ? 'face+image' : 'face' };
    if (hasImage) return { only: true, kind: 'image' };
    return { only: false, kind: '' };
}

export function evaluateContentGuard({ content, scope, peerId, who, logger, traceInbound, guardKind }) {
    const g = guardKind(String(content ?? ''));
    if (g === 'privacy') {
        logger.info('[guard] 命中真人隐私 ⇒ 不回应');
        traceInbound({ ev: 'drop', scope, gid: peerId, who, why: 'guard-privacy' });
        return { action: 'stop', why: 'guard-privacy' };
    }
    if (g === 'porn') {
        logger.info('[guard] 命中涉黄/找片 ⇒ 静默不发');
        traceInbound({ ev: 'drop', scope, gid: peerId, who, why: 'guard-porn-silent' });
        return { action: 'stop', why: 'guard-porn-silent' };
    }
    return { action: 'continue' };
}

export function resolveMention({ mwState, msg, agentBody, scope, peerId, logger }) {
    const mwSaidMention = mwState?.mention?.wasMentioned === true;
    const atEvent = msg.rawEventType === 'GROUP_AT_MESSAGE_CREATE';
    const youTag = /\(@you\)\s*$/.test(String(agentBody ?? ''));
    const wasMentioned = atEvent || youTag;
    if (mwSaidMention && !wasMentioned) {
        try { logger.info(`[mention-guard] 普通群消息被 mentionGate 误报为 @ 她 ⇒ 已忽略 key=${scope}:${peerId}`); } catch {  }
    }
    return { wasMentioned, mwSaidMention, atEvent, youTag };
}

export function decideQuoteNoQuote({ wasMentioned, scope, content }) {
    const bareAck = /^(ok|okay|嗯+|哦+|噢+|哈+|呵+|好+|行|在|6+|对|是|是的|可以|收到|了解|知道了|[\s？?！!。,.，~～]+)$/i
        .test(String(content ?? '').trim());
    return wasMentioned || scope !== 'group' || bareAck;
}

export function classifyImageSignals({ agentBody, attachments, content, wasMentioned, extractImageSources, isImageAttachment, asksAboutImage }) {
    const imageSources = extractImageSources(agentBody);
    const hasImage = imageSources.length > 0 ||
        (Array.isArray(attachments) && attachments.some(isImageAttachment));
    const askedImage = hasImage === true && wasMentioned !== true && asksAboutImage(String(content ?? ''));
    return { imageSources, hasImage, askedImage };
}

export async function evaluateEntryGates(args) {
    const { msg, scope, peerId, wasMentioned, logger, recentVolume, shouldSilence, shouldReplyGroup, markTrigger, layerTrace, loadSpeakGate, appendFileSync,
        nowIso = () => new Date().toISOString(), silentLogPath = 'D:/qqbot-data/QQ群数据/静默日志.jsonl' } = args;
    if (scope === 'group' && !wasMentioned) {
        try {
            const vol = recentVolume(peerId);
            if (shouldSilence({ volume: vol, mentioned: wasMentioned, text: String(msg.content ?? '') })) {
                logger.info(`[busy-silent] 群太活跃（${vol} 条/窗口）⇒ 后台静默：不出声、不进上下文，收集照做`);
                try {
                    appendFileSync(silentLogPath, JSON.stringify({
                        t: nowIso(), peerId, senderId: msg.senderId,
                        volume: vol, text: String(msg.content ?? '').slice(0, 40),
                    }) + '\n');
                } catch {  }
                return { action: 'stop', why: 'busy-silent', volume: vol };
            }
        } catch {  }
    }
    if (scope === 'group') {
        const pace = shouldReplyGroup({ peerId, senderId: msg.senderId, wasMentioned, text: String(msg.content ?? ''), attachments: msg.attachments });
        try { layerTrace('reply-gate', peerId, pace.reply ? 'pass' : 'drop', { scope, short: 'why=' + String(pace.reason ?? '') }); } catch {  }
        if (!pace.reply) {
            logger.info(`[local-pace] skip group msg: ${pace.reason} rawEventType=${msg.rawEventType ?? '?'}`);
            return { action: 'stop', why: 'local-pace', reason: pace.reason };
        }
        try { markTrigger(peerId); } catch {  }
    }
    if (scope === 'group') {
        try {
            const gateMod = await loadSpeakGate();
            if (typeof gateMod?.shouldEnterModel === 'function') {
                let vol = 0;
                try { vol = recentVolume(peerId); } catch { vol = 0; }
                const sg = gateMod.shouldEnterModel({
                    peerId,
                    senderId: msg.senderId,
                    text: String(msg.content ?? ''),
                    mentioned: wasMentioned,
                    volume: vol,
                });
                if (!sg.admit) {
                    const i = sg.info ?? {};
                    const sc = Number(i.score);
                    const p = Number(i.p);
                    try { layerTrace('speak-gate', peerId, 'drop', { scope, short: 'score=' + (Number.isFinite(sc) ? sc.toFixed(1) : '?') + ' why=' + String(i.reason ?? '') }); } catch {  }
                    logger.info(`[speak-gate] 不进模型：score=${Number.isFinite(sc) ? sc.toFixed(1) : '?'}`
                        + ` p=${Number.isFinite(p) ? p.toFixed(2) : '?'} ${i.reason ?? ''}`);
                    return { action: 'stop', why: 'speak-gate', score: Number.isFinite(sc) ? sc : null, p: Number.isFinite(p) ? p : null, reason: i.reason ?? '' };
                }
                try { layerTrace('speak-gate', peerId, 'pass', { scope, short: 'score=' + (Number.isFinite(Number((sg.info ?? {}).score)) ? Number(sg.info.score).toFixed(1) : '?') }); } catch {  }
            }
        }
        catch {  }
    }
    return { action: 'continue' };
}
