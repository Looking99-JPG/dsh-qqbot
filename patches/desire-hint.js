import { desireLine, desireUpgrades } from './affect-lexicon.js';

const COOLDOWN_MS = (() => {
    const n = Number(process.env.QQBOT_DESIRE_COOLDOWN_MIN ?? 30);
    return Number.isFinite(n) && n >= 0 ? n * 60 * 1000 : 30 * 60 * 1000;
})();
const lastAt = new Map();

const SIGNALS = [
    { id: 'kou', re: /(吃饭|吃饭了|吃了吗|吃什么|吃啥|想吃|请客|外卖|奶茶|零食|饿|馋|白饭|下馆子|火锅|烧烤)/ },
    { id: 'mu', re: /(看图|这张图|图片|发图|截图|这图|图上)/ },
    { id: 'er', re: /(语音|听一下|发条语音|语音条)/ },
    { id: 'yi', re: /(鲸鱼娘|小鲸鱼|大肥鱼|大鲸鱼|本鲸)|(你叫什么|你是谁|你是啥|你在干嘛|你在干什么|你喜欢|你觉得|你会不会|你怎么想|你的看法|你几岁|你多大|你住哪|你玩什么|你平时|你爱)/ },
];

function enabled() {
    return String(process.env.QQBOT_DESIRE ?? '').trim() !== '0';
}

let upIdx = 0;

const UP_BY_DESIRE = {
    kou: 'accept',
    mu: 'speak',
    er: 'speak',
    yi: 'speak',   
};

const FALLBACK_LINE = {
    yi: '意欲：被叫到名字、被问到自己的事，就是想被看见 —— 直接说一句自己的真话，别打太极。',
};

export function desireHint(text, { now = Date.now() } = {}) {
    if (!enabled()) return '';
    const t = String(text ?? '');
    if (!t.trim()) return '';
    for (const s of SIGNALS) {
        if (!s.re.test(t)) continue;
        const prev = lastAt.get(s.id) || 0;
        if (now - prev < COOLDOWN_MS) return '';   
        let line = '';
        try { line = desireLine(s.id); } catch { line = ''; }
        if (!line) line = FALLBACK_LINE[s.id] || '';
        if (!line) return '';
        let up = '';
        try {
            const want = UP_BY_DESIRE[s.id];
            const list = desireUpgrades();
            const u = list.find((x) => x.id === want) || list[upIdx % (list.length || 1)];
            upIdx += 1;
            if (u) up = ` 这次要更进一步——${u.name}：${u.line}`;
        } catch { up = ''; }
        lastAt.set(s.id, now);
        return `〔欲〕${line}${up}\n`;
    }
    return '';
}

export function _reset() {
    lastAt.clear();
    upIdx = 0;
}
