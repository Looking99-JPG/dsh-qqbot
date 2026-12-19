export function botOpenid() {
    return String(process.env.QQBOT_BOT_OPENID || 'FAKE0000000000000000000000000002').toUpperCase();
}

export const SELF_NAME = /本鲸|鲸鱼娘|鲸娘/;

export const SECOND_PERSON = /你|你们|妳/;

const AT_MARK_RE = /<qqbot-at-user\b[^>]*?\bid\s*=\s*"([0-9A-Fa-f]{16,})"[^>]*>|<@!?([0-9A-Fa-f]{16,})>?/gi;

export function stripMentions(text) {
    return String(text ?? '')
        .replace(/<qqbot-at-user[^>]*\/?>/gi, ' ')
        .replace(/<@[^>]{1,64}>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function mentionsIn(raw, botId) {
    const out = { self: false, others: [] };
    const want = String(botId || botOpenid()).toUpperCase();
    const src = String(raw ?? '');
    AT_MARK_RE.lastIndex = 0;
    let m;
    while ((m = AT_MARK_RE.exec(src))) {
        const id = String(m[1] || m[2] || '').toUpperCase();
        if (!id) continue;
        if (id === want) out.self = true;
        else if (!out.others.includes(id)) out.others.push(id);
    }
    return out;
}

export function judgeAttribution(text, o = {}) {
    const raw = String(o.raw ?? text ?? '');
    const body = stripMentions(text ?? raw);
    const at = mentionsIn(raw, o.botOpenid);
    if (at.self) return { target: 'self', signal: 'at-self', why: '@ 了本鲸' };
    if (SELF_NAME.test(body)) return { target: 'self', signal: 'self-name', why: '文本里叫了本鲸/鲸鱼娘' };
    if (at.others.length) {
        return { target: 'other', signal: 'at-other', why: '@ 的是群友（openid 尾 ' + at.others[0].slice(-6) + '），不是本鲸' };
    }
    if (SECOND_PERSON.test(body)) {
        if (o.secondPersonToSelf === true) {
            return { target: 'self', signal: 'second-person', why: '有「你/你们」，且调用方按上下文判出这个「你」指本鲸' };
        }
        if (o.secondPersonToSelf === false) {
            return { target: 'other', signal: 'second-person', why: '有「你/你们」，且调用方按上下文判出这个「你」指群友' };
        }
        return { target: 'ambiguous', signal: 'second-person', why: '有「你/你们」，指向谁取决于「这句之前最后说话的是谁」' };
    }
    return { target: 'unknown', signal: 'none', why: '没有指向本鲸的信号（既没 @她、没叫她名字，也没有第二人称）' };
}

export function isDirectedAtSelf(text, o = {}) {
    return judgeAttribution(text, o).target === 'self';
}
