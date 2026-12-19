import { effective, setPref, resetSelf, pending, approvedNames, ENUMS } from './prefs.js';

const NAME = 'qqbot_prefs';

export function registerPrefsTool(ctx, logger) {
    if (process.env.QQBOT_PREFS === '0') {
        logger.info('im-qqbot: QQBOT_PREFS=0，qqbot_prefs 未注册');
        return;
    }
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_prefs 未注册');
        return;
    }
    tools.register({
        name: NAME,
        description: 'Read or change YOUR OWN expression preferences (closed set): reply_len(短|中|长), sarcasm(0-3), '
            + 'proactive_level(0|1), priority (names only from the owner-approved member list). '
            + 'Changes are recorded with a 7-day shadow period before taking effect, and the owner can override at any time. '
            + 'You CANNOT change rules, boundaries, or delete memory with this tool.',
        parameters: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['get', 'set', 'reset'], description: 'get 看当前生效值；set 记一条；reset 清掉自己设的' },
                key: { type: 'string', enum: ['reply_len', 'sarcasm', 'proactive_level', 'priority'], description: 'set 时必填' },
                value: { description: 'set 时的值：reply_len=短|中|长；sarcasm=0~3；proactive_level=0|1；priority=名字数组' },
                why: { type: 'string', description: '一句理由（会留痕）' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    ok: { type: 'boolean' },
                    text: { type: 'string' },
                    prefs: { type: 'string' },
                    pending: { type: 'string' },
                    approved: { type: 'string' },
                },
                required: ['ok', 'text'],
            },
            render: (_a, v) => [{ type: 'text', text: v.text + (v.prefs ? `\n当前：${v.prefs}` : '') + (v.pending ? `\n影子期：${v.pending}` : '') }],
        },
        async execute(args) {
            const action = String(args?.action ?? 'get');
            if (action === 'get') {
                const e = effective();
                return {
                    ok: true,
                    text: '当前生效偏好',
                    prefs: `回复 ${e.reply_len}｜阴阳 ${e.sarcasm}/3｜主动 ${e.proactive_level}｜优先记 ${e.priority.length ? e.priority.join('、') : '无'}`,
                    pending: pending().map((p) => `${p.key}=${p.value}（到 ${String(p.shadowUntil).slice(0, 10)}）`).join('；'),
                    approved: [...approvedNames()].slice(0, 30).join('、'),
                };
            }
            if (action === 'reset') return { ...resetSelf(String(args?.why ?? '')), prefs: '' };
            const key = String(args?.key ?? '');
            if (!key) return { ok: false, text: 'set 要给 key（reply_len / sarcasm / proactive_level / priority）' };
            const v = args?.value;
            const r = setPref(key, v, String(args?.why ?? ''));
            if (!r.ok) return { ok: false, text: r.text };
            const e = effective();
            return {
                ok: true,
                text: r.text,
                prefs: `回复 ${e.reply_len}｜阴阳 ${e.sarcasm}/3｜主动 ${e.proactive_level}`,
                pending: pending().map((p) => `${p.key}=${p.value}（到 ${String(p.shadowUntil).slice(0, 10)}）`).join('；'),
            };
        },
    });
    logger.info('im-qqbot: qqbot_prefs 工具已注册 · 枚举 reply_len=' + ENUMS.reply_len.join('/'));
}
