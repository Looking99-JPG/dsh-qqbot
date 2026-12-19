const NAME = 'qqbot_now';

function nowParts(now = new Date()) {
    const bj = new Date(now.getTime() + 8 * 3600_000);
    const iso = bj.toISOString();
    const hhmmss = iso.slice(11, 19);
    const weekday = '日一二三四五六'[bj.getUTCDay()];
    return {
        time: `${iso.slice(0, 10)} ${hhmmss}`,
        date: iso.slice(0, 10),
        clock: hhmmss,
        weekday: `周${weekday}`,
        tz: 'Asia/Shanghai (UTC+8)',
        epochMs: now.getTime(),
    };
}

export function registerTimeTool(ctx, logger) {
    if (process.env.QQBOT_TIME_TOOL === '0') {
        logger.info('im-qqbot: QQBOT_TIME_TOOL=0，qqbot_now 未注册');
        return;
    }
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_now 未注册');
        return;
    }
    tools.register({
        name: NAME,
        description: 'Get the CURRENT local time (Asia/Shanghai, UTC+8) down to the second, plus weekday. '
            + 'Use it whenever someone asks 现在几点 / 今天几号 / 还有多久到某个整点, or when you must not guess the clock. '
            + 'Read-only and exact; never claim you have no clock.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: {
            schema: {
                type: 'object',
                properties: {
                    time: { type: 'string', description: 'YYYY-MM-DD HH:MM:SS（北京时间）' },
                    weekday: { type: 'string' },
                    tz: { type: 'string' },
                    text: { type: 'string' },
                },
                required: ['time', 'text'],
            },
            render: (_a, v) => [{ type: 'text', text: v.text }],
        },
        async execute() {
            const p = nowParts();
            return {
                ...p,
                text: `现在是 ${p.time} ${p.weekday}（${p.tz}）`,
            };
        },
    });
    logger.info('im-qqbot: qqbot_now 工具已注册');
}
