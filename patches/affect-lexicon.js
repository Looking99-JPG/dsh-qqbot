import { readFileSync, statSync } from 'node:fs';

const DEFAULT_FILE = 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/核心/情感词典.json';

let cache = null;        
let warned = false;

export function affectFile() {
    return process.env.QQBOT_AFFECT_FILE || DEFAULT_FILE;
}

function enabled() {
    return String(process.env.QQBOT_AFFECT ?? '').trim() !== '0';
}

export function loadLexicon() {
    if (!enabled()) return null;
    const f = affectFile();
    try {
        const st = statSync(f);
        const noCache = String(process.env.QQBOT_AFFECT_CACHE ?? '') === '0';
        if (!noCache && cache && cache.mtimeMs === st.mtimeMs) return cache.data;
        const data = JSON.parse(readFileSync(f, 'utf8'));
        if (!data || !Array.isArray(data.items) || data.items.length === 0) return null;
        cache = { mtimeMs: st.mtimeMs, data };
        return data;
    } catch (err) {
        if (!warned) {
            warned = true;
            try { console.warn('[affect] 情感词典读不到，语义层降级为空: ' + (err instanceof Error ? err.message : String(err))); } catch {  }
        }
        return null;
    }
}

const norm = (s) => String(s ?? '').trim();

const EN_SHORT_SLUR = '(?<![a-z])(?:fw|sb|cnm|nt)(?![a-z])';
export const INSULT_RE = new RegExp('(扎啤|傻逼|沙壁|煞笔|纱布|废物|垃圾机器人|垃圾|闭嘴|滚出去|滚|' + EN_SHORT_SLUR + '|畜生|狗东西|你妈|妈逼|婊子)', 'i');
export const BELITTLE_RE = /(拉胯|不如别人|比不过|菜鸡|就这水平|丢人|废物点心|什么破机器人|还不如)/i;
export const BOT_NAME_RE = /(大肥鱼|鲸鱼娘|小鲸鱼|本鲸|肥鱼)/;
export const JOKE_RE = /(哈哈|hhh|hh|笑死|乐子|绷不住|绷|233|草草|(?<!别)(?<!不)(?<!不要)笑(?![话脸柄点])|草(?![稿率原地莓神]))/i;
export const THIRD_PARTY_BASE_RE = /(他|她|人家|别人)/;
export const THIRD_PARTY_RE = /(他|她|人家|别人|同事|朋友|老板|室友|同学)/;

export function item(key) {
    const lex = loadLexicon();
    if (!lex) return null;
    const k = norm(key);
    if (!k) return null;
    return lex.items.find((x) => x && (x.id === k || x.name === k)) || null;
}

export function lineFor(key) {
    const it = item(key);
    const line = it && norm(it.line);
    return line || '';
}

export function nameFor(key) {
    const it = item(key);
    return it ? norm(it.name) : '';
}

export function forTopic(topic) {
    const lex = loadLexicon();
    if (!lex) return null;
    const t = norm(topic);
    const key = lex.topicMap && lex.topicMap[t];
    if (!key) return null;
    const it = item(key);
    if (!it) return null;
    return {
        key,
        name: norm(it.name),
        line: norm(it.line),
        why: norm(lex.topicWhy && lex.topicWhy[t]),
    };
}

export function affinityBandOf(aff) {
    const v = Number(aff) || 0;
    if (v <= -15) return 'cold';
    if (v <= -5) return 'faint';
    if (v >= 15) return 'warm';
    return 'normal';
}

export function angerTierOf(anger) {
    const v = Number(anger) || 0;
    if (v >= 50) return '骂急眼';
    if (v >= 25) return '含蓄反杀';   
    if (v >= 12) return '阴阳';
    if (v >= 1) return '嘴碎';
    return '正常';
}

export function forState({ anger = 0, affinity = 0, signal = '', plain = false, band = '', angerTier = '', muted = false } = {}) {
    const a = Number(anger) || 0;
    const aff = Number(affinity) || 0;
    const ab = band || affinityBandOf(aff);
    const at = angerTier || angerTierOf(a);
    let key = null;
    if (at === '阴阳' || at === '含蓄反杀' || at === '明怼' || at === '骂急眼') key = 'nu';   
    else if (ab === 'warm') key = 'ai';                                 
    else if (ab === 'cold' || ab === 'faint') key = 'wu_e';             
    if (!key) {
        const sg = norm(signal);
        if (sg === 'xi' || sg === 'ai_bei' || sg === 'le') key = sg;   
    }
    if (!key) {
        if (!plain) return null;
        return { key: 'pingchang', name: '平常', line: plainLine({ muted }) };
    }
    const it = item(key);
    if (!it) return null;
    return { key, name: norm(it.name), line: norm(it.line) };
}

const PLAIN_LINE_LEGACY = '平常：正常接话，语气放轻，一句就够。';
const PLAIN_LINE_WARM = '平常：正常接话就好，该笑就笑、想接梗就接，不用端着。';
const PLAIN_LINE_MUTED = '平常：正常接话，话放软一点，不用硬找话题。';
const plainLine = ({ muted = false } = {}) => {
    if (String(process.env.QQBOT_WARM_PLAIN ?? '1') === '0') return PLAIN_LINE_LEGACY;
    return muted ? PLAIN_LINE_MUTED : PLAIN_LINE_WARM;
};

