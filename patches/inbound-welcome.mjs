import { readFileSync as fsReadFileSync, writeFileSync as fsWriteFileSync } from 'node:fs';

export const WELCOMED_FILE = 'D:/qqbot-data/QQ群数据/welcomed.json';

export function createWelcomeService(deps) {
    const {
        env = process.env,
        isHomeGroup,
        groupQqFor,
        LINES,
        sendResolvedMarkdown,
        sendNoticeText,
        readFileSync = fsReadFileSync,
        writeFileSync = fsWriteFileSync,
        filePath = WELCOMED_FILE,
    } = deps;
    let welcomedSet = null;
    function loadWelcomed() {
        if (welcomedSet) return welcomedSet;
        try { welcomedSet = new Set(JSON.parse(readFileSync(filePath, 'utf8'))); }
        catch { welcomedSet = new Set(); }
        return welcomedSet;
    }
    function saveWelcomed(s) { try { writeFileSync(filePath, JSON.stringify([...s]), 'utf8'); } catch { } }
    function welcomeAllowed(targetId) {
        const raw = String(env.QQBOT_WELCOME_GROUPS || '').trim();
        if (!raw) return isHomeGroup(targetId);
        const list = raw.split(/[,，\s]+/).filter(Boolean);
        const qq = (() => { try { return groupQqFor(targetId); } catch { return ''; } })();
        return list.includes(String(targetId)) || (qq !== '' && list.includes(String(qq)));
    }
    async function maybeWelcomeNewcomer(bot, replyTarget, msg, logger) {
        try {
            const id = String(msg.senderId ?? '');
            if (!id) return;
            if (!welcomeAllowed(replyTarget.targetId)) return;   
            const seen = loadWelcomed();
            if (seen.has(id)) return;
            seen.add(id); saveWelcomed(seen);
            const text = isHomeGroup(replyTarget.targetId)
                ? LINES.welcomeHome(id)
                : LINES.welcomeOther(id);
            const plain = text.replace(/<qqbot-at-user[^>]*\/>/, '@新人');
            try { await sendResolvedMarkdown(bot, replyTarget, plain, { notice: true }); logger.info(`[welcome] newcomer ${id.slice(-8)}`); return; } catch { }
            try { await sendNoticeText(bot, replyTarget, plain); } catch { }
            logger.info(`[welcome] newcomer ${id.slice(-8)} (fallback)`);
        } catch (e) {
            logger.warn(`[welcome] failed: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    return { maybeWelcomeNewcomer, welcomeAllowed, loadWelcomed, saveWelcomed };
}
