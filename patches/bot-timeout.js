export const DEFAULT_MS = 20_000;

export const WRAP_NAMES = [
    'sendMarkdown',
    'sendText',
    'sendPlain',
    'send',
    'sendFile',
    'sendC2C',
    'sendGroup',
    'uploadMedia',
    'uploadFile',
    'recall',
    'recallMessage',   
    'sendMessage',
    'replyMessage',
    'deleteMessage',
    'getMessage',
    'getGroupInfo',
    'getGroupMemberInfo',
    'getChannelInfo',
];

const WRAPPED = new WeakSet();

export function timeoutMs() {
    const raw = process.env.QQBOT_API_TIMEOUT_MS;
    if (raw === undefined || raw === '') return DEFAULT_MS;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_MS;
    return n > 0 ? n : 0;
}

export function withTimeout(promise, label, ms = DEFAULT_MS, logger = null) {
    if (!(ms > 0)) return promise;
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            try {
                logger?.warn?.(`[api-timeout] ${label} 超过 ${ms}ms 未返回 ⇒ 放弃等待（回合不再挂死）`);
            }
            catch {  }
            reject(new Error(`[qqbot-api-timeout] ${label} > ${ms}ms`));
        }, ms);
        try { timer.unref?.(); } catch {  }
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) { try { clearTimeout(timer); } catch {  } }
    });
}

export function wrapBot(bot, logger = null, ms = timeoutMs()) {
    if (!bot || typeof bot !== 'object') return bot;
    if (bot.__qqbotTimeoutWrapped || WRAPPED.has(bot)) return bot;
    if (!(ms > 0)) return bot;
    let wrapped = 0;
    for (const name of WRAP_NAMES) {
        const fn = bot[name];
        if (typeof fn !== 'function') continue;
        try {
            bot[name] = (...args) => withTimeout(
                Promise.resolve().then(() => fn.apply(bot, args)),
                name,
                ms,
                logger,
            );
        }
        catch { continue; }   
        wrapped += 1;
    }
    try {
        Object.defineProperty(bot, '__qqbotTimeoutWrapped', { value: true, enumerable: false, configurable: true });
    }
    catch {  }
    WRAPPED.add(bot);
    try {
        logger?.info?.(`[api-timeout] bot 已包超时：${wrapped} 个方法 / ${ms}ms`);
    }
    catch {  }
    return bot;
}
