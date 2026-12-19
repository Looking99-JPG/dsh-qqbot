import { errorHandler, messageFilter, accessPolicy, mentionGate, contentSanitizer, rateLimiter, slashCommand, typingIndicator, quoteRef, historyBuffer, envelopeFormatter, } from '@tencent-connect/qqbot-nodejs';
import { buildCommandList } from "../commands/index.js";
import { attachmentProcessor } from "../middleware/attachment.js";
import { questionAnswer } from "../middleware/question-answer.js";
import { createMessageHandlingMiddleware } from "../middleware/message-handling.js";
import { getHistoryStore, historyGroupKey } from "../features/history-store.js";
import { entryLogger } from "../media/inbound-entry.js";
import { groupPolicyInjector } from "./group-policy.js";
import { messageSenderName } from "../shared/message-sender-name.js";
export function setupMiddlewares(bot, config, manager, logger) {
    bot.use(entryLogger(logger));
    bot.use(errorHandler());
    bot.use(messageFilter({ skipSelfEcho: false }));
    const mention = mentionGate({ requireMentionInGroup: config.requireMention });
    const limit = rateLimiter();
    bot.use(async (ctx, next) => {
        const service = manager.accountAccess;
        const content = ctx.message.content
            .replaceAll(`<@!${config.appId}>`, '').replaceAll(`<@${config.appId}>`, '').trim();
        if (!service || !content || content.length > 32 || !service.isActivePairCode(content)) {
            await next();
            return;
        }
        await mention(ctx, async () => limit(ctx, async () => {
            try {
                const result = service.beginClaimFromMessage(ctx.replyTarget.scope, ctx.replyTarget.targetId, content, ctx.message.senderId, messageSenderName(ctx.message));
                await ctx.bot.sendText(ctx.replyTarget, result.message);
            }
            catch (err) {
                logger.error(`im-qqbot: 认领处理失败: ${err instanceof Error ? err.message : String(err)}`);
                try {
                    await ctx.bot.sendText(ctx.replyTarget, '⚠️ 认领处理失败，请稍后重试。');
                }
                catch {  }
            }
            ctx.stop('claim-result');
        }));
    });
    bot.use((ctx, next) => {
        const access = manager.accountAccess?.currentAccess() ?? config.access;
        return accessPolicy({
            c2c: { mode: access.c2cMode, allow: access.c2cAllow },
            group: { mode: access.groupMode, allow: access.groupAllow },
            onBlock: (_ctx, reason) => { if (config.debug)
                logger.debug('Access blocked: ' + reason); },
        })(ctx, next);
    });
    bot.use(groupPolicyInjector({ logger }));
    bot.use(historyBuffer({
        limit: config.historyLimit,
        store: getHistoryStore(),
        recordOnSkip: true,
        groupKey: (ctx) => {
            const gid = ctx.message.groupOpenid;
            if (ctx.message.kind !== 'group' || !gid)
                return undefined;
            return historyGroupKey(config.appId, gid);
        },
    }));
    bot.use(mention);
    bot.use(contentSanitizer({
        parseFaceTags: true,
    }));
    bot.use(limit);
    const slash = slashCommand({
        autoHelp: false,
        commands: buildCommandList({ manager, config, logger }),
    });
    bot.use(async (ctx, next) => {
        try {
            if (ctx.message?.kind === 'group' && String(ctx.message.content ?? '').trim().startsWith('/') && ctx.message.rawEventType !== 'GROUP_AT_MESSAGE_CREATE') {
                ctx.message.rawEventType = 'GROUP_AT_MESSAGE_CREATE';
            }
        } catch {  }
        return next();
    });
    bot.use(slash.middleware);
    bot.use(async (ctx, next) => {
        if (ctx.message.content.trim().startsWith('/')) {
            const service = manager.accountAccess;
            const error = service ? service.commandAccessError(ctx.message.senderId) : '斜杠命令服务尚未就绪。';
            await ctx.bot.sendText(ctx.replyTarget, error ?? '未知命令，请发送 /bot-help 查看可用命令。');
            ctx.stop(error ? 'slash-command-access-denied' : 'unknown-command');
            return;
        }
        await next();
    });
    bot.use(questionAnswer(manager));
    const handling = createMessageHandlingMiddleware(config);
    if (handling)
        bot.use(handling);
    bot.use(typingIndicator());
    bot.use(quoteRef({
        maxSize: 500,
        preferMsgElements: true,
    }));
    bot.use(attachmentProcessor(config, logger));
    bot.use(envelopeFormatter({
        historyLimit: config.historyLimit,
        includeQuote: true,
        includeSender: true,
    }));
}
//# sourceMappingURL=middleware-setup.js.map
