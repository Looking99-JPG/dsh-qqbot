export async function deliverToAgent({ record, config, inputs, scope, peerId, msg, imageBlocks, bodyText, logger, now = Date.now, deps }) {
    const { createUserMessage, traceInbound, stageMark, stageNote, markGroupHistoryConsumed, markGroupReplied, noteDirectReply, recentVolume } = deps;
    const agent = record.agent;
    const content = [
        ...imageBlocks,
        { type: 'text', text: bodyText },
    ];
    const message = createUserMessage({
        content,
        source: { kind: 'user' },
    });
    try { inputs?.register?.(String(message.id)); } catch {  }
    const interject = config.messageHandlingMode === 'interrupt' && agent.status === 'running';
    if (scope === 'group') {
        markGroupHistoryConsumed(config.appId, msg.groupOpenid ?? msg.senderId);
    }
    if (interject) {
        agent.steer(message);
        logger.info(`→ steer sent: key=${scope}:${peerId}`);
        traceInbound({ ev: 'end', scope, gid: peerId, who: msg.senderId });
        return { mode: 'steer', messageId: message.id }; 
    }
    stageNote('followup', { peer: String(peerId).slice(-8) });
    agent.followup(message);
    logger.info(`→ followup sent: key=${scope}:${peerId}`);
    try {
        await stageMark('whenIdle', () => agent.whenIdle(), { peer: String(peerId).slice(-8) });
    }
    catch (err) {
        logger.warn(`whenIdle rejected: ${err instanceof Error ? err.message : String(err)}`);
    }
    traceInbound({ ev: 'end', scope, gid: peerId, who: msg.senderId });
    if (scope === 'group') {
        let _vol = 0;
        try { _vol = recentVolume(peerId); } catch { _vol = 0; }
        markGroupReplied(peerId, now(), msg.senderId, _vol);
        noteDirectReply(msg.senderId);
    }
    return { mode: 'followup', messageId: message.id };
}
