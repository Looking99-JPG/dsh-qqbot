export const QUOTE_WHY = Object.freeze({
    NAMED: 'named',
    TRIGGER: 'trigger-question',
    RECENT: 'recent-question',
    NONE: 'none',
});

const QMARK = /[?？]/;
const QWORD = /[吗么咋多少哪几]/;

export function isQuestion(text) {
    const t = String(text ?? '').trim();
    if (!t) return false;
    return QMARK.test(t) || QWORD.test(t);
}

function nameOf(e) {
    const n = e?.senderName ?? e?.nick ?? e?.name ?? '';
    return String(n ?? '').trim();
}

function idOf(e) {
    const id = e?.msgId ?? e?.messageId ?? '';
    return String(id ?? '').trim();
}

export function pickNamedEntry(replyText, recent) {
    const text = String(replyText ?? '');
    if (!text || !Array.isArray(recent) || recent.length === 0) return null;
    let best = null;   
    const seen = new Set();
    for (const e of recent) {
        const n = nameOf(e);
        if (n.length < 2 || seen.has(n)) continue;
        seen.add(n);
        const chars = Array.from(n);
        for (let len = chars.length; len >= 2 && (best === null || len >= best.len); len--) {
            let hit = null;
            for (let i = 0; i + len <= chars.length; i++) {
                const frag = chars.slice(i, i + len).join('');
                if (text.includes(frag)) { hit = frag; break; }
            }
            if (!hit) continue;
            const full = hit === n;
            const cand = { name: n, frag: hit, len, full };
            if (!best || cand.len > best.len || (cand.len === best.len && cand.full && !best.full)) best = cand;
            break;
        }
    }
    if (!best) return null;
    for (let i = recent.length - 1; i >= 0; i--) {
        const e = recent[i];
        if (nameOf(e) !== best.name || !idOf(e)) continue;
        return { entry: e, name: best.name, frag: best.frag };
    }
    return null;
}

export function chooseQuoteTarget(input) {
    const { replyText = '', trigger = null, recent = [] } = input ?? {};
    const list = Array.isArray(recent) ? recent : [];
    try {
        const named = pickNamedEntry(replyText, list);
        if (named) return { quoteMsgId: null, mentionName: named.name, why: QUOTE_WHY.NAMED };


        let seen = 0;
        for (let i = list.length - 1; i >= 0 && seen < 5; i--) {
            const e = list[i];
            if (e?.self === true) continue;      
            seen += 1;
            if (!isQuestion(e?.text)) continue;
            const id = idOf(e);
            if (!id) continue;
            continue;   
        }

        return { quoteMsgId: null, mentionName: null, why: QUOTE_WHY.NONE };
    }
    catch {
        return { quoteMsgId: null, mentionName: null, why: QUOTE_WHY.NONE };
    }
}

export default chooseQuoteTarget;
