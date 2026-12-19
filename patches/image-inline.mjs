import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { rememberPersistedImage, loadPersistedImages } from './image-memory.mjs';

const MAX_IMAGES = (() => {
    const v = Number(process.env.QQBOT_IMAGE_MAX);
    return Number.isFinite(v) && v > 0 ? Math.min(9, v) : 3;
})();
const MAX_BYTES = (() => {
    const v = Number(process.env.QQBOT_IMAGE_MAX_BYTES);
    return Number.isFinite(v) && v > 0 ? v : 8 * 1024 * 1024;
})();
const MAX_PIXELS = 4000000;
const IMAGE_REF_TTL_MS = 10 * 60 * 1000;

const refCache = new Map();

export function sniffImageMediaType(bytes) {
    if (!bytes || bytes.length < 12) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
    return null;
}

export function parseImageSize(bytes, mediaType) {
    try {
        if (mediaType === 'image/png') {
            return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
        }
        if (mediaType === 'image/gif') {
            return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
        }
        if (mediaType === 'image/webp' && bytes.length >= 30) {
            const fourcc = bytes.toString('ascii', 12, 16);
            if (fourcc === 'VP8X') {
                const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
                const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
                return { width: w, height: h };
            }
            if (fourcc === 'VP8 ') {
                return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
            }
            if (fourcc === 'VP8L') {
                const b = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
                return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
            }
            return null;
        }
        if (mediaType === 'image/jpeg') {
            let i = 2;
            while (i + 9 < bytes.length) {
                if (bytes[i] !== 0xff) { i += 1; continue; }
                const marker = bytes[i + 1];
                const len = bytes.readUInt16BE(i + 2);
                if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                    return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
                }
                if (len < 2) return null;
                i += 2 + len;
            }
            return null;
        }
    } catch {  }
    return null;
}

export function extractImageSources(text) {
    const out = [];
    const seen = new Set();
    const push = (kind, raw) => {
        const value = String(raw ?? '').trim().replace(/[)）]+$/, '').replace(/[（(].*$/, '').trim();
        if (!value) return;
        const key = value.replace(/\\/g, '/').toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ kind, value });
    };
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const p = /^\s*-\s*Image:\s*([A-Za-z]:[\\/][^\s<>（）()]+|\/[^\s<>（）()]+)/.exec(line);
        if (p) { push('path', p[1]); continue; }
        const u = /^\s*-\s*Image:\s*(https?:\/\/[^\s<>（）()]+)/.exec(line);
        if (u) { push('url', u[1]); continue; }
    }
    for (const m of String(text ?? '').matchAll(/!\[[^\]]*\]\(\s*(https?:\/\/[^)\s]+)\s*\)/g)) push('url', m[1]);
    for (const m of String(text ?? '').matchAll(/URL\s*[:：]\s*(https?:\/\/[^\s<>（）()]+)/g)) {
        let host = '';
        try { host = new URL(m[1]).hostname.toLowerCase(); } catch { host = ''; }
        if (!host || !ALLOWED_IMAGE_HOSTS.includes(host)) continue;
        push('url', m[1]);
    }
    return out;
}

export function extractImagePaths(text) {
    return extractImageSources(text).filter((s) => s.kind === 'path').map((s) => s.value);
}

export function isImageAttachment(a) {
    const ct = String(a?.content_type ?? a?.contentType ?? '');
    if (ct) return ct === 'image' || ct.startsWith('image/');
    return /^https:\/\/multimedia\.nt\.qq\.com\.cn\//.test(String(a?.url ?? ''));
}

export const ALLOWED_IMAGE_HOSTS = ['qqbot.ugcimg.cn', 'multimedia.nt.qq.com.cn'];
let fetchImpl = globalThis.fetch;
export function _setFetchForTest(fn) { fetchImpl = fn; }

function hostAllowed(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== 'https:') return false;
        return ALLOWED_IMAGE_HOSTS.includes(u.hostname.toLowerCase());
    } catch { return false; }
}

