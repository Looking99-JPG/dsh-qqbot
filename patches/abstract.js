import { readFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const OVR_FILE = process.env.QQBOT_ABSTRACT_FILE
    || join(homedir(), '.dsh-qqbot', 'abstract.json');

const MAP = new Map(Object.entries({
    'yyds': '永远的神', 'xswl': '笑死我了', 'kswl': '嗑死我了', 'awsl': '啊我死了',
    'u1s1': '有一说一', 'srds': '虽然但是', 'nsdd': '你说得对', 'zqsg': '真情实感',
    'yygq': '阴阳怪气', 'gkd': '搞快点', 'xdm': '兄弟们', 'jrm': '家人们',
    'dbq': '对不起', 'bhys': '不好意思', 'pyq': '朋友圈', 'szd': '是真的',
    '蚌埠住了': '绷不住了', '蚌埠住': '绷不住', '尊嘟假嘟': '真的假的',
    '栓Q': 'thank you', '栓q': 'thank you', '芭比Q了': '完蛋了',
    '退！退！退！': '滚开', '我谔谔': '我无语了',
    '👴': '爷', '🐎': '马', '🐮': '牛', '🍋': '酸',
    '🤡': '小丑', '🐶': '狗', '🙏': '求', '💀': '死了',
}));

const KEYS = [...MAP.keys()].sort((a, b) => b.length - a.length);

const MAX_HITS = 4;

export function findAbstract(text) {
    const t = String(text ?? '');
    if (!t) return [];
    const used = [];
    const hits = [];
    for (const k of KEYS) {
        if (hits.length >= MAX_HITS) break;
        let idx = t.indexOf(k);
        while (idx >= 0) {
            const end = idx + k.length;
            if (!used.some(([a, b]) => idx < b && end > a)) {
                used.push([idx, end]);
                hits.push({ from: k, to: MAP.get(k) || '' });
                break;
            }
            idx = t.indexOf(k, idx + 1);
        }
    }
    return hits;
}

export function abstractHint(text) {
    if (String(process.env.QQBOT_ABSTRACT ?? '1') === '0') return '';
    const hits = findAbstract(text);
    if (!hits.length) return '';
    const pairs = hits.map((h) => `${h.from}=${h.to}`).join(' · ');
    return `〔归一化〕原文里的抽象写法：${pairs}（按标准写法理解，别把对照念出来）`;
}

let ovrCache = { key: '', map: {} };
function loadOverride() {
    try {
        if (!existsSync(OVR_FILE)) return {};
        const st = statSync(OVR_FILE);
        const key = `${st.mtimeMs}:${st.size}`;
        if (ovrCache.key === key) return ovrCache.map;
        const j = JSON.parse(readFileSync(OVR_FILE, 'utf8'));
        const map = {};
        for (const [k, v] of Object.entries(j || {})) {
            const n = Number(v);
            if (n === 0 || n === 1 || n === 2) map[String(k)] = n;
        }
        ovrCache = { key, map };
        return map;
    } catch { return {}; }
}

export function abstractLevel(peerId) {
    if (String(process.env.QQBOT_ABSTRACT ?? '1') === '0') return 0;
    const raw = Number(process.env.QQBOT_ABSTRACT_LV ?? 1);
    const base = raw === 0 || raw === 2 ? raw : 1;
    const ovr = loadOverride();
    const k = String(peerId ?? '');
    if (k && Object.prototype.hasOwnProperty.call(ovr, k)) return ovr[k];
    return base;
}

const RULE = {
    0: '',
    1: '〔抽象档1〕可以零星用网络词（离谱/绷不住/绝了），正文保持中文，别拿 emoji 替字。\n',
    2: '〔抽象档2〕对方先玩梗时可跟着玩（抽象词/短梗），但**答案正文必须仍是中文**，emoji 只做点缀；被追问正经问题立刻回到 1。\n',
};

export function abstractRule(level) {
    return RULE[Number(level)] || '';
}

export function abstractSelftest() {
    let bad = 0;
    const cases = [
        ['yyds 蚌埠住了 👴 xswl', 4],
        ['今天打什么', 0],
        ['', 0],
        ['尊嘟假嘟啊', 1],
    ];
    for (const [t, want] of cases) {
        const got = findAbstract(t).length;
        if (got !== want) { console.log('FAIL hint', JSON.stringify(t), 'got', got, 'want', want); bad++; }
    }
    if (abstractRule(0) !== '') { console.log('FAIL rule(0) 必须空'); bad++; }
    if (!abstractRule(1) || !abstractRule(2)) { console.log('FAIL rule(1/2) 必须非空'); bad++; }
    if (abstractLevel('__none__') !== 1) { console.log('FAIL 默认档位应为 1'); bad++; }
    console.log(bad ? 'abstract selftest FAIL ' + bad : 'abstract selftest OK');
    return bad === 0;
}

if (process.argv[1] && /abstract\.js$/.test(process.argv[1])) {
    process.exit(abstractSelftest() ? 0 : 1);
}
