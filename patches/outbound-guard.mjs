import { appendFileSync } from "node:fs";
import { lastSayOf, lastMentionAtOf } from "./inbound-session-record.mjs";

const SKIP_MARK = /\[\[SKIP\]\]/i;
const SKIP_STRIP = /\[\[SKIP\]\]/gi;
const SELF_HUSH = /^(我|本鲸|咱)?(先|今天|就)?(不说话|不吭声|不吭气|不说了|不回了|不回)(了|啦|吧|啊|哦)?[。.!！~～…\s]*$/;
const SHORT_HUSH = /^(我|本鲸|咱)[^。！？!?\n]{0,8}(不说话|不吭声|不说了|不回了|不回)/;
const NARRATION = /^[（(][^）)]{0,40}[）)]$/;
const QUESTION_ONLY = /^[?？\s]+$/;
const CONTENT = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7afA-Za-z0-9]/;
const EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D]/u;
const INTERNAL = /交接|台账|evo-\d+|framework|D:[\\/]+qqbot-data|群档/i;
const INTERNAL_TAG = /〔(群档|档案|记忆|交情|记忆·[^〕]*|群档·内部|系统[^〕]{0,12}|自身|识人|欲|复读|玩笑|我在别的群[^〕]{0,8}|主人[^〕]{0,6}|心情|状态·内部|今日)[^〕]{0,40}〕/;
const PROFILE_FIELD = /(均长\s*[=＝:：]?\s*\d|连发\s*[=＝:：]?\s*\d+(?:\.\d+)?\s*[%％]|(?<![低中高])置信\s*[=＝:：]\s*(?:高|中|低|待核|待核验|未知|很高|较高|一般)|(要点|是谁|爱干|对机器人)\s*[：:]|[｜|]\s*口径\s*[：:])/;

function stripBrackets(text) {
    return String(text)
        .replace(/^[（(【\[]+/, '')
        .replace(/[）)】\]]+$/, '')
        .trim();
}

export function isPunctOnly(text) {
    const t = String(text ?? '').replace(/[\s\u200b-\u200d\ufeff]/g, '');
    if (t === '')
        return true;
    if (QUESTION_ONLY.test(t))
        return false;
    if (CONTENT.test(t))
        return false;
    if (EMOJI.test(t))
        return false;
    return true;
}

export function stripSkipMark(text) {
    return String(text ?? '')
        .replace(SKIP_STRIP, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[ \t]+/gm, '')
        .trim();
}

export function classifyOutbound(text) {
    const raw = String(text ?? '');
    const t = raw.trim();
    if (t === '')
        return { drop: true, rule: 'empty' };
    if (SKIP_MARK.test(raw)) {
        const cleaned = stripSkipMark(raw);
        if (!cleaned)
            return { drop: true, rule: 'skip-marker' };
        const rest = classifyOutbound(cleaned);
        if (rest.drop)
            return rest;
        return { drop: false, rule: null, text: cleaned };
    }
    const core = stripBrackets(t);
    if (SELF_HUSH.test(core) || SHORT_HUSH.test(core))
        return { drop: true, rule: 'silence-decl' };
    if (NARRATION.test(t))
        return { drop: true, rule: 'narration-only' };
    if (isPunctOnly(t))
        return { drop: true, rule: 'punct-only' };
    if (INTERNAL_TAG.test(raw))
        return { drop: true, rule: 'internal-tag' };
    if (INTERNAL.test(raw))
        return { drop: true, rule: 'internal-term' };
    if (PROFILE_FIELD.test(raw))
        return { drop: true, rule: 'profile-field' };
    return { drop: false, rule: null };
}

const STRAY_AT = /^[\s]*[@＠](?=[\s]|$)[\s]*/gm;
export function stripStrayAt(text) {
    const src = String(text ?? '');
    if (!/[@＠]/.test(src)) return src;
    const out = src.replace(STRAY_AT, '').replace(/^\s*\n+/, '');
    return out.trim() === '' ? '' : out;
}

export function guardOutbound(text, opts = {}) {
    if (opts !== null && typeof opts === 'object' && opts.forceDrop === true)
        return { drop: true, rule: 'negctl-force' };
    return classifyOutbound(text);
}

export function isSkipOnly(text) {
    return classifyOutbound(text).rule === 'skip-marker';
}


export function shouldSuppressImageTurn({ scope, mentioned, hasImage, inConversation, askedImage } = {}) {
    if (scope !== 'group' || hasImage !== true || mentioned === true) return false;
    if (inConversation === true) return false;
    if (askedImage === true) return false;
    return true;
}

