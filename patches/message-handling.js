import { concurrencyGuard } from '@tencent-connect/qqbot-nodejs';
export function createMessageHandlingMiddleware(config) {
    if (config.messageHandlingMode === 'interrupt')
        return undefined;
    return concurrencyGuard({
        strategy: 'merge',
        maxQueue: config.maxQueue,
        maxProcessingMs: config.processingTimeoutMs,
        onMerge: (buffered) => {
            const first = buffered[0];
            if (buffered.length === 1)
                return first;
            const segs = buffered.map((c) => ({
                senderId: String(c?.message?.author?.member_openid ?? c?.message?.senderId ?? ''),
                senderName: String(c?.message?.author?.nickname ?? c?.message?.senderName ?? c?.state?.senderName ?? '群友'),
                content: String(c?.message?.content ?? ''),
                messageType: c?.message?.messageType,
            }));
            const body = segs.filter((s) => s.content).map((s) => `〔${s.senderName}〕${s.content}`);
            if (body.length)
                first.message.content = body.join('\n');
            const envs = buffered.map((c) => c?.state?.envelope).filter(Boolean);
            if (envs.length)
                first.state.envelope = envs.join('\n\n');
            first.state.merged = segs;
            const atts = buffered.flatMap((c) => c?.message?.attachments ?? []);
            if (atts.length)
                first.message.attachments = atts;
            return first;
        },
    });
}
//# sourceMappingURL=message-handling.js.map