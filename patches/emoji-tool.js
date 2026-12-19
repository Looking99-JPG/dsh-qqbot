import { readFileSync, existsSync, statSync } from 'node:fs';
import { appendFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { openState } from './state-store.js';
import { getGengwikiClient, searchStickersSmart, withTimeout } from './gengwiki-core.js';

async function isProactiveRecordSafe(rec) {
    try { const m = await import('../transport/inbound-session-record.mjs'); return m.isProactiveRecord(rec); } catch { return rec?.__proactive === true; }
}


const EMOJI_LEDGER = () => process.env.QQBOT_EMOJI_LEDGER_FILE
    || join(process.env.USERPROFILE || homedir(), '.dsh-qqbot', 'emoji-ledger.jsonl');

function noteEmoji(rec) {
    if (String(process.env.QQBOT_EMOJI_LEDGER ?? '1') === '0') return;
    try {
        appendFileSync(EMOJI_LEDGER(), JSON.stringify({
            t: new Date().toISOString(),
            ok: !!rec.ok,
            id: rec.id ?? null,
            desc: rec.desc ?? null,
            mood: rec.mood ?? null,
            keyword: rec.keyword ?? null,
            source: rec.source ?? null,
            scope: rec.scope ?? null,
            proactive: !!rec.proactive,
            ...(rec.err ? { err: String(rec.err).slice(0, 160) } : {}),
        }) + '\n', 'utf8');
    } catch {  }
}

const INDEX_FILE = 'D:/qqbot-data/QQ群数据/表情包/index.json';
const NAME = 'qqbot_emoji';
const MOODS = ['随和', '撒娇', '嘚瑟', '生气', '阴阳', '暴躁', '关心', '累', 'emo', '摆烂', '开心', '鼓励', '梗'];
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
const EMOJI_SOURCES = ['auto', 'local', 'wiki'];
const WIKI_MOOD_QUERY = {
    '随和': '嗯嗯', '撒娇': '摸头', '嘚瑟': '得意', '生气': '哼', '阴阳': '无语', '暴躁': '抽你',
    '关心': '摸摸', '累': '累了', 'emo': '失落', '摆烂': '摆烂', '开心': '开心', '鼓励': '加油', '梗': '梗',
};
const WIKI_DEFAULT_QUERY = '开心';
const WIKI_PICK_LIMIT = 12;
const WIKI_SEARCH_TIMEOUT_MS = 3000;
const WIKI_IMAGE_TIMEOUT_MS = 4000;
const EMOJI_MAX_BYTES = 8 * 1024 * 1024;

let cache = null;
function loadIndex(logger) {
    if (cache && Array.isArray(cache.items) && cache.items.length > 0) return cache;
    try {
        cache = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
    } catch (e) {
        logger?.warn?.(`im-qqbot: 表情包索引读取失败（${INDEX_FILE}）：${e?.message || e}`);
        if (!cache || !Array.isArray(cache.items) || cache.items.length === 0) cache = { items: [], moods: MOODS };
    }
    return cache;
}

const lastPicks = [];          
const lastSentAt = openState('emoji-last-sent');  

function pick(items, mood, keyword, rng = Math.random) {
    let pool = mood ? items.filter((i) => Array.isArray(i.mood) && i.mood.includes(mood)) : items.slice();
    if (keyword) {
        const k = String(keyword).toLowerCase();
        const kw = pool.filter((i) => (i.id + ' ' + i.desc + ' ' + (i.mood || []).join(' ')).toLowerCase().includes(k));
        if (kw.length > 0) pool = kw;
    }
    if (pool.length === 0) return undefined;
    const fresh = pool.filter((i) => !lastPicks.includes(i.id));
    const use = fresh.length > 0 ? fresh : pool;
    return use[Math.floor(rng() * use.length)];
}

function localMatchesKeyword(items, mood, keyword) {
    const pool = mood ? items.filter((i) => Array.isArray(i.mood) && i.mood.includes(mood)) : items;
    const k = String(keyword).toLowerCase();
    return pool.some((i) => (i.id + ' ' + i.desc + ' ' + (i.mood || []).join(' ')).toLowerCase().includes(k));
}

async function pickWikiSticker(query) {
    const c = await getGengwikiClient();
    const rows = await searchStickersSmart(c, query, WIKI_PICK_LIMIT, WIKI_SEARCH_TIMEOUT_MS);
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && r.id);
    if (list.length === 0) return undefined;
    const fresh = list.filter((r) => !lastPicks.includes(String(r.id)));
    const use = fresh.length > 0 ? fresh : list;
    const row = use[Math.floor(Math.random() * use.length)];
    const id = String(row.id);
    const p = await withTimeout(c.stickerImage(id), WIKI_IMAGE_TIMEOUT_MS, '梗Wiki 表情');
    if (typeof p !== 'string' || !p) throw new Error('qqbot_emoji: 梗Wiki 表情缓存路径无效');
    return { id, caption: String(row.caption ?? ''), path: p };
}

