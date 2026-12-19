export async function collectInboundContext({
    msg, scope, peerId, wasMentioned, agentBody, record, isOwner, imageGuardTurn, imgGroupTrusted, hasImage, askedImage,
    scopeRule, substanceRule, ctx, env = process.env, nowIso = () => new Date().toISOString(), deps,
}) {
    const {
        prefsLine, wantsDirectives, directivesLine, homeBrief, sessionIdentityOf, lastSayOf, topicHint, clockLine, routeHint, appendFileSync, logger, layerTrace,
        joinHint, lexiconHint, loadGengwiki, memLine, autoRecallLine, homeGlanceLine, loadAutotool, inlineImageBlocks, imagePersistenceAllowed, traceInbound, composeImageNote, noImageHint,
        termHintFor, styleExpLine, groupRuleLine, onceFor, groupProfileBlock, dutyHint, abstractHint, abstractLevel, abstractRule,
    } = deps;
    const INJECTION_LOG = 'D:/qqbot-data/QQ群数据/injection-log.jsonl';
    let prefs = '';
    try { prefs = prefsLine(); } catch { prefs = ''; }
    let rules = '';
    try {
        const rulesGate = String(env.QQBOT_DIRECTIVES_ONDEMAND ?? '1') !== '0';
        if (!rulesGate || wantsDirectives(String(msg.content ?? ''))) rules = directivesLine();
    } catch { rules = ''; }
    const __home = sessionIdentityOf(record);
    const home = homeBrief(__home.sessionId, { scope, isOwner, key: __home.sessionKey });
    if (home) logger.info(`[home] 家简报已注入 session=${__home.sessionId} ${home.length}B`);
    let drift = '';
    try {
        const __ls = lastSayOf(record);
        const th = topicHint({ currentText: String(msg.content ?? ''), lastSay: __ls.lastSay, lastSayAt: __ls.lastSayAt });
        if (th.drift) { drift = th.note; logger.info('[topic] 判定换话题（重合 ' + th.ratio.toFixed(2) + '）'); }
    } catch { drift = ''; }
    let today = '';
    try { const clk = clockLine(); today = clk ? clk + '\n' : ''; } catch { today = ''; }
    let route = '';
    try {
        const rh = routeHint(String(msg.content ?? ''));
        if (rh) {
            route = rh.line;
            try {
                appendFileSync('D:/qqbot-data/QQ群数据/路由日志.jsonl', JSON.stringify({
                    t: nowIso(), kind: rh.kind, scope, peerId,
                    senderId: msg.senderId, text: String(msg.content ?? '').slice(0, 40),
                }) + '\n');
            } catch {  }
            logger.info(`[route] 路引已注入 kind=${rh.kind}`);
        }
    }
    catch { route = ''; }
    let join = '';
    try {
        const jh = joinHint({
            text: String(msg.content ?? ''),
            mentioned: wasMentioned === true,
            mentions: Array.isArray(msg.mentions) ? msg.mentions : [],
            lastSayAt: lastSayOf(record).lastSayAt,
        });
        if (jh.note) { join = jh.note + '\n'; logger.info(`[join] 场合=${jh.scene}（${jh.why}）`); }
    } catch { join = ''; }
    let lex = '';
    try { lex = lexiconHint(String(msg.content ?? '')); } catch { lex = ''; }
    if (lex) logger.info(`[lexicon] 已注入 ${lex.split('\n').length - 1} 条`);
    let gengwiki = '';
    try {
        const gw = await loadGengwiki();
        gengwiki = await gw.gengwikiHint(String(msg.content ?? ''), { logger });
        if (gengwiki) {
            logger.info(`[gengwiki] 自动提示已注入 ${gengwiki.length}B`);
            try {
                appendFileSync(env.QQBOT_INJECTION_LOG || INJECTION_LOG,
                    JSON.stringify({ t: nowIso(), type: 'gengwiki', scope, peerId, len: gengwiki.length }) + '\n');
            } catch {  }
        }
    } catch (e) {
        logger.warn('[gengwiki] 自动提示跳过（不影响回复）: ' + ((e && e.message) || e));
        gengwiki = '';
    }
    const mem = await memLine({ text: String(msg.content ?? ''), senderId: msg.senderId, scope, peerId, logger });
    const autoRecall = await autoRecallLine({ text: String(msg.content ?? ""), peerId, scope, logger });
    try {
        if (autoRecall) {
            appendFileSync(env.QQBOT_INJECTION_LOG || INJECTION_LOG,
                JSON.stringify({ t: nowIso(), type: 'auto-recall', scope, peerId, len: autoRecall.length, head: autoRecall.slice(0, 40) }) + '\n');
        }
    } catch {  }
    const homeGlance = homeGlanceLine({ text: String(msg.content ?? ""), peerId, logger });
    try {
        if (homeGlance) {
            appendFileSync(env.QQBOT_INJECTION_LOG || INJECTION_LOG,
                JSON.stringify({ t: nowIso(), type: 'home-glance', scope, peerId, len: homeGlance.length, head: homeGlance.slice(0, 40) }) + '\n');
        }
    } catch {  }
    let autotool = '';
    try {
        const m = await loadAutotool();
        autotool = await m.autotoolLine({ text: String(msg.content ?? ""), peerId, scope, logger });
    } catch (e) {
        try { logger.warn('autotool mount: ' + ((e && e.message) || e)); } catch { }
    }
    let imageBlocks = [];
    let imageNote = '';
    try {
        const img = await inlineImageBlocks({
            text: agentBody,
            askText: String(msg.content ?? ''),
            ctx: ctx,
            logger,
            allowPersistence: imagePersistenceAllowed({ scope, mentioned: wasMentioned, askedImage, imageGuardTurn, imgGroupTrusted }),
            followUp: scope === 'group' ? { peerId, senderId: msg.senderId } : null,
            groupImagesTrusted: imgGroupTrusted === true,
        });
        imageBlocks = img.blocks;
        imageNote = img.note;
        if (img.ok || img.skipped.length) logger.info(`[image] 本轮进上下文 ${img.ok} 张` + (img.skipped.length ? `，跳过 ${img.skipped.length}（${img.skipped[0].why}）` : ''));
        traceInbound({ ev: 'img', gid: peerId, who: msg.senderId, n: imageBlocks.length, m: wasMentioned, why: `in=${img.ok} skip=${img.skipped.length} out=${img.why || '?'}${img.skipped[0]?.why ? ':' + img.skipped[0].why : ''}`, hasImage });
    } catch (e) {
        logger.warn('[image] 内联失败（已退回纯文本）: ' + (e instanceof Error ? e.message : String(e)));
    }
    imageNote = composeImageNote({ imageNote, imageBlocks, hasImage, content: String(msg.content ?? ''), noImageHint });
    let termHint = '';
    try {
        termHint = termHintFor(String(msg.content ?? ''));
        if (termHint) {
            logger.info(`[terms] 命中：${termHint.trim().slice(0, 60)}`);
            layerTrace('terms', peerId, 'injected', { scope, short: termHint.trim() });
        }
    } catch { termHint = ''; }
    let styleExp = '';
    try {
        styleExp = styleExpLine({ scope, peerId });
        if (styleExp) logger.info(`[style-exp] 开组日注入规则 group=${peerId}`);
    } catch { styleExp = ''; }
    let groupRule = '';
    try {
        groupRule = groupRuleLine({ scope, peerId, isOwner });
        if (groupRule) logger.info(`[group-rule] 黑暗森林规则已注入 group=${peerId}`);
        if (groupRule) layerTrace('group-rule', peerId, 'injected', { scope, isOwner, short: groupRule });
    } catch { groupRule = ''; }
    let groupProfile = '';
    let groupMeta = null;
    try {
        const blk = onceFor(`${peerId}|groupProfile|x`, () => groupProfileBlock({ scope, peerId }));
        groupProfile = String(blk?.text ?? '');
        groupMeta = blk ?? null;
        if (scope === 'group') {
            const duty = dutyHint(String(msg.content ?? ''));
            if (duty) groupProfile = duty + groupProfile;
        }
        if (groupProfile) {
            logger.info(`[group-profile] 已注入 group=${peerId} pos=${groupMeta?.hasPosition ? 1 : 0} digest=${groupMeta?.digest?.day ?? '-'}`);
            try {
                const t = nowIso();
                const logFile = env.QQBOT_INJECTION_LOG || INJECTION_LOG;
                appendFileSync(logFile, JSON.stringify({
                    t, type: 'group', scope, peerId, len: groupProfile.length,
                    hasPosition: !!groupMeta?.hasPosition, hasDigest: !!groupMeta?.digest,
                    digestDay: groupMeta?.digest?.day ?? null, digestAgeDays: groupMeta?.digest?.ageDays ?? null,
                }) + '\n');
                if (groupMeta?.digest) {
                    appendFileSync(logFile, JSON.stringify({
                        t, type: 'digest', scope, peerId, day: groupMeta.digest.day,
                        ageDays: groupMeta.digest.ageDays, fresh: groupMeta.digest.fresh,
                        chars: groupMeta.digest.chars, len: groupProfile.length,
                    }) + '\n');
                }
            }
            catch {  }
        }
    } catch { groupProfile = ''; }
    let absHint = '';
    let absRule = '';
    try {
        absHint = abstractHint(String(msg.content ?? ''));
        absRule = abstractRule(abstractLevel(peerId));
        if (absHint) logger.info(`[abst] 归一化命中：${absHint.slice(0, 40)}`);
        if (absHint) layerTrace('abst', peerId, 'hit', { scope, short: absHint });
    } catch { absHint = ''; absRule = ''; }
    return {
        prefs, rules, home, drift, today, route, join, lex, gengwiki, mem, autoRecall, homeGlance, autotool,
        imageBlocks, imageNote, termHint, styleExp, groupRule, groupProfile, groupMeta, absHint, absRule, scopeRule, substanceRule,
    };
}
