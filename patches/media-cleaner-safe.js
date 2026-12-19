import { existsSync } from 'node:fs';
import { readdir, rm, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PLUGIN_HOME } from "../shared/dirs.js";
export const MEDIA_ROOT = resolve(PLUGIN_HOME, 'media');
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const INBOUND_EXT = '(?:jpe?g|png|gif|webp|bmp|mp4|mov|webm|m4v|mp3|m4a|amr|silk|wav|ogg|opus)';
const RE_HEX32 = new RegExp('^[0-9A-Fa-f]{32}_[0-9]{13}_[0-9A-Fa-f]{8}\\.' + INBOUND_EXT + '$', 'i');
const RE_GUID = new RegExp('^\\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\\}_[0-9]{13}_[0-9A-Fa-f]{8}\\.' + INBOUND_EXT + '$', 'i');
export function isInboundDownloadName(name) {
    const s = String(name ?? '');
    if (s.length > 160 || s.includes('/') || s.includes('\\')) return false;
    return RE_HEX32.test(s) || RE_GUID.test(s);
}
export async function cleanupExpiredMedia(ttlHours, logger) {
    if (!(ttlHours > 0))
        return 0;
    if (!existsSync(MEDIA_ROOT))
        return 0;
    const now = Date.now();
    const ttlMs = ttlHours * 60 * 60 * 1000;
    const entries = await readdir(MEDIA_ROOT, { withFileTypes: true });
    const files = entries.filter(entry => entry.isFile() && isInboundDownloadName(entry.name)).map(entry => entry.name);
    const results = await Promise.all(files.map(async (name) => {
        const filePath = join(MEDIA_ROOT, name);
        try {
            const info = await lstat(filePath);
            if (!info.isFile() || info.isSymbolicLink())
                return false;
            if (now - info.mtimeMs <= ttlMs)
                return false;
            await rm(filePath, { force: true });
            logger?.debug(`im-qqbot: cleaned expired inbound media: ${name}`);
            return true;
        }
        catch (err) {
            logger?.warn(`im-qqbot: media cleanup failed for ${name}: ${err instanceof Error ? err.message : String(err)}`);
            return false;
        }
    }));
    return results.filter(Boolean).length;
}
export function startMediaCleanup(ctx, ttlHours, logger) {
    if (!(ttlHours > 0))
        return;
    logger.info(`im-qqbot: media cleanup started (ttl=${ttlHours}h, interval=1h, root=${MEDIA_ROOT})`);
    void cleanupExpiredMedia(ttlHours, logger)
        .then((cleaned) => {
        if (cleaned > 0)
            logger.info(`im-qqbot: cleaned ${cleaned} expired media files`);
    })
        .catch((err) => {
        logger.warn(`im-qqbot: media cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
    });
    ctx
        .effect(() => {
        const timer = setInterval(() => {
            void cleanupExpiredMedia(ttlHours, logger)
                .then((n) => {
                if (n > 0)
                    logger.info(`im-qqbot: cleaned ${n} expired media files`);
            })
                .catch((err) => {
                logger.warn(`im-qqbot: media cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
            });
        }, CLEANUP_INTERVAL_MS);
        return async () => { clearInterval(timer); };
    }, 'im-qqbot.media-cleanup');
}
