export async function openTurnSession({ scope, peerId, msg, replyTarget, records, bot, logger, deps }) {
    const { traceInbound, stageMark, classifySessionError, sendResolvedMarkdown, sessionFailureReply } = deps;
    traceInbound({ ev: 'enter', scope, gid: peerId, who: msg.senderId });
    let record;
    try {
        record = await stageMark('getOrCreate', () => records.getOrCreate(scope, peerId, msg.senderId, replyTarget), { peer: String(peerId).slice(-8) });
    }
    catch (err) {
        logger.error(`ERROR creating session: ${err instanceof Error ? err.message : String(err)}`);
        const kind = classifySessionError(err);
        if (!records.shouldNotifyFailure(scope, peerId, kind)) {
            logger.info(`failure notice suppressed (repeated ${kind}): key=${scope}:${peerId}`);
            return { stop: true };
        }
        try {
            await sendResolvedMarkdown(bot, replyTarget, sessionFailureReply(err), { notice: true });
        }
        catch (sendErr) {
            logger.error(`fallback reply failed: ${sendErr instanceof Error ? sendErr.message : String(sendErr)}`);
        }
        return { stop: true };
    }
    return { stop: false, record };
}
