function eventMs(raw, fallback) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return (raw >= 1e9 && raw < 1e11) ? raw * 1000 : raw;
    if (typeof raw === 'string') {
        const s = raw.trim();
        if (/^\d+(?:\.\d+)?$/.test(s)) { const n = Number(s); return (n >= 1e9 && n < 1e11) ? n * 1000 : n; }
        const p = Date.parse(s);
        if (Number.isFinite(p)) return p;
    }
    return fallback;
}

export function prepareQuotePlan({ scope, peerId, msg, replyTarget, bot, noteQuoteRecent, quoteRecentOf, QUOTE_PLANS, installQuoteHook, now = Date.now() } = {}) {
    try {
        const trigId = String(msg?.messageId ?? '');
        const trigText = String(msg?.content ?? '');
        if (scope === 'group' && trigId) {
            noteQuoteRecent?.(peerId, {
                msgId: trigId,
                senderId: String(msg.senderId ?? ''),
                senderName: String(msg.senderName ?? ''),
                text: trigText,
                t: eventMs(msg?.timestamp, now),
            });
        }
        if (scope === 'group') {
            QUOTE_PLANS?.set(peerId, {
                t: now,
                trigger: { msgId: trigId, senderId: String(msg.senderId ?? ''), senderName: String(msg.senderName ?? ''), text: trigText },
                recent: quoteRecentOf?.(peerId),
                target: replyTarget,
                decided: false,
            });
            installQuoteHook?.(bot);
        }
    } catch {  }
}