export function registerEmojiTool(ctx, logger, env = {}) {
    const tools = ctx.get('tools');
    if (!tools?.register) {
        logger.warn('im-qqbot: tools 服务不可用，qqbot_emoji 工具未注册');
        return;
    }
    const { bot, manager } = env;
    const definition = {
        name: NAME,
        description: 'Send one emoji/sticker image. Two sources: (1) local built-in pack (default) — whale-girl animated '
            + 'GIFs, local fat-fish memes, and our desktop pet shenshen\'s own animation clips; (2) 梗Wiki stickers — 98 cached '
            + 'fat-fish / 本鱼 / 蓝色大肥鱼 / 月记鱼 memes matched by Chinese keyword (best with a Chinese word like 摆烂/摸鱼/加油; '
            + 'without keyword the mood is mapped to a Chinese query). Use it when the mood fits (being teased, showing off, '
            + 'comforting someone, memeing) — not every message. Params: mood '
            + '(随和|撒娇|嘚瑟|生气|阴阳|暴躁|关心|累|emo|摆烂|开心|鼓励|梗), '
            + 'keyword (optional, match description/name; for wiki prefer a Chinese word), '
            + 'source (auto|local|wiki, default auto). source=auto: local pack first; if nothing local matches AND keyword is '
            + 'given, falls back to 梗Wiki. source=local: local index only. To use a 梗Wiki sticker, pass source:\'wiki\' with a '
            + 'Chinese keyword, e.g. source:\'wiki\', keyword:\'摆烂\'.',
        parameters: {
            type: 'object',
            properties: {
                mood: { type: 'string', enum: MOODS, description: '情绪/场景标签，按它挑图' },
                keyword: { type: 'string', description: '可选：按描述/文件名挑（本地例如 鱼 / 加班 / 下班；梗Wiki 建议中文词，如 摆烂 / 摸鱼 / 加油）' },
                source: {
                    type: 'string',
                    enum: EMOJI_SOURCES,
                    description: '表情来源，默认 auto：先用本地内置表情包；本地没命中且给了 keyword 时才回落梗Wiki。'
                        + 'local=只用本地索引；wiki=只用梗Wiki（98 张肥鱼/本鱼/蓝色大肥鱼/月记鱼表情，配 keyword 中文词最好，'
                        + '例如 source:"wiki", keyword:"摆烂"；不给 keyword 时按 mood 映射中文词，无 mood 用「开心」）。auto 下 mood-only 调用仍只走本地。',
                },
            },
            additionalProperties: false,
        },
        output: {
            schema: {
                type: 'object',
                properties: {
                    id: { type: 'string' },
                    desc: { type: 'string' },
                    mood: { type: 'string' },
                    fileName: { type: 'string' },
                    source: { type: 'string' },
                },
                required: ['id', 'desc', 'mood', 'fileName', 'source'],
                additionalProperties: false,
            },
            render: (_a, v) => [{ type: 'text', text: `已发表情「${v.desc}」` }],
        },
        async execute(args, exec) {
            try {
            if (bot === undefined) throw new Error('qqbot_emoji: 发送通道不可用');
            if (process.env.QQBOT_MEDIA_PROACTIVE === '0' && (await isProactiveRecordSafe(manager?.findByAgent?.(exec?.agent)))) {
                throw new Error('qqbot_emoji: 主动发言轮不发媒体（QQBOT_MEDIA_PROACTIVE=0 时生效）');
            }
            const mood = typeof args?.mood === 'string' && MOODS.includes(args.mood) ? args.mood : undefined;
            const source = EMOJI_SOURCES.includes(args?.source) ? args.source : 'auto';
            const keyword = typeof args?.keyword === 'string' ? args.keyword.trim() : '';
            const hitFromWiki = async (query) => {
                const w = await pickWikiSticker(query);
                if (w === undefined) return undefined;
                return { id: w.id, desc: w.caption, moodText: mood || '梗', file: w.path, source: 'gengwiki' };
            };
            let hit;
            if (source === 'wiki') {
                const query = keyword || WIKI_MOOD_QUERY[mood] || WIKI_DEFAULT_QUERY;
                hit = await hitFromWiki(query);
                if (hit === undefined) {
                    throw new Error(`qqbot_emoji: 没有匹配的表情（梗Wiki query=${query} keyword=${args?.keyword ?? '-'}）`);
                }
            } else {
                const idx = loadIndex(logger);
                const items = Array.isArray(idx.items) ? idx.items : [];
                const local = pick(items, mood, args?.keyword);
                const localHit = local === undefined ? undefined
                    : { id: local.id, desc: local.desc, moodText: local.mood.join('/'), file: local.file, source: 'local' };
                const localKwHit = keyword === '' || localMatchesKeyword(items, mood, args?.keyword);
                if (localHit !== undefined && (source === 'local' || localKwHit)) {
                    hit = localHit;
                } else if (source === 'auto' && keyword !== '') {
                    try {
                        hit = await hitFromWiki(keyword);
                    } catch (e) {
                        logger?.warn?.(`im-qqbot: qqbot_emoji auto 回落梗Wiki 异常（keyword=${keyword}）: ${String(e?.message || e).slice(0, 120)}`);
                        hit = undefined;
                    }
                    if (hit === undefined) {
                        if (localHit !== undefined) {
                            logger?.warn?.(`im-qqbot: qqbot_emoji auto 回落梗Wiki 无结果（keyword=${keyword}），改用本地表情 ${localHit.id}`);
                            hit = localHit;
                        } else {
                            throw new Error(`qqbot_emoji: 没有匹配的表情（mood=${mood ?? '-'} keyword=${args?.keyword ?? '-'}）`);
                        }
                    }
                } else {
                    throw new Error(`qqbot_emoji: 没有匹配的表情（mood=${mood ?? '-'} keyword=${args?.keyword ?? '-'}）`);
                }
            }
            const senderId = String(exec?.agent?.session?.meta?.senderId ?? exec?.agent?.id ?? 'unknown');
            const now = Date.now();
            const last = lastSentAt.get(senderId) ?? 0;
            const minGap = Number(process.env.QQBOT_EMOJI_MIN_GAP_MS ?? 1200);
            if (minGap > 0 && now - last < minGap) {
                logger?.warn?.(`im-qqbot: qqbot_emoji 间隔 ${Math.round(now - last)}ms < ${minGap}ms（降级放行，不拒绝）`);
            }
            let replyTarget;
            if (exec?.agent !== undefined && manager?.findByAgent) {
                replyTarget = manager.findByAgent(exec.agent)?.replyTarget;
            }
            if (replyTarget === undefined) throw new Error('qqbot_emoji: 找不到当前会话的发送目标');
            const p = hit.file;
            if (!existsSync(p)) throw new Error(`qqbot_emoji: 表情文件丢了：${p}`);
            const ext = p.slice(p.lastIndexOf('.')).toLowerCase();
            if (!IMAGE_EXTS.has(ext)) throw new Error(`qqbot_emoji: 不是图片：${ext}`);
            if (statSync(p).size > EMOJI_MAX_BYTES) throw new Error('qqbot_emoji: 图太大（>8MB）');
            await bot.sendImage(replyTarget, { localPath: p });
            lastPicks.push(hit.id);
            if (lastPicks.length > 6) lastPicks.shift();
            lastSentAt.set(senderId, now);
            logger.info(`im-qqbot: qqbot_emoji 发「${hit.desc}」(${hit.id}) → ${replyTarget.scope}:${replyTarget.targetId}（${hit.source}）`);
            noteEmoji({ ok: true, id: hit.id, desc: hit.desc, mood: hit.moodText, keyword: args?.keyword, scope: replyTarget.scope, proactive: (await isProactiveRecordSafe(manager?.findByAgent?.(exec?.agent))), source: hit.source });
            return {
                id: hit.id,
                desc: hit.desc,
                mood: hit.moodText,
                fileName: hit.source === 'gengwiki' ? basename(p) : p.split('/').pop(),
                source: hit.source,
            };
            }
            catch (e) {
                noteEmoji({ ok: false, mood: args?.mood, keyword: args?.keyword, source: args?.source ?? 'auto', err: (e && e.message) || e });
                throw e;
            }
        },
    };
    tools.register(definition);
    const n = (loadIndex(logger).items || []).length;
    logger.info(`im-qqbot: qqbot_emoji 工具已注册（本地表情 ${n} 张）`);
}
