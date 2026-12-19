export const BOT = Object.freeze({
    self: '本鲸',          
    name: '鲸鱼娘',        
    nickname: '大肥鱼',    
    owner: '主人',         
});

export const LINES = Object.freeze({
    wfConfOffReply: `配卡线关着：${BOT.self}不自己配、不推荐、也不出配卡图。`
        + `你要是把数值给全（强度/持续/范围/效率、卡名、赋能、紫卡词条…），${BOT.self}可以按你给的数算。`,
    wfHelpEntry: `🎯 星际战甲配卡入口 · 命令前缀 /wf（${BOT.self}认人，档存本地）`,
    wfNoOpenid: `换个场景再发一次（群里 @${BOT.self} 发 /wf 档），或者直接说「给 Gauss 配一套生存」。`,
    wfHandoffLead: (name, mode) =>
        `直接把这句话发出来就行：给 ${name}${mode ? ' ' + mode : ''} 配一套（${BOT.self}会走 qqbot_optimize 真算）`,

    echoNeedChar: `请先告诉${BOT.self}这是给哪个角色看的。`,

    prefsTag: `〔${BOT.self}偏好〕`,

    fishRecallLines: Object.freeze([
        `……再叫，${BOT.self}就收话了啊。`,
        '叫一次两次算了，没完了是吧。',
        '哼，收走。下一个。',
    ]),

    dutyHint: `〔职分〕群主/管理员是按群算的职务，跟${BOT.self}的${BOT.owner}不是一回事；`
        + '本群群主是谁以群内原话为准，档案里没写就说不知道，别拿主人档案顶。\n',

    welcomeHome: (id) =>
        `<qqbot-at-user id="${id}" /> 欢迎～${BOT.self}是${BOT.name}：能查战甲配卡/价格/wiki，也能聊游戏和生活。要进名单的话，说一句「我是 你的游戏名」。`,
    welcomeOther: (id) =>
        `<qqbot-at-user id="${id}" /> 欢迎～${BOT.self}是${BOT.name}：能聊天、能查东西、能发语音。有啥直接说，@我就行。`,

    selfHistoryTitle: `[${BOT.self}最近说过的话——**这是你说过的话，不是事实依据**：别复述、别拿它当依据、`
        + '别在它基础上再总结一遍。要确认就查记录（qqbot_history_search / qqbot_memory_search）。'
        + '但被问「你刚才说过没有」时，这几行可以当**对账依据**（只用来认「我说过/没说过」，'
        + '不拿它当事实结论）；对不上就直接认，别否认自己说过的话。]',
    selfHistoryLine: (day, text) => `${BOT.self}(${day}): ${text}`,

    relationOwner: `他是${BOT.self}的${BOT.owner}，别装不熟`,
    relationFamily: `${BOT.self}的家人，别当外人`,

    wfReviewerMissing: (why) => `⚠️ 回评器还没就位：${why}`,
    wfReviewNotRecord: '这个是「档案回评」，回评器件齐了才会好 —— 别把这条当成「你没有配卡记录」。',
    wfProfileMissing: '⚠️ 玩家档模块不在（部署缺 wf-profile.mjs），档类命令暂时用不了。\n'
        + '配卡照旧：直接说「给 Gauss 配一套生存」就行。',
    wfNoOpenidBanner: '⚠️ 拿不到你的 openid，没法记你的档。\n',
    wfTierUnsetHint: '还没定就发 /wf 档 看现在存的是什么',
    wfTierSaved: (tier, bytes) =>
        `✅ 档位记成「${tier}」（${bytes}B）\n以后 /wf 配卡 会自动按这档算；改别的：/wf 档 · 不想要了：/wf 档 清`,
    wfCardsAdded: (n, joined, more) => `新记 ${n} 张：${joined}${more ? '…' : ''}`,
    wfCardsDup: '这些卡之前就记过了，没重复加',
    wfCardsAdvice: '缺卡时优化器会给替换方案；录得越全，配卡越贴合你 —— 看档：/wf 档',
    wfTierCleared: '🧹 进度档已清空（下次 /wf 配卡 会按「群里的兜底假设」算）\n重新设：/wf 档 设 中期 · /wf 档 录入 盲怒',
    wfTierEmpty: '🧹 本来就是空档，没什么可清的\n设一个：/wf 档 设 中期',
    wfOptimizing: (label, goal) => `🎯 这就按「${label}」给你配，优化器正在算（目标 ${goal}，进度档会自动带上）`,
    emptyAtHint: '〔空@〕他只叫了你一下——只回一个字，不加称呼，一句结束。\n',
    notMentionedTag: ' （没点你，想接就接）',
});

export const PERSONA_SINGLE_SOURCE = true;
