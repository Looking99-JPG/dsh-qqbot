import { memePlaybook } from './lexicon.js';

const COOLDOWN_MS = 4 * 60_000;
const HOURLY_MAX = 5;

const LAUGH = /(哈哈|hhh|h+h{2,}|笑死|笑不活|绷不住|难绷|绷了|233|乐死|乐了|草草|草$)/i;
const MEME = /(何意味|窝趣|补兑|真滋|带派|神了|典中典|典$|就这|急了|啊这|不愧是你|你可真是|唐(?!朝)|离谱|逆天|笑嘻)/;
const SELF = /(我(太|好)?菜|我是?fw|我废了|我不行|我又菜又爱玩|我手残|本菜)/i;

const SERIOUS = /(多少|怎么|为什么|在哪|掉率|价格|报价|几p|配卡|面板|词条|伤害|值几|哪个好|能不能|可不可以|求|帮我|攻略|教程|怎么打|要不要)/;
const LOW = /(难受|想哭|崩溃|撑不住|累死|好累|失恋|辞职|生病|发烧|头疼|睡不着)/;
const OPS = /(node\s|tools[\\/]|\.mjs|https?:\/\/|@全体)/i;

const state = new Map();

function enabled() {
    return String(process.env.QQBOT_JOKE ?? '1') !== '0';
}

export function jokeScene(text) {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (t.length < 4 || t.length > 60) return { joke: false, why: 'len' };
    if (OPS.test(t)) return { joke: false, why: 'ops' };
    if (SERIOUS.test(t)) return { joke: false, why: 'serious' };
    if (LOW.test(t)) return { joke: false, why: 'low' };
    if (SELF.test(t)) return { joke: true, why: 'self' };
    if (LAUGH.test(t)) return { joke: true, why: 'laugh' };
    if (MEME.test(t)) return { joke: true, why: 'meme' };
    return { joke: false, why: 'none' };
}

export function jokeHint(text, { peerId = '' } = {}) {
    if (!enabled()) return '';
    const sc = jokeScene(text);
    if (!sc.joke) return '';
    const key = String(peerId || '_');
    const now = Date.now();
    const st = state.get(key) || { at: 0, hour: 0, n: 0 };
    if (now - st.at < COOLDOWN_MS) return '';
    if (now - st.hour > 3600_000) { st.hour = now; st.n = 0; }
    if (st.n >= HOURLY_MAX) return '';
    st.at = now;
    st.n += 1;
    state.set(key, st);
    const tip = sc.why === 'self'
        ? '他自己先低了，别安慰、别分析——跟着自贬半句，或把他那句往下加码'
        : '他这句是材料不是问题：顺着推半句或拐个弯，别解释、别复述原句';
    let pb = '';
    try { pb = memePlaybook(String(text ?? ''), { n: 1 }); } catch { pb = ''; }
    return `〔玩笑〕${tip}（≤15 字，接不住就按正经答）\n` + (pb ? pb + '\n' : '');
}

export function _reset() {
    state.clear();
}

export function _state() {
    return [...state.entries()].map(([k, v]) => ({ peerId: k, ...v }));
}
