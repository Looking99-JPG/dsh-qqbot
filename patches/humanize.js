const DEFAULT_MAX_SEG = 3;
const DEFAULT_MAX_LEN = 400;

function splitSentences(text) {
    return String(text)
        .split(/(?<=[。！？!?])\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
}

const META_LINE = [
    /^用户\s+\S*\s*说/,
    /^历史里\s/,
    /^当前消息/,
    /^这一轮/,
    /^我已经回了/,
    /^我输出的是/,
    /^最终输出/,
    /^系统会拆/,
    /^等下一条/,
    /^好吧，?\s*我输出/,
    /^现在这一轮/,
    /^嗯，实际上/,
    /^等等，上面/,
    /^对吧，我已经/,
    /^不过让我再想/,
    /^不对，让我再想/,
    /^好，输出/,
];

export function stripMetaNarration(text) {
    const raw = String(text ?? '');
    if (!raw) return '';
    const lines = raw.split('\n');
    const nonEmpty = lines.filter((l) => l.trim());
    if (!nonEmpty.length) return '';
    const isMeta = (l) => META_LINE.some((re) => re.test(l.trim()));
    const metaCount = nonEmpty.filter(isMeta).length;
    if (isMeta(nonEmpty[0]) || metaCount >= 3) return '';
    return lines.filter((l) => !isMeta(l)).join('\n').trim();
}

const TYPING_MIN_MS = 350;
const TYPING_READ_MIN_MS = 600;
const TYPING_READ_MAX_MS = 1200;

function envNum(name, dflt, min, max) {
    const n = Number(process.env[name]);
    if (!process.env[name] || !Number.isFinite(n) || n <= 0) return dflt;
    return Math.min(Math.max(n, min), max);
}

export function typingEnabled() {
    return String(process.env.QQBOT_TYPING ?? '1').trim() !== '0';
}

function textUnits(text) {
    const s = String(text ?? '').replace(/\s+/g, '');
    if (!s) return 0;
    const cjk = (s.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const rest = s.replace(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, '');
    return cjk + Math.ceil(rest.length / 2);
}

function readingDelayMs() {
    return TYPING_READ_MIN_MS + Math.floor(Math.random() * (TYPING_READ_MAX_MS - TYPING_READ_MIN_MS + 1));
}

export function typingDelayMs(chunk, prevChunk) {
    if (!typingEnabled()) return 0;
    const text = String(chunk ?? '');
    const hasPrev = prevChunk !== undefined && prevChunk !== null;
    if (!hasPrev) return readingDelayMs();

    const cps = envNum('QQBOT_TYPING_CPS', 6, 0.5, 60);
    const maxMs = envNum('QQBOT_TYPING_MAX_MS', 4000, TYPING_MIN_MS, 60000);
    const units = textUnits(text);
    const prev = String(prevChunk ?? '');

    let ms = (Math.max(units, 1) / cps) * 1000;
    if (/[？?]\s*$/.test(text.trim()) || units <= 15) ms *= 0.8;
    if (units > 60) ms *= 1.15;
    if (/[，,、：:；;]\s*$/.test(prev.trim())
        || /^(所以|然后|而且|但是|但|不过|不然|对了|另外|还有|就是)/.test(text.trim())) {
        ms *= 0.75;
    }
    ms *= 0.9 + Math.random() * 0.2;
    return Math.round(Math.min(Math.max(ms, TYPING_MIN_MS), maxMs));
}

const RECENT_BATCHES = [];

function rememberBatch(chunks) {
    RECENT_BATCHES.push({ chunks: Array.isArray(chunks) ? chunks : [], at: Date.now() });
    while (RECENT_BATCHES.length > 4) RECENT_BATCHES.shift();
}

function batchFor(total) {
    const t = Number.isFinite(total) ? Math.max(1, Math.floor(total)) : 1;
    for (let k = RECENT_BATCHES.length - 1; k >= 0; k -= 1) {
        const b = RECENT_BATCHES[k];
        if (b.chunks.length === t && Date.now() - b.at <= 60000) return b.chunks;
    }
    return null;
}

function plainify(s) {
    return String(s)
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1：$2')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^\s*[-*]\s+/gm, '· ');
}

function splitForHumanRaw(text, { maxSeg = DEFAULT_MAX_SEG, maxLen = DEFAULT_MAX_LEN } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) return [];
    if (process.env.QQBOT_HUMANIZE === '0') return [raw];
    if (raw.startsWith('⚠️') || raw.includes('```') || /(^|\n)\s*\|.+\|\s*(\n|$)/.test(raw)) return [raw];

    const body = plainify(raw);

    let parts = body.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length <= 1) {
        if (body.length <= maxLen) return [body];
        parts = splitSentences(body);
    }
    if (parts.length <= 1) return [body];

    if (parts.length > maxSeg) {
        const per = Math.ceil(parts.length / maxSeg);
        const merged = [];
        for (let i = 0; i < parts.length; i += per) merged.push(parts.slice(i, i + per).join('\n'));
        parts = merged;
    }
    return parts.slice(0, maxSeg).map((s) => s.trim()).filter(Boolean);
}

export function splitForHuman(text, opts) {
    const out = splitForHumanRaw(text, opts);
    rememberBatch(out);
    return out;
}

export function humanizeDelayMs(i, _total = 1) {
    const idx = Number.isFinite(i) ? Math.floor(i) : 0;
    const base = Number(process.env.QQBOT_HUMANIZE_DELAY_MS ?? 650);
    const safe = Number.isFinite(base) && base >= 0 ? base : 650;

    if (!typingEnabled()) {
        if (idx <= 0) return 0;
        return safe + Math.floor(Math.random() * 450);
    }

    const chunks = batchFor(_total);
    if (idx <= 0) return typingDelayMs(chunks ? chunks[0] : '', null);

    const chunk = chunks && typeof chunks[idx] === 'string' ? chunks[idx] : '';
    const prev = chunks && typeof chunks[idx - 1] === 'string' ? chunks[idx - 1] : '';
    return safe + Math.floor(Math.random() * 450) + typingDelayMs(chunk, prev);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
