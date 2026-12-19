const defaultImportCommand = (spec) => import(spec);

export async function sendGameReply(bot, replyTarget, text, keyboard, logger, name, deps) {
    const { sendResolvedMarkdown, sendNoticeText } = deps;
    if (!keyboard) {
        await sendResolvedMarkdown(bot, replyTarget, text, { notice: true });
        return;
    }
    try {
        await sendResolvedMarkdown(bot, replyTarget, text, { notice: true, keyboard });
        return;
    }
    catch (err) {
        logger.warn(`[${name}] 带键盘发送失败，降级纯 markdown: ` + (err instanceof Error ? err.message : String(err)));
    }
    try {
        await sendResolvedMarkdown(bot, replyTarget, text, { notice: true });
    }
    catch (err) {
        logger.warn(`[${name}] markdown 也失败，降级纯文本: ` + (err instanceof Error ? err.message : String(err)));
        await sendNoticeText(bot, replyTarget, text).catch(() => { });
    }
}

function kindOfSubcommand(sub) {
    return /^(修炼|面板|panel)$/.test(sub) ? 'cultivate'
        : /^(孵蛋|蛋|egg)$/.test(sub) ? 'egg'
            : /^(蛋箱|box)$/.test(sub) ? 'eggbox'
                : /^(宠物|宠|pet)$/.test(sub) ? 'pet'
                    : /^(技能|技|skill)$/.test(sub) ? 'skill'
                        : /^(转生|zs|重生)$/.test(sub) ? 'zs'
                            : /^(布阵|阵容|lineup)$/.test(sub) ? 'lineup'
                                : /^(图鉴|collection)$/.test(sub) ? 'collection'
                                    : /^(争霸|赛季|battle)$/.test(sub) ? 'battle'
                                        : /^(英雄|hero)$/.test(sub) ? 'hero'
                                            : /^(营地|camp)$/.test(sub) ? 'camp'
                                                : /^(转世|rebirth)$/.test(sub) ? 'rebirth'
                                                    : 'main';
}

