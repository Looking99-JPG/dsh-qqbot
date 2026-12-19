export const STOP_GATE_PREFIX = 'stop-gate:';

export const COMPLETION_PATTERNS = [
    { id: 'arrived', re: /到了(?:没|吗|没有)/ },
    { id: 'done', re: /好了(?:没|吗|没有)/ },
    { id: 'finished', re: /完了(?:没|吗|没有)/ },
    { id: 'moved', re: /搬好了没|安顿好了没|搬过去安顿好了没/ },
    { id: 'taskdone', re: /搞定(?:了没|了吗|没)/ },
    { id: 'smooth', re: /(?:还)?顺利(?:吗|不顺利|么)/ },
    { id: 'okay', re: /还行吧/ },
    { id: 'adapt', re: /适应(?:了没|了吗|得怎么样)/ },
];

const NEG_BEFORE = /(?:还没|都没|并没有|也没有|没|未)$/;

function isNegatedStatement(text, idx) {
    return NEG_BEFORE.test(String(text).slice(Math.max(0, idx - 3), idx));
}

export function isCompletionPreset(text) {
    if (typeof text !== 'string' || text === '') return false;
    for (const p of COMPLETION_PATTERNS) {
        const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g');
        for (const m of text.matchAll(re)) {
            if (!isNegatedStatement(text, m.index ?? 0)) return true;
        }
    }
    return false;
}

const AT_TAG = /<\s*qqbot-at-user/i;
const AT_ANGLE = /<\s*@[A-Za-z0-9_]/;
const AT_MENTION = /(?:^|[\s\u3000（(【「『《\[,，、:：;；/\\|])@[A-Za-z0-9_\u3400-\u9fff]/;

export function hasAt(text) {
    if (typeof text !== 'string' || text === '') return false;
    return AT_TAG.test(text) || AT_ANGLE.test(text) || AT_MENTION.test(text);
}

export function proactiveStopGate({ text, proactive } = {}) {
    if (typeof text !== 'string' || text.trim() === '') {
        return { drop: true, why: STOP_GATE_PREFIX + 'empty' };
    }
    if (!proactive) return { drop: false, why: '' };
    const t = text.trim();
    if (isCompletionPreset(t)) return { drop: true, why: STOP_GATE_PREFIX + 'completion' };
    if (hasAt(t)) return { drop: true, why: STOP_GATE_PREFIX + 'at' };
    return { drop: false, why: '' };
}

export function isStopGateReason(reason) {
    return String(reason ?? '').startsWith(STOP_GATE_PREFIX);
}
