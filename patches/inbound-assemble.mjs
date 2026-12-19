export function buildInboundBody({ msg, mwState, scope, peerId, logger, assembleAgentBody, stageNote, traceInbound } = {}) {
    let agentBody;
    try {
        agentBody = assembleAgentBody(msg, mwState, scope, logger);
    } catch (e) {
        try { logger?.error?.(`[assemble] 拼装失败（已回退纯文本）: ${e instanceof Error ? e.message : String(e)}`); } catch {  }
        stageNote?.('assembleError', {
            peer: String(peerId).slice(-8),
            err: String(e && e.message ? e.message : e).slice(0, 150),
        });
        agentBody = String(msg?.content ?? '');
    }
    if (!agentBody) {
        traceInbound?.({ ev: 'drop', scope, gid: peerId, who: msg?.senderId, why: 'empty-body' });
        return { agentBody: '', empty: true };
    }
    return { agentBody: String(agentBody), empty: false };
}
