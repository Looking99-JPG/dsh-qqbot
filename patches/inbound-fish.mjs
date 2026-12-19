export async function runFishRecall({ scope, bot, peerId, msg, logger, maybeNoteRecall, maybeFishRecall, stageMark, traceInbound } = {}) {
    if (scope !== 'group') return false;
    void maybeNoteRecall?.({ bot, scope, targetId: peerId, senderId: msg?.senderId, msgId: msg?.messageId, text: msg?.content, t: msg?.timestamp, logger });
    const fr = await stageMark('fishRecall', () => maybeFishRecall({
        bot, groupId: peerId, senderId: msg?.senderId,
        msgId: msg?.messageId, text: msg?.content, t: msg?.timestamp, logger,
    }), { peer: String(peerId).slice(-8) });
    if (fr?.skipTurn) {
        logger?.info?.('[fish] 已撤回并补话 ⇒ 本轮跳过模型回合（不再出第二条）');
        traceInbound?.({ ev: 'drop', scope, gid: peerId, who: msg?.senderId, why: 'fish-recall' });
        return true;
    }
    return false;
}