export function imagePersistenceAllowed({ scope, mentioned, askedImage, imageGuardTurn, imgGroupTrusted } = {}) {
    if (imageGuardTurn === true) return false;   
    if (imgGroupTrusted === true) return true;
    if (scope === 'c2c') return true;
    return mentioned === true || askedImage === true;
}

export function imgConvMinutes(env = process.env) {
    const n = Number(env?.QQBOT_IMG_CONV_MIN);
    return Number.isFinite(n) && n >= 0 ? n : 30;
}

export function inConversationWindow(record, minutes, now = Date.now()) {
    if (!record || typeof record !== 'object') return false;
    const m = Number(minutes);
    const win = (Number.isFinite(m) && m >= 0 ? m : 30) * 60000;
    return [lastSayOf(record).lastSayAt, lastMentionAtOf(record)]
        .some((t) => Number(t) > 0 && now - Number(t) < win);
}

const IMAGE_REF = /(这|那)(张|幅|个)图|图里|图中|图上的|截图里|照片里|画面里/;
export function mentionsImageContent(text) {
    return IMAGE_REF.test(String(text ?? ''));
}

const REPLY_LABEL_MARK = /(?:^|[。！？!?；;\n])\s*(?:回一句|回个|回一句短的|一句|一句轻的|一句短的)[^：:\n]{0,12}[：:]/;
const SELF_REPLY_PLAN = /^(?:本鲸|本鯨|我)(?:就|先|再|还是|直接)?回(?:一句|个|条)[^：:。！？!?\n]{0,12}(?:就好|就行|即可)/;
const TONE_ALT_PLAN = /(?:^|[。！？!?；;\n])\s*(?:或者|要么|换个)(?:俏皮|阴阳|说法|语气)(?:怪气|一点|档|的)?\s*(?:[：:「“"'（(]|$)/;
const PLAN_SPEAKER_HEAD = /^〔[^〕\n]{1,24}〕\s*(?:问|说|回|答|讲|吐槽|提到)(?:[「“"'『]|的?(?:应该)?是|[：:])/;
const META_MARK = [
    PLAN_SPEAKER_HEAD,
    /这轮接的/,
    REPLY_LABEL_MARK,
    SELF_REPLY_PLAN,
    TONE_ALT_PLAN,
    /^(他|她|对方|群友|这人)问的(应该)?是/,
    /(语气档|半熟客气档|熟客俏皮档|冷淡克制档|陌生档)/,
];
const META_SENTENCE_MARK = [
    /(?:^|[。！？!?；;\n])\s*太干(?=[。！？!?；;\n]|$)/,
    /(?:^|[。！？!?；;\n])\s*别编(?:了)?(?=[。！？!?\n]|$)/,
    /(?:^|[。！？!?；;\n])\s*别展开(?=[。！？!?；;：:\n]|$)/,
];
const REPLY_EXTRACT = [
    /^(?:一句|一句轻的|一句短的|回一句|回个)[^：:]{0,10}[：:]\s*(.+)$/,
];
const IMAGE_ANALYSIS = /^[\s]*[图圖里]|图(片上|中)|表情包/;
export function stripMetaPlan(text) {
    const raw = String(text ?? '');
    if (!raw.trim()) return '';
    const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const strongMeta = lines.some((l) => META_MARK.some((re) => re.test(l)));
    const softMeta = lines.length >= 2 && lines.some((l) => META_SENTENCE_MARK.some((re) => re.test(l)));
    const meta = strongMeta || softMeta;
    if (!meta) return raw.trim();
    const replies = [];
    for (const line of lines) {
        for (const re of REPLY_EXTRACT) {
            const m = re.exec(line);
            if (m && m[1] && !META_MARK.some((r) => r.test(m[1]))) replies.push(m[1].trim());
        }
    }
    const kept = replies.filter((s) => !(IMAGE_ANALYSIS.test(s)));
    return kept.join('\n').trim();
}

export const SWALLOW_LOG = 'D:/qqbot-data/QQ群数据/出站吞条日志.jsonl';
export function buildSwallowRow({ peerId, rule, text, at } = {}) {
    return {
        t: at || new Date().toISOString(),
        peerId: peerId === undefined || peerId === null ? '' : String(peerId),
        rule: String(rule || 'unknown'),
        text: String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    };
}

export function logSwallowed(opts = {}) {
    const row = buildSwallowRow(opts);
    const file = process.env.QQBOT_SWALLOW_LOG || SWALLOW_LOG;
    try {
        appendFileSync(file, JSON.stringify(row) + '\n', 'utf8');
    }
    catch {  }
    return row;
}
