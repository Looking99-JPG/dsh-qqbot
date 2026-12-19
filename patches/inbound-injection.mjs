const IMAGE_VIEW_RULE = '〔看图〕①图里有字先按字面引用，游戏截图先念牌面（武器/条目/数值/段位）再答；'
    + '②梗图别硬解意图，不确定就顺着字面接；③工具写「未计入 / 未建模」的项照抄，别替它补值。';

export function buildPinnedText({ home, rules, profile, prefs, mood, today, groupRule, scopeRule, substanceRule, absRule, gengwiki }) {
    return home + rules + profile + prefs + mood + today + groupRule + scopeRule + substanceRule + absRule + gengwiki;
}

export function buildWorkspaceCandidates(parts, msg) {
    const { mem, autoRecall, homeGlance, groupProfile, autotool, peerNote, promiseNote, styleExp, drift, join, lex, absHint, termHint, route, imageNote } = parts;
    const senderMatched = String(msg.senderId ?? '');
    return [
        { id: 'mem', text: mem, weight: 3.5, senderMatched },
        { id: 'auto-recall', text: autoRecall, weight: 3.0, senderMatched },
        { id: 'home-glance', text: homeGlance, weight: 2.5 },
        { id: 'groupProfile', text: groupProfile, weight: 3.5 },
        { id: 'autotool', text: autotool, weight: 3.5 },
        { id: 'peer', text: peerNote, weight: 3 },
        { id: 'promise', text: promiseNote, weight: 3.5 },
        { id: 'style', text: styleExp, weight: 2 },
        { id: 'drift', text: drift, weight: 2 },
        { id: 'join', text: join, weight: 2 },
        { id: 'lex', text: lex, weight: 1.5 },
        { id: 'abst', text: absHint, weight: 4 },
        { id: 'terms', text: termHint, weight: 4 },
        { id: 'route', text: route, weight: 1 },
        { id: 'image', text: imageNote ? imageNote + '\n' : '', weight: 4 },
    ];
}

export function workspaceEnabled(env = process.env) {
    return String(env.QQBOT_WORKSPACE ?? '1') !== '0';
}

export function buildWorkspaceOptions(msg, env = process.env) {
    return {
        maxChars: Math.max(200, Number(env.QQBOT_WORKSPACE_CHARS ?? 700) || 700),
        k: Math.max(1, Number(env.QQBOT_WORKSPACE_K ?? 4) || 4),
        ctx: { text: String(msg.content ?? ''), senderId: String(msg.senderId ?? '') },
    };
}

export function buildFallbackText(parts) {
    const { home, rules, profile, prefs, peerNote, promiseNote, mood, mem, autoRecall, styleExp, today, lex, absHint, gengwiki, drift, join, homeGlance, groupRule, groupProfile, scopeRule, substanceRule, absRule, route, termHint, imageNote } = parts;
    return home + rules + profile + prefs + peerNote + promiseNote + mood + mem + autoRecall + styleExp + today + lex + absHint + gengwiki + drift + join
        + homeGlance + groupRule + groupProfile + scopeRule + substanceRule + absRule + route + termHint + (imageNote ? imageNote + '\n' : '');
}

export function composeImageNote({ imageNote, imageBlocks, hasImage, content, noImageHint }) {
    let note = imageNote;
    const blocks = imageBlocks.length;
    if (blocks) {
        note = (note ? note + '\n' : '') + IMAGE_VIEW_RULE;
    }
    if (!hasImage && !blocks) {
        const negHint = noImageHint(String(content ?? ''));
        if (negHint) note = note ? note + '\n' + negHint : negHint;
    }
    return note;
}