export function createDirectCommandDispatcher(deps) {
    const { sendResolvedMarkdown, sendNoticeText, importCommand = defaultImportCommand, gamesOnFor = () => false, now = Date.now, globalObject = globalThis } = deps;
    const btnDup = new Map();   
    function legacyBtnDup() {
        try {
            let m = globalObject.__btnDup;
            if (m === undefined || m === null) { m = new Map(); globalObject.__btnDup = m; }
            return m instanceof Map ? m : null;
        }
        catch { return null; }
    }
    const send = (bot, replyTarget, text, keyboard, logger, name) => sendGameReply(bot, replyTarget, text, keyboard, logger, name, { sendResolvedMarkdown, sendNoticeText });
    async function dispatch({ msg, scope, peerId, bot, replyTarget, manager, config, logger, env = process.env }) {
        let __commandMode;
        try { __commandMode = manager?.accountAccess?.currentAccess?.()?.commandMode; }
        catch (e) { try { logger?.warn?.('[cmd-direct] 读取 commandMode 失败（按旧行为继续）: ' + (e instanceof Error ? e.message : String(e))); } catch {  } }
        if (__commandMode === 'disabled') {
            try { logger?.info?.('[cmd-direct] commandMode=disabled：直通命令不执行，交回普通消息链'); } catch {  }
            return { handled: false };
        }
        const SUSHI_ON = !/^(0|off|false)$/i.test(String(env.QQBOT_SUSHI ?? '1').trim());
        const GAMES_DIRECT_ON = env.QQBOT_GAMES === '1' && scope === 'group' && gamesOnFor(peerId);
        const SUSHI_DIRECT_ON = SUSHI_ON && (scope === 'group' || scope === 'c2c');
        const XUANXUE_DIRECT_ON = String(env.QQBOT_XUANXUE ?? '1') !== '0' && scope === 'group';
        if (!(GAMES_DIRECT_ON || SUSHI_DIRECT_ON || XUANXUE_DIRECT_ON)) return { handled: false };
        const GAME_DIRECT = [
            ...(GAMES_DIRECT_ON ? [
                { re: /^\/(深渊|abyss)(?:\s+([\s\S]*))?$/i, mod: '../commands/abyss.js', fn: 'abyssCommand', kb: 'buildAbyssKeyboard', name: '深渊' },
                { re: /^\/(修仙|xiuxian)(?:\s+([\s\S]*))?$/i, mod: '../commands/xiuxian.js', fn: 'xiuxianCommand', kb: 'buildXiuxianKeyboard', name: '修仙' },
                { re: /^\/(神兽|shenshou)(?:\s+([\s\S]*))?$/i, mod: '../commands/xiuxian.js', fn: 'xiuxianCommand', kb: 'buildXiuxianKeyboard', name: '神兽' },
            ] : []),
            ...(SUSHI_DIRECT_ON ? [
                { re: /^[\/／.。]?(滨寿司|binshousi|sushi)([\s\S]*)$/i, mod: '../commands/sushi.js', fn: 'sushiCommand', name: '滨寿司' },
                { re: /^[\/／.。]?(滨了几次|滨了)([\s\S]*)$/i, mod: '../commands/sushi.js', fn: 'sushiCommand', name: '滨了几次' },
                { re: /^[\/／.。]?(点菜|再来一盘|再来|继续点)([\s\S]*)$/i, mod: '../commands/sushi.js', fn: 'sushiCommand', name: '滨寿司', guard: 'eating' },
            ] : []),
            ...(XUANXUE_DIRECT_ON ? [
                { re: /^[\/／](黄历|huangli)(?:\s+(\d{4}-\d{2}-\d{2}))?$/i, mod: '../commands/xuanxue.js', fn: 'xuanxueCommand', name: '黄历' },
                { re: /^[\/／](起卦|meihua)(?:\s+(\d{1,3},\d{1,3},\d{1,3}))?$/i, mod: '../commands/xuanxue.js', fn: 'xuanxueCommand', name: '起卦' },
                { re: /^[\/／](八字|bazi)(?:\s+(\S{1,6}))?$/i, mod: '../commands/xuanxue.js', fn: 'xuanxueCommand', name: '八字' },
            ] : []),
        ];
        const contentText = String(msg.content ?? '').trim();
        for (const g of GAME_DIRECT) {
            const m = g.re.exec(contentText);
            if (!m) continue;
            try {
                const mod = await importCommand(g.mod);
                if (g.guard === 'eating' && typeof mod.isEating === 'function' && !mod.isEating(msg.senderId)) {
                    logger.info(`[${g.name}] 泛词「${String(contentText).slice(0, 8)}」未就餐，放行给模型`);
                    continue;
                }
                const raw = (m[2] ?? '').trim();
                const out = await mod[g.fn]({ manager, config }).handler({
                    message: msg,
                    command: { name: g.name, args: raw ? raw.split(/\s+/) : [], raw },
                });
                let keyboard;
                if (g.kb && typeof mod[g.kb] === 'function') {
                    try {
                        const sub = String(raw.split(/\s+/)[0] ?? '').trim();
                        const kind = kindOfSubcommand(sub);
                        keyboard = mod[g.kb](msg.senderId, kind, undefined, msg.groupOpenid ?? msg.senderId);
                    }
                    catch (kbErr) {
                        logger.warn(`[${g.name}] 键盘构建失败，只发文字: ` + (kbErr instanceof Error ? kbErr.message : String(kbErr)));
                    }
                }
                if (!String(out ?? '').trim()) {
                    logger.info('[' + g.name + '] 冷期内静默，不发包');
                    return { handled: true, outcome: 'silent-cold', name: g.name };
                }
                {
                    const __k = String(msg.senderId) + '|' + String(out);
                    const __now = now();
                    const __legacy = legacyBtnDup();
                    const __last = (__legacy ?? btnDup).get(__k);
                    if (__last && __now - __last < 60000) {
                        logger.info(`[${g.name}] 重复回包已抑制（同一人+同一文案 60s 内）`);
                        return { handled: true, outcome: 'dup-suppressed', name: g.name };
                    }
                    btnDup.set(__k, __now);
                    if (__legacy) { try { __legacy.set(__k, __now); } catch {  } }
                    if (btnDup.size > 200) { for (const [__kk, __tt] of btnDup) { if (__now - __tt > 300000) btnDup.delete(__kk); } }
                    if (__legacy && __legacy.size > 200) { for (const [__kk, __tt] of __legacy) { if (__now - __tt > 300000) __legacy.delete(__kk); } }
                }
                await send(bot, replyTarget, String(out), keyboard, logger, g.name);
            }
            catch (e) {
                logger.warn(`[${g.name}] 直通失败: ` + (e instanceof Error ? e.message : String(e)));
                await sendResolvedMarkdown(bot, replyTarget, `⚠️ ${g.name}出错了，稍后再试`, { notice: true }).catch(() => { });
                return { handled: true, outcome: 'error', name: g.name };
            }
            return { handled: true, outcome: 'sent', name: g.name };
        }
        return { handled: false };
    }
    return { dispatch, _btnDupTable: btnDup };
}