async function readImageFromUrl(url, { timeoutMs = 15000 } = {}) {
    if (!hostAllowed(url)) throw new Error(`非允许的图床 host（只认 ${ALLOWED_IMAGE_HOSTS.join(' / ')}）`);
    if (typeof fetchImpl !== 'function') throw new Error('运行环境没有 fetch');
    const resp = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) throw new Error(`下载失败 HTTP ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length <= 0) throw new Error('下载到 0 字节');
    if (buf.length > MAX_BYTES) throw new Error(`超过 ${MAX_BYTES} 字节上限`);
    const mediaType = sniffImageMediaType(buf);
    if (mediaType === null) throw new Error('下回来的不是 png/jpeg/gif/webp');
    const size = parseImageSize(buf, mediaType) ?? { width: 0, height: 0 };
    return { data: buf, mediaType, width: size.width, height: size.height, bytes: buf.length };
}

async function readSource(src) {
    if (src.kind === 'url') return readImageFromUrl(src.value);
    return readImage(src.value);
}

const RING_MAX = 20;
const RING_TTL_MS = 30 * 60e3;
export const FOLLOW_UP_TTL_MS = 10 * 60e3;
const ASK_IMAGE_RE = /(这|那)(张|幅|个)?(图|照片|截图)|图里|图中|看图|看看这|这什么|这啥|这是啥|这是你吗|认一下|认认这个|翻译|这几张|那两张|那几张|这两张|多张图|都看看/;
const PAIR_ASK_RE = /这(两|几)个.{0,6}(哪(个|边)|选哪)|这俩.{0,6}(哪(个|边)|选哪)/;
const BUILD_ASK_RE = /配卡|配装|面板|词条|怎么配|配一下/;
export function asksAboutImage(text) {
    const s = String(text ?? '');
    return ASK_IMAGE_RE.test(s) || PAIR_ASK_RE.test(s) || BUILD_ASK_RE.test(s);
}
const recent = new Map(); 
function hydrateRecent(peerId, now = Date.now()) {
    try {
        const key = String(peerId ?? '');
        const list = (recent.get(key) ?? []).slice();
        for (const e of loadPersistedImages({ peerId: key, now })) {
            if (!list.some((x) => x.at === e.at && x.senderId === e.senderId && String(x.sources?.[0]?.value || '') === String(e.sources?.[0]?.value || ''))) {
                list.push({ senderId: e.senderId, sources: e.sources, at: e.at, consumed: false });
            }
        }
        list.sort((a, b) => a.at - b.at);
        recent.set(key, list.slice(-RING_MAX));
    } catch {  }
}

export function noteRecentImage({ peerId, senderId, text, logger = null, at = Date.now() } = {}) {
    const sources = extractImageSources(text);
    if (!sources.length || !peerId) return null;
    const list = recent.get(peerId) ?? [];
    list.push({ senderId: String(senderId ?? ''), sources, at, consumed: false });
    const kept = list.filter((e) => at - e.at <= RING_TTL_MS).slice(-RING_MAX);
    recent.set(peerId, kept);
    logger?.info?.(`[img-ring] +1 peer=${String(peerId).slice(0, 8)} sender=${String(senderId ?? '').slice(-8)} kind=${sources[0].kind} ring=${kept.length}`);
    return kept[kept.length - 1];
}

export function resolveRecentImage({ peerId, senderId, text, now = Date.now() } = {}) {
    if (!peerId) return null;
    const s = String(text ?? '');
    const pairAsk = PAIR_ASK_RE.test(s);          
    const buildAsk = BUILD_ASK_RE.test(s);        
    if (!ASK_IMAGE_RE.test(s) && !pairAsk && !buildAsk) return null;
    hydrateRecent(peerId, now);
    const list = (recent.get(peerId) ?? []).filter((e) => now - e.at <= FOLLOW_UP_TTL_MS);
    if (!list.length) return null;
    const fresh = list.filter((e) => !e.consumed);
    if (!fresh.length) return null;
    const mine = fresh.filter((e) => e.senderId === String(senderId ?? ''));
    if (pairAsk || buildAsk) {
        if (!mine.length) return null;
        const m = mine[mine.length - 1];
        return { sources: m.sources, mode: 'same-sender', ageMs: now - m.at, entry: m };
    }
    const chosen = fresh[fresh.length - 1];
    const own = chosen.senderId === String(senderId ?? '');
    return { sources: chosen.sources, mode: own ? 'same-sender' : 'group-latest', ageMs: now - chosen.at, entry: chosen };
}

export function resolveJustSentImage({ peerId, senderId, now = Date.now(), maxAgeMs = 3 * 60e3 } = {}) {
    if (!peerId) return null;
    hydrateRecent(String(peerId), now);
    const list = (recent.get(String(peerId)) ?? []).filter((e) => now - e.at <= maxAgeMs);
    if (!list.length) return null;
    const mine = [...list].reverse().find((e) => e.senderId === String(senderId ?? '') && !e.consumed);
    if (!mine) return null;
    return { sources: mine.sources, mode: 'just-sent', ageMs: now - mine.at, entry: mine };
}

export function _resetRecent() { recent.clear(); }

export function recentImageMemo(peerId, { max = 2, now = Date.now(), ttl = RING_TTL_MS } = {}) {
    try {
        hydrateRecent(String(peerId ?? ''), now);
        const list = (recent.get(String(peerId ?? '')) ?? []).filter((e) => now - e.at <= ttl);
        if (!list.length) return [];
        const out = [];
        for (const e of list.slice(-Math.max(1, max)).reverse()) {
            const v = String(e?.sources?.[0]?.value ?? '').trim();
            if (v) out.push({ value: v, ageMin: Math.max(0, Math.round((now - e.at) / 60000)), senderId: String(e.senderId ?? '') });
        }
        return out;
    } catch { return []; }
}

function readImage(path) {
    const st = statSync(path);
    if (!st.isFile()) throw new Error('不是文件');
    if (st.size <= 0) throw new Error('空文件');
    if (st.size > MAX_BYTES) throw new Error(`超过 ${MAX_BYTES} 字节上限`);
    const data = readFileSync(path);
    const mediaType = sniffImageMediaType(data);
    if (mediaType === null) throw new Error('不是 png/jpeg/gif/webp');
    const size = parseImageSize(data, mediaType) ?? { width: 0, height: 0 };
    if (size.width && size.height && size.width * size.height > MAX_PIXELS) {
        throw new Error(`像素过多 ${size.width}x${size.height}`);
    }
    return { data, mediaType, width: size.width, height: size.height, bytes: data.length };
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function resolvePriorRecentImage({ peerId, senderId, now = Date.now(), maxAgeMs = 180000 } = {}) {
    if (!peerId) return null;
    hydrateRecent(peerId, now);
    const list = (recent.get(String(peerId)) ?? []).filter((e) => !e.consumed && now - e.at <= maxAgeMs && e.senderId !== String(senderId ?? ''));
    if (!list.length) return null;
    const e = list[list.length - 1];
    return { sources: e.sources, ageMs: now - e.at, entry: e };
}

export async function inlineImageBlocks({ text = '', askText = null, ctx = null, logger = null, maxImages = MAX_IMAGES, allowPersistence = true, followUp = null, groupImagesTrusted = false } = {}) {
    const empty = { blocks: [], note: '', ok: 0, skipped: [], persisted: false, mode: 'none', why: 'nosrc' };
    if (String(process.env.QQBOT_IMAGE_INLINE ?? '') === '0') return { ...empty, why: 'off' };

    let sources = extractImageSources(text);
    let mode = allowPersistence === true ? 'asked' : 'group-non-mention';
    let priorContext = null;
    if (sources.length && allowPersistence === true && groupImagesTrusted === true && followUp && followUp.peerId) {
        priorContext = resolvePriorRecentImage({ peerId: followUp.peerId, senderId: followUp.senderId });
    }

    if (!sources.length && followUp) {
        const askSurface = askText == null ? text : askText;
        if (allowPersistence === true) {
            const just = resolveJustSentImage({
                peerId: followUp.peerId,
                senderId: followUp.senderId,
            });
            if (just) {
                just.entry.consumed = Date.now();
                sources = just.sources;
                mode = 'follow-up';
                logger?.info?.(`[img-guard] just-sent 接入缓存图 age=${Math.round(just.ageMs / 1000)}s kind=${just.sources[0].kind}`);
            }
        }
        if (!sources.length) {
            const hit = resolveRecentImage({
                peerId: followUp.peerId,
                senderId: followUp.senderId,
                text: askSurface,
            });
            if (hit && !(allowPersistence === true && hit.mode === 'group-latest')) {
                if (hit.entry) hit.entry.consumed = Date.now();
                sources = hit.sources;
                mode = 'follow-up';
                logger?.info?.(`[img-guard] follow-up 接入缓存图 mode=${hit.mode} age=${Math.round(hit.ageMs / 1000)}s kind=${hit.sources[0].kind}`);
            }
        }
    }
    if (!sources.length) return { ...empty, mode: 'none', why: 'nosrc' };

    if (mode === 'group-non-mention') {
        logger?.info?.('[img-guard] no-inline (group non-mention)');
        return {
            ...empty,
            mode,
            why: 'privacy',
            note: '〔图片〕群里这张图**没 @ 你** ⇒ 按隐私闸：图不进上下文、也不落盘。'
                + '别评论图里有什么、别接这个话头。'
                + '（如果有人接着问「这图是什么」，那条问句会自己把这张图带进来，你先别编。）',
        };
    }

    let attachments;
    try {
        attachments = ctx && typeof ctx.globalService === 'function' ? ctx.globalService('attachments')
            : (ctx && typeof ctx.get === 'function' ? ctx.get('attachments') : undefined);
    } catch { attachments = undefined; }
    if (attachments === undefined || attachments === null || typeof attachments.saveImage !== 'function') {
        return { ...empty, mode, why: 'noatt', note: '〔图片〕图没进上下文（宿主 attachments 服务不可用）——要用就调 qqbot_describe_image 传图片路径/URL' };
    }

    const blocks = [];
    const skipped = [];
    const seenSha = new Set();
    const orderedSources = priorContext ? [...priorContext.sources, ...sources] : sources;
    for (const src of orderedSources) {
        if (blocks.length >= maxImages) { skipped.push({ path: src.value, why: `超过每轮 ${maxImages} 张上限` }); continue; }
        try {
            const cacheKey = src.value;
            const hit = refCache.get(cacheKey);
            if (hit && Date.now() - hit.at < IMAGE_REF_TTL_MS) {
                blocks.push({ type: 'image', attachment: hit.ref });
                continue;
            }
            const img = await readSource(src);
            const digest = sha256(img.data);
            if (seenSha.has(digest)) { skipped.push({ path: src.value, why: '与本条消息里另一张图字节相同' }); continue; }
            seenSha.add(digest);
            const ref = await attachments.saveImage({
                data: new Uint8Array(img.data),
                mediaType: img.mediaType,
                name: src.kind === 'url' ? undefined : (basename(src.value) || undefined),
            });
            refCache.set(cacheKey, { ref, at: Date.now() });
            blocks.push({ type: 'image', attachment: ref });
            logger?.info?.(`[image] inline ${src.kind} ${img.mediaType} ${img.width}x${img.height} ${img.bytes}B sha=${digest.slice(0, 8)}`);
        } catch (e) {
            const why = e instanceof Error ? e.message : String(e);
            skipped.push({ path: src.value, why });
            logger?.warn?.(`[image] 跳过 ${src.value.slice(0, 80)}：${why}`);
        }
    }
    if (refCache.size > 64) {
        const cutoff = Date.now() - IMAGE_REF_TTL_MS;
        for (const [k, v] of refCache) if (v.at < cutoff) refCache.delete(k);
        if (refCache.size > 64) {
            for (const k of [...refCache.keys()].slice(0, refCache.size - 64)) refCache.delete(k);
        }
    }

    if (blocks.length > 0 && priorContext && priorContext.entry) priorContext.entry.consumed = Date.now();
    if (blocks.length > 0 && allowPersistence === true && followUp && followUp.peerId) {
        try { rememberPersistedImage({ peerId: followUp.peerId, senderId: followUp.senderId, sources, at: Date.now() }); } catch {  }
    }
    let note = '';
    if (blocks.length > 0) {
        const origin = mode === 'follow-up' ? '（这是刚才那条消息里的图，你确实拿到了）' : '';
        const lead = priorContext && blocks.length > priorContext.sources.length
            ? `（其中前 ${priorContext.sources.length} 张是刚才群里别人发的图，评论文字很可能在说它；后面 ${blocks.length - priorContext.sources.length} 张是本条消息自带的图或表情包。结合评论文字判断在说哪张，别把表情包当被评论的原图）`
            : origin;
        note = `〔图片〕本条带 ${blocks.length} 张图，**已经放进你的上下文，你看得见**${lead}——直接看图回答；`
            + '不许说"看不到""没收到"这类话（那是没图时才说的）。';
    } else if (skipped.length) {
        note = `〔图片〕图**没收到**（${skipped[0].why}）——这是下载/读取失败，不是策略跳过；`
            + '可以跟人说「这张图没下下来，重发一次」，**不许猜图里是什么**。';
    }
    return { blocks, note, ok: blocks.length, skipped, persisted: blocks.length > 0, mode, why: blocks.length > 0 ? 'ok' : 'readfail' };
}

export const NO_IMAGE_HINT = '〔图片〕本轮没有收到图片——别声称收到、别猜图里内容，也别拿你自己之前说过的话当依据。';
export function noImageHint(text) {
    if (!ASK_IMAGE_RE.test(String(text ?? ''))) return '';
    return NO_IMAGE_HINT;
}

export function _resetCache() { refCache.clear(); }
