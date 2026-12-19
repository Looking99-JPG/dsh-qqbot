import { HOME, appendHome, ensureHome, isWritable, listHome, readHome, todayDiaryPath } from '../features/home-store.js';

export const HOME_TOOL_NAME = 'qqbot_home';

const DESCRIPTION =
    `你自己的家：${HOME}。你的自我档案就放这儿，跨会话留得住。` +
    '三个区：核心/（只读，我是谁和家的规矩，改只走主人批）、自述/（可写：记事.md、日记/YYYY-MM-DD.md、我说过的话.jsonl）、' +
    '他述/（可写，但每行必须写出处：哪句原话、谁说的、哪天）。' +
    '只能追加，不能覆盖或删除；单次 ≤800 字。' +
    'action=list 看目录；action=read 读文件（path 相对家目录，默认 自述/记事.md）；' +
    'action=remember 追加一行（path 默认 自述/记事.md；想写今天日记就传 自述/日记/今天日期.md；' +
    '**写完一段该往 自述/交接.md 留一句「聊到哪、还欠谁什么」，新会话开场读的就是它**）。' +
    '什么时候用：答应过谁什么、发生了什么值得记住的事、对某个人的判断有原话能对上——写；想不起来之前聊过什么——读。' +
    '别把猜测写成事实，别每天写流水账充数。';

export function registerHomeTool(ctx, logger) {
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_home 工具未注册');
        return;
    }
    tools.register({
        name: HOME_TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'read', 'remember'], description: 'list 看目录 / read 读文件 / remember 追加一行' },
                path: { type: 'string', description: '相对家目录的路径，例如 自述/记事.md 或 他述/对谁.md' },
                text: { type: 'string', description: 'remember 时要写的内容（一行，≤800 字）' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        output: {
            schema: { type: 'object', properties: { text: { type: 'string' } } },
            render: (_args, value) => [{ type: 'text', text: value.text }],
        },
        async execute(args) {
            if (process.env.QQBOT_HOME === '0') {
                return { text: '家功能已关闭（QQBOT_HOME=0）。' };
            }
            const action = String(args?.action ?? '').trim();
            const rel = String(args?.path ?? '').trim().replace(/\\/g, '/');
            if (action === 'list') {
                ensureHome();
                return { text: listHome() };
            }
            if (action === 'read') {
                const target = rel || '自述/记事.md';
                const r = readHome(target);
                logger.info(`qqbot_home: read ${target} ok=${r.ok}`);
                return { text: r.ok ? r.text : `⛔ ${r.text}` };
            }
            if (action === 'remember') {
                const target = rel || '自述/记事.md';
                const r = appendHome(target, args?.text);
                logger.info(`qqbot_home: remember ${target} ok=${r.ok}`);
                if (r.ok) return { text: r.text };
                const hint = isWritable(target) ? '' : `（今天日记可写路径：${todayDiaryPath()}）`;
                return { text: `⛔ ${r.text}${hint}` };
            }
            return { text: `不认识的 action：${action}（只支持 list / read / remember）` };
        },
    });
    logger.info('im-qqbot: qqbot_home 工具已注册');
}