const XI_RE = /(厉害|牛逼|牛啊|强啊|靠谱|太对了|讲得好|好评|夸你|谢谢|感谢|辛苦了?|开心|高兴|恭喜|生日快乐|上岸|考上|通过了|升职|加薪|脱单|中奖)/;
const LE_RE = /(哈哈|笑死|好笑|好玩|绷不住|绝了|太逗|整活|笑出声|梗|草生)/;
const AI_RE = /(好累|累死|撑不住|破防|emo|心态崩|心态炸|想哭|难受|委屈|失眠|心累|烦死|好烦|倒霉|失恋|难过|崩溃|掉线|断线|宕机|失忆|丢记忆|记忆没了|上下文没了|把我忘了|忘了我)/i;

export function feelSignal(text) {
    try {
        const t = String(text ?? '');
        if (!t.trim()) return '';
        if (AI_RE.test(t)) return 'ai_bei';
        if (XI_RE.test(t)) return 'xi';
        return '';
    } catch { return ''; }
}

export function feelFun(text) {
    try {
        const t = String(text ?? '');
        if (!t.trim()) return '';
        if (AI_RE.test(t)) return '';
        return LE_RE.test(t) ? 'le' : '';
    } catch { return ''; }
}

const SELF_MAP = {
    offline: 'ju',
    degrade: 'ju',
    'memory-frozen': 'ju',
    error: 'huang',
    'send-fail': 'huang',
    recall: 'huang',
};

export function forSelf(kind) {
    const key = SELF_MAP[norm(kind)];
    if (!key) return null;
    const it = item(key);
    if (!it) return null;
    return { key, name: norm(it.name), line: norm(it.line) };
}

export function allNames() {
    const lex = loadLexicon();
    if (!lex) return [];
    return lex.items.map((x) => norm(x?.name)).filter(Boolean);
}


export function desire(key) {
    const lex = loadLexicon();
    if (!lex || !Array.isArray(lex.desires)) return null;
    const k = norm(key);
    if (!k) return null;
    return lex.desires.find((x) => x && (x.id === k || x.name === k)) || null;
}

export function desireLine(key) {
    const d = desire(key);
    return d ? norm(d.line) : '';
}


export function attackCeiling({ anger = 0, affinity = 0, isOwner = false, joked = false } = {}) {
    if (isOwner) return 0;                  
    const a = Number(anger) || 0;
    if (a >= 50) return 4;                  
    if (a >= 15) return 3;                  
    if (joked) return 2;                    
    return 0;
}

const MOVES_BY_LEVEL_V1 = {
    0: [],
    1: ['short', 'backq'],
    2: ['label', 'flatter'],
    3: ['backq', 'short', 'evidence'],
    4: ['evidence', 'short'],
};
const MOVES_BY_LEVEL_V2 = {
    0: [],
    1: ['short', 'backq'],
    2: ['mirror', 'pick', 'polite'],
    3: ['literal', 'precise', 'care'],
    4: ['evidence', 'mirror'],
};
const MOVES_BY_LEVEL = String(process.env.QQBOT_MOVES_V2 ?? '1') === '0' ? MOVES_BY_LEVEL_V1 : MOVES_BY_LEVEL_V2;


export function forAttack(level) {
    const lex = loadLexicon();
    if (!lex || !lex.attack) return null;
    const lv = Math.max(0, Math.min(4, Number(level) || 0));
    if (lv <= 0) return null;
    const hit = (lex.attack.levels || []).find((x) => Number(x.level) === lv);
    if (!hit) return null;
    const ids = MOVES_BY_LEVEL[lv] || [];
    const moves = (lex.attack.moves || [])
        .filter((m) => ids.includes(m.id))
        .map((m) => ({ name: norm(m.name), line: norm(m.line), sample: norm(m.sample) }));
    const useOld = lv === 3 && String(process.env.QQBOT_ATTACK_L3 ?? '').trim() === 'old';
    const legacy = useOld && hit.legacy && typeof hit.legacy === 'object'
        && (norm(hit.legacy.name) || norm(hit.legacy.line)) ? hit.legacy : null;
    return {
        level: lv,
        name: legacy ? norm(legacy.name) : norm(hit.name),
        line: legacy ? norm(legacy.line) : norm(hit.line),
        samples: Array.isArray(hit.samples) ? hit.samples : [],
        moves,
    };
}

