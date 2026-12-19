import { readFileSync, writeFileSync, appendFileSync, mkdirSync, statSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { forState as affectForState, affinityBandOf, attackCeiling, forAttack, feelSignal as feelSignalOf, feelFun as feelFunOf, INSULT_RE, BELITTLE_RE, BOT_NAME_RE, JOKE_RE, THIRD_PARTY_BASE_RE } from './affect-lexicon.js';
import { quipLine, sceneOf } from './quip.js';
import { conflictStateOf, coldDirective } from './conflict-dampen.mjs';

const MOOD_DIR = join(process.env.USERPROFILE || '.', '.dsh-qqbot');
const FILE = process.env.QQBOT_MOOD_FILE || join(MOOD_DIR, 'mood.json');
const EVENTS_FILE = process.env.QQBOT_MOOD_EVENTS_FILE || join(MOOD_DIR, 'mood-events.jsonl');
const TODAY_FILE = process.env.QQBOT_MOOD_TODAY_FILE || join(MOOD_DIR, 'mood-today.json');
const SHAPE_DEFAULT = join(MOOD_DIR, 'shape-log.jsonl');
const shapeFile = () => process.env.QQBOT_SHAPE_LOG_FILE || SHAPE_DEFAULT;
const DECAY_PER_MIN = Number(process.env.QQBOT_MOOD_DECAY ?? 0.5);
const AFFINITY_PER_DAY = Number(process.env.QQBOT_AFFINITY_DECAY ?? 0.25);

const EVENTS_MAX = 2000;   
const EVENTS_KEEP = 1000;  
const TODAY_CAP = 3;       

const INSULT = INSULT_RE;
const BELITTLE = BELITTLE_RE;   
const PRAISE = /(厉害|牛逼|牛啊|强啊|靠谱|夸)/;
const THANKS = /(谢谢|感谢|辛苦了?|谢啦|多谢|三克油)/;
const APOLOGY = /(对不起|抱歉|我错了|不好意思|我的错|sorry)/i;
const ASK_HELP = /(帮我|帮个忙|怎么弄|怎么办|求教|请教|求救|求助|在线等|急死|好急|很急)/;
const CONGRATS = /(恭喜|生日快乐|上岸了|考上|通过了|升职|加薪|脱单|中奖)/;
const EMO = /(好累|累死|不想活|破防|emo|心态崩|心态炸|撑不住|想哭|好难受)/i;
const BOT_NAME = BOT_NAME_RE;   
const JOKE = JOKE_RE;           
const NICKNAME = /(大肥鱼|老肥鱼|小肥鱼|肥鱼|老飞宇|鲶鱼|胖鱼)/;
const OFFENSE_KEEP = 60;        

const EFFECT = {
    insult:   { anger: 25,  affinity: -5, today: -1 },
    nickname: { anger: 8,   affinity: 0,  today: -0.3 },   
    tease:    { anger: -5,  affinity: 0,  today: 0.5 },
    praise:   { anger: -10, affinity: 3,  today: 1 },
    apology:  { anger: -15, affinity: 3,  today: 0.5 },
    thanks:   { anger: -5,  affinity: 2,  today: 0.5 },
    congrats: { anger: 0,   affinity: 2,  today: 0.5 },
    help:     { anger: 0,   affinity: 1,  today: 0 },
    emo:      { anger: -5,  affinity: 2,  today: -0.5 },
};

function nicknameTodayWeight() {
    const raw = process.env.QQBOT_NICK_TODAY_WEIGHT;
    if (raw === undefined || String(raw).trim() === '') return -0.1;
    const v = Number(raw);
    return Number.isFinite(v) ? v : -0.1;
}

let cache = null;
let todayCache = null;
let eventCount = null;   

function load() {
    if (cache) return cache;
    try { cache = JSON.parse(readFileSync(FILE, 'utf8')); }
    catch { cache = {}; }
    return cache;
}

function save() {
    try {
        mkdirSync(dirname(FILE), { recursive: true });
        writeFileSync(FILE, JSON.stringify(cache), 'utf8');
    } catch {  }
}

function decayAnger(entry, now) {
    if (!entry || !entry.at) return 0;
    const mins = Math.max(0, (now - entry.at) / 60000);
    return Math.max(0, Math.round((entry.anger || 0) - mins * DECAY_PER_MIN));
}

function decayAffinity(entry, now) {
    const aff = Number(entry?.affinity || 0);
    if (!aff) return 0;
    const since = Number(entry?.affAt || entry?.at || now);
    const days = Math.max(0, (now - since) / 86400000);
    const step = Math.min(Math.abs(aff), days * AFFINITY_PER_DAY);
    return Math.round(aff - Math.sign(aff) * step);
}

export function bumpAnger(senderId, delta = 20) {
    try {
        const id = String(senderId ?? '');
        if (!id) return 0;
        load();
        const now = Date.now();
        const cur = cache[id] ?? { anger: 0, affinity: 0 };
        const anger = Math.min(100, Math.max(0, Math.round((entryAnger(cur, now) || 0) + (Number(delta) || 0))));
        cache[id] = { ...cur, anger, at: now, affAt: cur.affAt ?? now };
        save();
        return anger;
    } catch { return 0; }
}

function entryAnger(entry, now) {
    if (!entry || !entry.at) return 0;
    const mins = Math.max(0, (now - entry.at) / 60000);
    return Math.max(0, Math.round((entry.anger || 0) - mins * DECAY_PER_MIN));
}


export function affinityBand(aff) {
    return affinityBandOf(aff);
}
const TIER = (aff) => affinityBand(aff);

const AXES_ON = () => String(process.env.QQBOT_EXPR_AXES ?? '1') !== '0';
const E_HOURS = 3600000;
const clamp01 = (x) => Math.min(1, Math.max(0, Number(x) || 0));

export function expressionAxes(entry, now = Date.now()) {
    if (!AXES_ON()) return { energy: 0.6, interest: 0.5 };
    const eAt = Number(entry?.eAt || now);
    const iAt = Number(entry?.iAt || now);
    const eH = Math.max(0, (now - eAt) / E_HOURS);
    const iH = Math.max(0, (now - iAt) / E_HOURS);
    const energy = clamp01((entry?.energy ?? 0.6) + eH * 0.25);
    const interest = clamp01((entry?.interest ?? 0.5) - iH * 0.30);
    return { energy, interest };
}

const ENERGY_LOW = Math.min(1, Math.max(0, Number(process.env.QQBOT_ENERGY_LOW ?? 0.5)));
const INTEREST_LOW = Math.min(1, Math.max(0, Number(process.env.QQBOT_INTEREST_LOW ?? 0.2)));

const BODY_WORDS = [['尾巴', '尾巴'], ['耳鳍', '耳鳍'], ['呆毛', '呆毛'], ['围裙', '围裙'], ['白饭', '碗'], ['碗', '碗'], ['窗台', '窗台']];
const BODY_ORGAN = ['尾巴', '耳鳍', '呆毛'];   

function bodyWordsOf(text) {
    const t = String(text ?? '');
    if (!t) return [];
    const hit = [];
    for (const [w, name] of BODY_WORDS) if (t.includes(w) && !hit.includes(name)) hit.push(name);
    return hit;
}

const toneCalibOn = () => String(process.env.QQBOT_TONE_CALIB ?? '1') !== '0';
function interestHighThreshold() {
    const raw = process.env.QQBOT_INTEREST_HIGH;
    if (raw === undefined || String(raw).trim() === '') return toneCalibOn() ? 0.2 : 0.5;
    const v = Number(raw);
    if (!Number.isFinite(v)) return toneCalibOn() ? 0.2 : 0.5;
    return Math.min(1, Math.max(0, v));
}
export function expressionBand(aff, anger, energy, interest) {
    if (!AXES_ON()) return affinityBand(aff);
    const a = Number(aff) || 0;
    const g = Number(anger) || 0;
    const e = clamp01(energy ?? 0.6);
    const i = Number.isFinite(Number(interest)) ? clamp01(Number(interest)) : 0.5;   
    if (toneCalibOn()) {
        if (a <= -5 || g >= 40 || e < ENERGY_LOW) return "low";     
        if (a >= 0 && e >= 0.7 && g < 10 && i >= interestHighThreshold()) return "high";
        return "normal";
    }
    if (a <= -5 || g >= 40 || e < ENERGY_LOW || i < INTEREST_LOW) return "low";
    if (a >= 0 && e >= 0.7 && g < 10 && i >= 0.5) return "high";
    return "normal";
}

export function affinityNow(senderId, { now = Date.now() } = {}) {
    try { const e = load()[String(senderId ?? '')]; return e ? decayAffinity(e, now) : 0; } catch { return 0; }
}
export function angerNow(senderId, { now = Date.now() } = {}) {
    try { const e = load()[String(senderId ?? '')]; return e ? decayAnger(e, now) : 0; } catch { return 0; }
}

const FEEL_SIGNAL_MS = 10 * 60 * 1000;
const FEEL_SIGNAL_KEEP = 3;        
const feelSignalAt = new Map();   

function pushSignal(id, key, now) {
    if (!key) return;
    const rec = feelSignalAt.get(id);
    const keys = rec && Array.isArray(rec.keys) ? rec.keys : [];
    keys.push(String(key));
    if (keys.length > FEEL_SIGNAL_KEEP) keys.splice(0, keys.length - FEEL_SIGNAL_KEEP);
    feelSignalAt.set(id, { keys, at: now });
}

function signalNow(id, now) {
    const rec = feelSignalAt.get(id);
    if (!rec || !Array.isArray(rec.keys) || !rec.keys.length) return "";
    if (!Number.isFinite(rec.at)) return "";
    if (now - rec.at > FEEL_SIGNAL_MS || rec.at > now + 60 * 1000) return "";
    const keys = rec.keys.filter(Boolean);
    if (keys.includes('ai_bei')) return 'ai_bei';   
    return keys[keys.length - 1] || "";
}

export function stateLine(senderId, { now = Date.now() } = {}) {
    try {
        if (String(process.env.QQBOT_DUALAFFECT ?? '1') === '0') return '';
        const id = String(senderId ?? '');
        try {
            const __cs = conflictStateOf(id, { now });
            if (__cs.active) return '〔状态·内部〕语气=平静（对这个人处于冲突冷静期：不生气、不接茬、只礼貌收尾；权重 ' + Number(__cs.conflictWeight).toFixed(2) + '）——只用它决定怎么说、别念出来；不据此评价或改档案、不推断对方心情\n';
        } catch {  }
        const anger = Number(angerNow(id, { now })) || 0;
        const aff = Number(affinityNow(id, { now })) || 0;
        const axes = expressionAxes(load()[String(senderId ?? '')], now);
        const band = expressionBand(aff, anger, axes.energy, axes.interest);
        const sig = signalNow(id, now);   
        let tone;
        if (anger >= 40) tone = '炸毛';
        else if (anger >= 15) tone = '不太耐烦';
        else if (sig === 'ai_bei') tone = '有点闷';
        else if (band === 'high' && aff >= 8) tone = '亲昵';
        else if (band === 'low' && axes.energy < ENERGY_LOW) tone = '有点累';
        else if (band === 'low') tone = '有点冷淡';
        else if (sig === 'xi') tone = '有点高兴';       
        else if (sig === 'le') tone = '有点想笑';        
        else tone = '平常';
        let day = '';
        let todayLabel = '';
        try {
            const tm = todayMood();
            todayLabel = String(tm?.label || '');
            if (tm?.note) day = ' · ' + tm.note;
            else if (tm?.label) day = ' · 今天 ' + tm.label;
        } catch {  }
        let feel = '';
        try {
            const muted = todayLabel === 'low' || todayLabel === 'down' || tone === '有点累';
            const f = affectForState({ anger, affinity: aff, signal: sig, plain: true, muted });
            if (f && f.line) {
                const prefix = f.name + '：';
                const lineText = String(f.line);
                feel = ' · 情=' + f.name + '：' + (lineText.startsWith(prefix) ? lineText.slice(prefix.length) : lineText);
            }
        } catch {  }
        let step = '';
        if (band === 'high' && sig !== 'ai_bei') step = ' · 这档可以多走一步：末尾递一句往下问（或递一个反问），别解释。';
        let body = '';
        if (String(process.env.QQBOT_BODY_TRACE ?? '1') !== '0') {
            const e = load()[id] || {};
            const prev = Array.isArray(e.bodyPrev) ? e.bodyPrev : [];
            const prev2 = Array.isArray(e.bodyPrev2) ? e.bodyPrev2 : [];
            const twice = prev.filter((x) => BODY_ORGAN.includes(x) && prev2.includes(x));
            if (twice.length) body = ' · 身体：' + twice[0] + ' 连两条了，这条别写它。';
            else if (prev.length) body = ' · 身体：上一条写过 ' + prev.join('/') + '，同一个别再写。';
        }
        const tail = String(process.env.QQBOT_MOOD_SCOPE ?? '1') !== '0'
            ? '——只用它决定怎么说、别念出来；不据此评价或改档案、不推断对方心情\n'
            : '——只用它决定怎么说，别念出来\n';
        return '〔状态·内部〕语气=' + tone + '（火气 ' + anger + ' · 好感 ' + aff + day + '）' + feel + step + body + tail;
    } catch { return ''; }
}

function ensureEventCount() {
    if (eventCount !== null) return;
    let lines = [];
    try { lines = readFileSync(EVENTS_FILE, 'utf8').split('\n').filter(Boolean); } catch { lines = []; }
    eventCount = lines.length;
    if (eventCount > EVENTS_MAX) {
        lines = lines.slice(-EVENTS_KEEP);
        try { writeFileSync(EVENTS_FILE, lines.join('\n') + '\n', 'utf8'); } catch {  }
        eventCount = lines.length;
    }
}

function truncateEvents() {
    let lines = [];
    try { lines = readFileSync(EVENTS_FILE, 'utf8').split('\n').filter(Boolean); } catch { return; }
    lines = lines.slice(-EVENTS_KEEP);
    try { writeFileSync(EVENTS_FILE, lines.join('\n') + '\n', 'utf8'); } catch {  }
    eventCount = lines.length;
}

function appendEvent(ev) {
    if (process.env.QQBOT_MOOD_EVENTS === '0') return;
    try {
        mkdirSync(dirname(EVENTS_FILE), { recursive: true });
        ensureEventCount();
        appendFileSync(EVENTS_FILE, JSON.stringify(ev) + '\n', 'utf8');
        eventCount += 1;
        if (eventCount > EVENTS_MAX) truncateEvents();
    } catch {  }
}

function quoteOf(t) {
    return String(t).replace(/\s+/g, ' ').trim().slice(0, 60);
}


function localDate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

const round1 = (v) => Math.round(v * 10) / 10;
const clampToday = (v) => Math.max(-TODAY_CAP, Math.min(TODAY_CAP, round1(v)));

function todayState(now) {
    const day = localDate(new Date(now));
    if (todayCache && todayCache.date === day) return todayCache;
    let raw = null;
    try { raw = JSON.parse(readFileSync(TODAY_FILE, 'utf8')); } catch { raw = null; }
    if (raw && raw.date === day) {
        todayCache = { date: day, value: clampToday(Number(raw.value) || 0), counts: raw.counts || {} };
    } else {
        todayCache = { date: day, value: 0, counts: {} };
    }
    return todayCache;
}

function bumpToday(now, kind, weight) {
    if (!weight) return;
    const st = todayState(now);
    st.value = clampToday(st.value + weight);
    st.counts[kind] = (st.counts[kind] || 0) + 1;
    try {
        mkdirSync(dirname(TODAY_FILE), { recursive: true });
        writeFileSync(TODAY_FILE, JSON.stringify(st), 'utf8');
    } catch {  }
}

function describeToday(value) {
    if (value <= -2) return { label: 'down', note: '今天整体挺丧的，回话软一点、别撩' };
    if (value <= -0.5) return { label: 'low', note: '今天有点闷，回话收着点' };
    if (value < 0.5) return { label: 'flat', note: '今天心情平稳，按平时的来' };
    if (value < 2) return { label: 'up', note: '今天整体有点飘，可以皮一点' };
    return { label: 'high', note: '今天心情很好，尾巴都翘起来了' };
}

export function todayMood() {
    const st = todayState(Date.now());
    const value = clampToday(st.value);
    const { label, note } = describeToday(value);
    return { label, value, note };
}

export function updateMood(opts = {}) {
    const { senderId, text, wasMentioned = false, isOwner = false } = opts && typeof opts === 'object' ? opts : {};
    if (process.env.QQBOT_MOOD === '0') {
        try { const __c0 = conflictStateOf(String(senderId ?? ''), { now: Date.now() }); if (__c0.active) return coldDirective(__c0); } catch {  }
        return '';
    }
    const id = String(senderId ?? '');
    if (!id) return '';
    const now = Date.now();
    try { const __c0 = conflictStateOf(id, { now }); if (__c0.active) return coldDirective(__c0); } catch {  }
    const db = load();
    const prev = db[id] || {};
    const anger = decayAnger(prev, now);
    const affinity = decayAffinity(prev, now);
    const cur = { ...prev, anger, affinity };
    try {
        const ax = expressionAxes(prev, now);
        const t0 = String(text ?? '');
        const lift = /[?？]/.test(t0) || JOKE.test(t0) || ASK_HELP.test(t0);
        const dull = !t0.trim() || /^[\p{Emoji_Presentation}\s]+$/u.test(t0) || t0.trim().length <= 2;
        cur.energy = clamp01(ax.energy - 0.02);
        cur.eAt = now;
        cur.interest = clamp01(ax.interest + (lift ? 0.12 : dull ? -0.05 : 0));
        cur.iAt = now;
    } catch {  }
    const t = String(text ?? '')
        .replace(/\[Chat history begins\][\s\S]*?\[Chat history ends\]\s*/g, '')
        .replace(/\[[^\]]*\]\s*/g, '');
    try {
        const sig = feelSignalOf(t);
        pushSignal(id, sig, now);
    } catch {  }
    const nameM = BOT_NAME.exec(t);
    const ins = INSULT.exec(t) || BELITTLE.exec(t);   
    let directed = false;
    if (ins) {
        if (nameM) {
            const lo = Math.min(nameM.index, ins.index), hi = Math.max(nameM.index, ins.index);
            const between = t.slice(lo, hi);
            directed = Math.abs(ins.index - nameM.index) <= 24 && !THIRD_PARTY_BASE_RE.test(between);
        } else if (wasMentioned) {
            directed = t.trim().length <= 40;
        }
    }
    const targeted = !!nameM || wasMentioned;

    if (targeted) {
        try {
            if (!signalNow(id, now)) {                  
                const fun = feelFunOf(t);
                pushSignal(id, fun, now);
            }
        } catch {  }
    }

    let kind = null;
    let hit = null;
    const praiseM = targeted ? PRAISE.exec(t) : null;
    if (directed && ins) {
        kind = JOKE.test(t) ? 'tease' : 'insult';
        hit = ins;
    } else if (!isOwner && NICKNAME.test(t) && (targeted || t.trim().length <= 20)) {
        kind = 'nickname';
        hit = NICKNAME.exec(t);
    } else if (praiseM) {
        kind = 'praise';
        hit = praiseM;
    } else if (targeted) {
        for (const [k, re] of [['apology', APOLOGY], ['thanks', THANKS], ['congrats', CONGRATS], ['help', ASK_HELP], ['emo', EMO]]) {
            const m = re.exec(t);
            if (m) { kind = k; hit = m; break; }
        }
    }

    if (kind) {
        const e = EFFECT[kind];
        cur.anger = Math.max(0, Math.min(100, anger + e.anger));
        cur.affinity = Math.max(-100, Math.min(100, affinity + e.affinity));
        cur.at = now;
        if (e.affinity) cur.affAt = now;
        if (kind === 'insult') {
            cur.cause = hit[1];
            cur.lastOffense = { quote: quoteOf(t), at: now };
        }
        else if (kind === 'tease') cur.cause = `逗:${ins[1]}`;
        else if (kind === 'apology') cur.cause = '';

        bumpToday(now, kind, kind === 'nickname' ? nicknameTodayWeight() : e.today);
        appendEvent({
            ts: new Date(now).toISOString(),
            senderId: id,
            kind,
            delta: { anger: cur.anger - anger, affinity: cur.affinity - affinity },
            quote: quoteOf(t),
            mention: !!wasMentioned,
        });
    } else {
        cur.at = now;
        if (cur.affinity !== (prev.affinity || 0)) cur.affAt = now;
    }

    const WARM_STEP = Number(process.env.QQBOT_WARM_STEP ?? 1);
    const WARM_GAP_MS = Math.max(0, Number(process.env.QQBOT_WARM_GAP_MIN ?? 2)) * 60 * 1000;
    if (WARM_STEP > 0 && !kind && targeted && now - Number(cur.warmAt || 0) >= WARM_GAP_MS) {
        cur.affinity = Math.max(-100, Math.min(100, cur.affinity + WARM_STEP));
        cur.warmAt = now;
        cur.affAt = now;
    }
    db[id] = cur;
    save();

    const lines = [];
    let atkLevel = 0;   
    if (cur.anger >= 10) {
        const cause = cur.cause ? `（因为刚才「${cur.cause}」）` : '';
        const hot = cur.anger >= 50 && !isOwner
            ? '**已经骂急眼了**：这条要真发脏字（他妈的 / 操 / fw / 傻逼 / 滚 / 嘴这么臭），口气是生气不是阴阳，2~3 句封顶；'
            : '';
        let atk = '';
        if (cur.anger < 50) {
            try {
                let lvl = attackCeiling({
                    anger: cur.anger,
                    affinity: cur.affinity,
                    isOwner,
                    joked: JOKE.test(t),
                });
                if (kind === 'nickname') lvl = Math.min(lvl, 2);
                const a = forAttack(lvl);
                if (a) {
                    atkLevel = a.level;
                    const mv = a.moves.length
                        ? ' 手法：' + a.moves.map((m) => `${m.name}——${m.line}`).join('；')
                        : '';
                    atk = `（这档是「${a.name}」：${a.line}${mv}）`;
                }
            } catch { atk = ''; }
        }
        const ownerNote = isOwner ? '（对主人收着点：可傲娇可嫌弃，不拿反话刺他、不爆粗）' : '';
        lines.push(`〔心情〕对这个人火气 ${cur.anger}/100${cause}；${hot}${atk}${ownerNote}带着情绪回，但别翻旧账骂个没完。`);
    }
    const tier = TIER(cur.affinity);
    if (tier === 'cold') {
        lines.push(`〔关系〕对这人好感 ${cur.affinity}/100（长期偏低，只作语气强度）；关系档仍以〔档案〕为准，不许降档摆脸色；只在档案档位内把话收短些、少延伸。`);
    } else if (tier === 'faint') {
        lines.push(`〔关系〕对这人好感 ${cur.affinity}/100（长期偏低，只作语气强度）；关系档以〔档案〕为准；只在档案档位内收着点：不主动延伸话题、不加尾巴和表情。`);
    } else if (tier === 'warm') {
        lines.push(`〔关系〕对这人好感 ${cur.affinity}/100（长期偏高，只作语气强度）；关系档仍以〔档案〕为准，不许自己升档；只在档案允许的档位内热络一点，不因此新授予撒娇或主动搭话。`);
    }

    try {
        const sc = sceneOf(t);
        if (!atkLevel && sc && (sc === '外号' || sc === '贬低' || sc === '挑衅')) {
            const q = quipLine(sc);
            if (q) lines.push(q.trimEnd());
            const FACT_CHALLENGE = /(你说过|你说的是|你刚才说|你刚说|你错了|算错|说错|查一下|去查|你确定|查过|没这回事)/;
            lines.push(FACT_CHALLENGE.test(t)
                ? '（他是在质疑你刚才说过的话或算过的数：先对账——确实说过、确实算错就一句话认了，再给对的；别嘴硬、别绕。）'
                : '（顶一句就够，别解释、别认怂——不说「我再练练」「我错了」「我尽量」那种话。）');
        }
    } catch {  }

    return lines.length ? lines.join('\n') + '\n' : '';
}

