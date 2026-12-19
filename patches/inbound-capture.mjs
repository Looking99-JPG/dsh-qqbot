export function createSilentCapture({ importModule = (spec) => import(spec) } = {}) {
    let silentMod = null;
    let silentLoadTried = false;
    async function run({ msg, scope, peerId, logger, why }) {
        try {
            if (!silentLoadTried) {
                silentLoadTried = true;
                for (const spec of ['./silent-capture.mjs', '../media/silent-capture.mjs']) {
                    try { silentMod = await importModule(spec); break; } catch {  }
                }
                if (!silentMod) logger.info('[silent] 模块不在（部署缺 silent-capture.mjs），静默捕获关闭');
            }
            if (typeof silentMod?.captureSilently !== 'function') return;
            const cap = await silentMod.captureSilently({
                text: String(msg.content ?? ''),
                scope,
                groupId: String(msg.groupOpenid ?? peerId),
                senderId: String(msg.senderId ?? ''),
                logger,
                paceReason: String(why || ''),
            });
            if (cap?.action && cap.action !== 'noop') {
                logger.info(`[silent] ${cap.action} ${cap.kind || ''} ${cap.name || ''}${cap.why ? ` (${cap.why})` : ''}`);
            }
        } catch (e) {
            logger.warn('[silent] 捕获失败（已忽略）: ' + (e instanceof Error ? e.message : String(e)));
        }
    }
    return { run };
}
