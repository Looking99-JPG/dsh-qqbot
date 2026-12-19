export function createBodyEmitter(deps) {
    const { loadWorkspace, workspaceEnabled, buildPinnedText, buildWorkspaceCandidates, buildWorkspaceOptions, buildFallbackText, scrubLoneSurrogates, appendPromptLog } = deps;
    async function emit({ parts, agentBody, msg, scope, peerId, logger, env = process.env }) {
        const { home, rules, profile, prefs, mood, today, groupRule, scopeRule, substanceRule, absRule, gengwiki,
            mem, autoRecall, homeGlance, groupProfile, autotool, peerNote, promiseNote, styleExp, drift, join, lex, absHint, termHint, route, imageNote } = parts;
        const pinnedText = buildPinnedText({ home, rules, profile, prefs, mood, today, groupRule, scopeRule, substanceRule, absRule, gengwiki });
        let bodyText = '';
        if (workspaceEnabled(env)) {
            try {
                const ws = await loadWorkspace();
                if (typeof ws?.broadcast === 'function') {
                    const r = ws.broadcast(buildWorkspaceCandidates({
                        mem, autoRecall, homeGlance, groupProfile, autotool, peerNote, promiseNote, styleExp, drift, join, lex, absHint, termHint, route, imageNote,
                    }, msg), buildWorkspaceOptions(msg, env));
                    bodyText = pinnedText + r.text + agentBody;
                    logger.info(`[workspace] 进 ${r.picked.length} 让位 ${r.dropped.length}${r.dropped.length ? '（' + r.dropped.join(',') + '）' : ''} chars=${r.chars}`);
                }
            } catch { bodyText = ''; }
        }
        if (!bodyText) {
            bodyText = buildFallbackText({
                home, rules, profile, prefs, peerNote, promiseNote, mood, mem, autoRecall, styleExp, today, lex, absHint, gengwiki, drift, join,
                homeGlance, groupRule, groupProfile, scopeRule, substanceRule, absRule, route, termHint, imageNote,
            }) + agentBody;
        }
        bodyText = scrubLoneSurrogates(bodyText);
        try { appendPromptLog({ text: bodyText, scope, peerId }); } catch {  }
        return bodyText;
    }
    return { emit };
}