const SHAPE_MAX = 4 * 1024 * 1024;

function rotateShape(p) {
    try {
        const stamp = new Date().toISOString().slice(0, 7);
        renameSync(p, `${p.replace(/\.jsonl$/, '')}-${stamp}-${Date.now().toString(36)}.jsonl`);
    } catch {  }
}

export function logShape({ senderId, scope, text, now = Date.now() } = {}) {
    if (process.env.QQBOT_SHAPE_LOG === '0') return null;
    try {
        const id = String(senderId ?? '');
        const t = String(text ?? '').replace(/\s+/g, ' ').trim();
        if (!t) return null;
        const aff = affinityNow(id, { now });
        const ax = expressionAxes(load()[id], now);
        const angerNowV = angerNow(id, { now });
        const rec = {
            t: new Date(now).toISOString(),
            senderId: id,
            scope: String(scope ?? ''),
            aff,
            anger: angerNowV,
            energy: Math.round(ax.energy * 100) / 100,      
            interest: Math.round(ax.interest * 100) / 100,
            band: expressionBand(aff, angerNowV, ax.energy, ax.interest),
            feel: (() => {
                try {
                    const f = affectForState({ anger: angerNowV, affinity: aff, signal: signalNow(id, now), plain: true });
                    return f ? String(f.key ?? '') : '';
                } catch { return ''; }
            })(),
            len: [...t].length,                       
            body: bodyWordsOf(t),                     
            endsWithQuestion: /[？?]\s*$/.test(t),
            askedFollowup: /[？?]/.test(t),              
        };
        try {
            if (String(process.env.QQBOT_BODY_TRACE ?? '1') !== '0' && rec.body.length) {
                const st = load();
                const cur = st[String(senderId ?? '')] || (st[String(senderId ?? '')] = {});
                cur.bodyPrev2 = Array.isArray(cur.bodyPrev) ? cur.bodyPrev : [];
                cur.bodyPrev = rec.body;
                save();
            }
        } catch {  }
        const file = shapeFile();
        try { if (statSync(file).size > SHAPE_MAX) rotateShape(file); } catch {  }
        mkdirSync(dirname(file), { recursive: true });   
        appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
        return rec;
    } catch { return null; }
}

export function _reset() {
    cache = null;
    todayCache = null;
    eventCount = null;
    feelSignalAt.clear();   
}