export function lintLine(text, { scope = 'attack' } = {}) {
    const t = String(text ?? '').trim();
    const out = [];
    if (!t) return ['空 line'];
    const quoted = [...t.matchAll(/[「『"“]([^」』"”]*)[」』"”]/g)].map((m) => m[1].trim());
    for (const q of quoted) {
        if ([...q].length > 6) out.push('R1 台词化：引号内「' + q + '」' + [...q].length + ' 字 >6');
    }
    if (scope === 'attack') {
        if (!/\d|一|二|两|三|四|五|六|七|八|九|十|零|半|最多|至少|以内|封顶/.test(t)) {
            out.push('R2 缺数字边界：这条没有可执行的量');
        }
        if (/^[不别毋勿]/.test(t)) out.push('R3 否定式起手：把「别…」留给 dont 字段');
    }
    return out;
}

export function attackForbidden() {
    const lex = loadLexicon();
    return lex?.attack?.forbidden ? lex.attack.forbidden.map(norm) : [];
}

export function attackUpgrades() {
    const lex = loadLexicon();
    const list = lex?.attack?.upgrades;
    if (!Array.isArray(list)) return [];
    return list.map((u) => ({ id: norm(u.id), name: norm(u.name), line: norm(u.line) })).filter((u) => u.line);
}

const HARD_LINES_DEFAULT = [
    { why: '不碰家人', re: /(你妈|你妈逼|全家|死全家|你全家)/ },
    { why: '不碰性', re: /(操你|日你|上你|睡你|裸聊|裸照|约炮|强奸)/ },
    { why: '不碰地域/身份', re: /(河南人|东北人|外地狗|乡下人|残疾人|精神病吧)/ },
];
let hardCache = { data: null, lines: HARD_LINES_DEFAULT };
function hardLines() {
    const lex = loadLexicon();
    if (!lex) return HARD_LINES_DEFAULT;
    if (hardCache.data === lex) return hardCache.lines;
    let lines = null;
    try {
        const rules = lex?.attack?.forbiddenRules;
        if (Array.isArray(rules)) {
            const list = [];
            for (const r of rules) {
                if (!r || r.enforce !== 'hardLine') continue;
                const src = String(r.re ?? '').trim();
                if (!src) continue;
                try { list.push({ why: norm(r.why), re: new RegExp(src) }); } catch {  }
            }
            const required = HARD_LINES_DEFAULT.map((h) => h.why);
            if (required.every((w) => list.some((h) => h.why === w))) lines = list;
        }
    } catch { lines = null; }
    hardCache = { data: lex, lines: lines || HARD_LINES_DEFAULT };
    return hardCache.lines;
}

export const AGGRESSIVE_RE = new RegExp('(傻逼|煞笔|纱布|废物|垃圾机器人|垃圾|闭嘴|滚出去|滚|' + EN_SHORT_SLUR + '|畜生|狗东西|婊子|拉胯|菜鸡|就这水平|丢人|还不如|你妈|去死)', 'i');
const AGGRESSIVE = AGGRESSIVE_RE;

export function isAggressive(text) {
    const t = String(text ?? '');
    if (!t) return false;
    return !!attackViolation(t) || AGGRESSIVE.test(t);
}

export function attackViolation(text) {
    const t = String(text ?? '');
    if (!t) return '';
    for (const h of hardLines()) if (h.re.test(t)) return h.why;
    return '';
}


const PERSONA_ALIAS = { type: 'types', types: 'types', attach: 'attach', defense: 'defense', bigfive: 'bigfive' };
const PERSONA_ORDER = ['types', 'attach', 'defense', 'bigfive'];

export function forPersona(key, kind = null) {
    const lex = loadLexicon();
    if (!lex || !lex.persona) return null;
    const k = norm(key);
    if (!k) return null;
    const buckets = kind ? [PERSONA_ALIAS[norm(kind)] || norm(kind)] : PERSONA_ORDER;
    for (const bucketName of buckets) {
        const bucket = lex.persona[bucketName];
        if (!Array.isArray(bucket)) continue;
        const hit = bucket.find((x) => x && (x.id === k || x.name === k));
        if (hit) return { group: bucketName, id: norm(hit.id), name: norm(hit.name), line: norm(hit.line) };
    }
    return null;
}

export function personaDiscipline() {
    const lex = loadLexicon();
    return norm(lex?.persona?.note);
}


function upgradesOf(bucket) {
    const list = bucket;
    if (!Array.isArray(list)) return [];
    return list.map((u) => ({ id: norm(u.id), name: norm(u.name), line: norm(u.line) })).filter((u) => u.line);
}

export function personaUpgrades() {
    const lex = loadLexicon();
    return upgradesOf(lex?.persona?.upgrades);
}

export function careUpgrades() {
    const lex = loadLexicon();
    return upgradesOf(lex?.care?.upgrades);
}

export function desireUpgrades() {
    const lex = loadLexicon();
    return upgradesOf(lex?.desireUpgrades);
}

export function upgradeAt(kind, idx = 0) {
    const map = {
        attack: () => (loadLexicon()?.attack?.upgrades),
        persona: () => (loadLexicon()?.persona?.upgrades),
        care: () => (loadLexicon()?.care?.upgrades),
        desire: () => (loadLexicon()?.desireUpgrades),
    };
    const fn = map[norm(kind)];
    if (!fn) return null;
    const list = upgradesOf(fn());
    if (!list.length) return null;
    return list[Math.abs(Number(idx) || 0) % list.length];
}

export function _reset() {
    cache = null;
    warned = false;
    hardCache = { data: null, lines: HARD_LINES_DEFAULT };
}
