import { readFileSync, statSync } from 'node:fs';
import { loadJson as wfLoadJson } from 'file:///D:/qqbot-data/星际战甲数据/lib/wf-data.mjs';
const WF_DIR = 'D:/qqbot-data/星际战甲数据/';

const SYN_FILE = 'D:/qqbot-data/QQ群数据/检索同义表-20261021.json';
const ALIAS_FILE = 'D:/qqbot-data/星际战甲数据/战甲-别名.json';
const FRAMES_FILE = 'D:/qqbot-data/星际战甲数据/战甲库.json';
const UTC8_MS = 8 * 3600 * 1000;


const cache = new Map(); 

function loadJson(path, fallback) {
    if (String(path).startsWith(WF_DIR)) return wfLoadJson(String(path).slice(WF_DIR.length), fallback);
    try {
        const st = statSync(path);
        const hit = cache.get(path);
        if (hit && hit.mtime === st.mtimeMs) return hit.data;
        const data = JSON.parse(readFileSync(path, 'utf8'));
        cache.set(path, { mtime: st.mtimeMs, data });
        return data;
    } catch {
        return fallback;
    }
}

let synCache = { key: '', map: new Map() };

function synMap() {
    const syn = loadJson(SYN_FILE, { groups: [] });
    const aliases = loadJson(ALIAS_FILE, { aliases: [] });
    const frames = loadJson(FRAMES_FILE, []);
    const key = JSON.stringify([syn.groups?.length ?? 0, aliases.aliases?.length ?? 0, frames.length ?? 0]);
    if (synCache.key === key && synCache.map.size) return synCache.map;

    const map = new Map();
    const put = (terms) => {
        const uniq = [...new Set(terms.filter((x) => x && String(x).trim()).map((x) => String(x).trim()))];
        if (uniq.length < 2) return;
        for (const t of uniq) {
            const k = t.toLowerCase();
            const old = map.get(k) || [];
            map.set(k, [...new Set([...old, ...uniq])]);
        }
    };

    for (const g of syn?.groups || []) put(g.terms || []);

    const zhOf = new Map();
    for (const f of Array.isArray(frames) ? frames : []) {
        if (f?.name && f?.zh) zhOf.set(String(f.name).toLowerCase(), String(f.zh));
    }
    const byFrame = new Map();
    for (const a of aliases?.aliases || []) {
        if (!a?.frame || !a?.alias) continue;
        if (!byFrame.has(a.frame)) byFrame.set(a.frame, new Set());
        byFrame.get(a.frame).add(String(a.alias));
    }
    for (const [frame, set] of byFrame) {
        put([...set, frame, zhOf.get(frame.toLowerCase())].filter(Boolean));
    }

    synCache = { key, map };
    return map;
}


const STOP_MULTI = [
    '有没有人', '有没有', '有谁', '谁说过', '谁提到过', '谁提到', '谁在', '有人说过', '有人提到',
    '是不是', '能不能', '为什么', '怎么样', '怎么办',
    '什么时候', '啥时候', '什么时候儿', '几号', '几点',
    '记不记得', '还记得', '还记不记得', '不记得', '想起来', '想不起来', '记得', '知道', '晓得',
    '讨论过', '聊到过', '聊过', '说过', '提过', '讲过', '聊到', '说到', '提到', '干过',
    '干什么', '干嘛呢', '干嘛', '干啥', '做什么',
    '上次说', '之前说', '刚才说', '那次说', '说的',
    '那个', '这个', '那些', '这些', '那次',
    '最近一段时间', '最近', '上次', '之前', '以前', '那天', '当时', '刚才', '刚刚',
    '喜欢', '爱玩', '爱打', '爱用', '经常', '老是', '一直', '总在', '平时', '常常', '天天', '总是',
    '群里人', '群里面', '群里', '聊了啥', '聊了', '聊的', '聊啥',
    '到底', '究竟', '一般', '大概', '可能', '好像', '感觉', '忽然', '突然', '才',
    '画像', '侧写', '档案', '资料',
    '什么', '怎么', '哪里', '哪次', '哪天', '多少', '咋样', '咋办', '咋',
].sort((a, b) => b.length - a.length);

const STOP_EDGE = new Set('的了地得吗呢吧啊呀哦噢诶唉嗯是在有过就都也还又和跟与把被给让我你他她它们个这那谁啥'.split(''));

const VERB_PREFIX = new Set('打玩刷搞弄看买卖抽练做弄'.split(''));
const ADJ_PREFIX = new Set('新老大小好烂'.split(''));

const SPLIT = '\u0001';

function fragmentAlts(frag) {
    const out = [frag];
    let cur = frag;
    for (let i = 0; i < 2; i++) {
        if (cur.length >= 3 && (VERB_PREFIX.has(cur[0]) || ADJ_PREFIX.has(cur[0]))) {
            cur = cur.slice(1);
            if (cur.length >= 2) out.push(cur);
        } else break;
    }
    return [...new Set(out.filter((x) => x.length >= 2))];
}

function trimEdge(frag) {
    let s = frag;
    while (s.length > 1 && STOP_EDGE.has(s[0])) s = s.slice(1);
    while (s.length > 1 && STOP_EDGE.has(s[s.length - 1])) s = s.slice(0, -1);
    return s;
}

export function extractTerms(raw, opts = {}) {
    const original = String(raw ?? '').trim();
    if (!original) return [];

    let text = original.replace(/@[^\s@]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) text = original;   

    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length > 1 && parts.length <= 4) {
        const cleaned = [];
        for (const p of parts) {
            let x = p.replace(/[？?！!。，,、；;：:~～…“”"'（）()【】]/g, SPLIT);
            for (const stop of STOP_MULTI) if (x.includes(stop)) x = x.split(stop).join(SPLIT);
            for (const frag of x.split(SPLIT)) {
                const t = trimEdge(frag.trim());
                if (t.length >= 2) cleaned.push(t);
            }
        }
        if (cleaned.length) return cleaned.map((w) => ({ alts: [w], src: 'user' }));
    }

    let s = text.replace(/[？?！!。，,、；;：:~～…“”"'（）()【】\[\]]/g, SPLIT);
    const timeHit = resolveTime(text, opts.now);
    if (timeHit) for (const m of timeHit.matched) s = s.split(m).join(SPLIT);
    let hadStop = false;
    for (const stop of STOP_MULTI) {
        if (s.includes(stop)) { s = s.split(stop).join(SPLIT); hadStop = true; }
    }

    const frags = s.split(SPLIT).map((x) => x.trim()).filter(Boolean);
    const terms = [];
    for (const f of frags) {
        if (/^[A-Za-z0-9_.+-]+$/.test(f)) {
            terms.push({ alts: [f], src: 'user' });
            continue;
        }
        const t = trimEdge(f);
        if (t.length < 2) continue;
        terms.push({ alts: fragmentAlts(t), src: 'user' });
    }

    if (!terms.length) {
        if (timeHit || hadStop) return [];
        return [{ alts: [text], src: 'user' }];
    }
    return terms;
}


const DAY = 86400;

function ymdToSec(y, m, d) {
    const ms = Date.UTC(y, m - 1, d);
    return Math.floor((ms - UTC8_MS) / 1000);
}

function dayRange(y, m, d) {
    const from = ymdToSec(y, m, d);
    return { from, to: from + DAY - 1 };
}

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const HOUR_MODS = ['凌晨', '清晨', '早上', '上午', '中午', '下午', '傍晚', '晚上', '夜里', '深夜'];
const PM_MODS = new Set(['下午', '傍晚', '晚上', '夜里', '深夜']);

function cnToNum(s) {
    const t = String(s ?? '').trim();
    if (!t) return NaN;
    if (/^\d{1,3}$/.test(t)) return Number(t);
    if (t === '十') return 10;
    if (t.length === 1) return Number.isFinite(CN_NUM[t]) ? CN_NUM[t] : NaN;
    if (t === '二十') return 20;
    if (t[0] === '十') return 10 + (CN_NUM[t[1]] ?? NaN);                       
    if (t.length === 2) return (CN_NUM[t[0]] ?? NaN) * 10;                      
    if (t.length === 3 && t[1] === '十') return (CN_NUM[t[0]] ?? NaN) * 10 + (CN_NUM[t[2]] ?? NaN);
    return NaN;
}

export function resolveHour(raw) {
    const text = String(raw ?? '');
    if (!text) return null;
    const mod = HOUR_MODS.find((w) => text.includes(w)) || '';
    const matched = [];
    let h = NaN;
    let min = 0;

    let m = /(\d{1,2})[:：](\d{2})/.exec(text);
    if (m) {
        h = Number(m[1]);
        min = Number(m[2]);
        if (!(h >= 0 && h <= 23) || !(min >= 0 && min <= 59)) return null;
        matched.push(m[0]);
    } else {
        m = /(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*点\s*(半|[0-5]?\d\s*分?)?/.exec(text);
        if (!m) return null;
        h = cnToNum(m[1]);
        if (!Number.isFinite(h)) return null;
        if (m[2] === '半') min = 30;
        else if (m[2] != null && String(m[2]).trim()) {
            min = Number(String(m[2]).replace(/[^\d]/g, ''));
            if (!(min >= 0 && min <= 59)) return null;
        }
        matched.push(m[0].trim());
    }
    if (!(h >= 0 && h <= 23)) return null;

    if (mod) matched.unshift(mod);
    if (PM_MODS.has(mod)) {
        if (h < 12) h += 12;
        else if (h === 12) h = 0;
    } else if (mod === '凌晨' && h === 12) {
        h = 0;
    }
    return { h, min, span: 60, matched, mod };
}

export function resolveTime(raw, now = Date.now()) {
    const text = String(raw ?? '');
    if (!text) return null;
    const local = new Date(now + UTC8_MS);
    const Y = local.getUTCFullYear();
    const M = local.getUTCMonth() + 1;
    const D = local.getUTCDate();
    const todayMs = Date.UTC(Y, M - 1, D);
    const dayOff = (n) => {
        const t = new Date(todayMs + n * DAY * 1000);
        return dayRange(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    };
    const fmt = (sec) => {
        const d = new Date(sec * 1000 + UTC8_MS);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
    };
    const fmtHM = (sec) => {
        const d = new Date(sec * 1000 + UTC8_MS);
        const p = (n) => String(n).padStart(2, '0');
        return `${fmt(sec)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };

    const hw = resolveHour(text);
    if (hw) {
        const dayWord = [['明天', 1], ['今天', 0], ['昨天', -1], ['前天', -2], ['大前天', -3]].find(([w]) => text.includes(w));
        const absDate = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日号]?/.exec(text);
        let baseFrom;
        let dayLabel;
        if (!dayWord && absDate) {
            baseFrom = dayRange(+absDate[1], +absDate[2], +absDate[3]).from;
            dayLabel = absDate[0];
        } else {
            let off = dayWord ? dayWord[1] : 0;
            if (!dayWord) {
                const nowSec = Math.floor(Date.now() / 1000);
                const candidate = dayOff(0).from + hw.h * 3600 + hw.min * 60;
                if (candidate > nowSec) off = -1;
            }
            baseFrom = dayOff(off).from;
            dayLabel = dayWord ? dayWord[0] : (off === -1 ? '昨天' : '今天');
        }
        const from = baseFrom + hw.h * 3600 + hw.min * 60;
        const to = from + hw.span * 60 - 1;      
        const matched = [...(dayWord ? [dayWord[0]] : []), ...(absDate && !dayWord ? [absDate[0]] : []), ...hw.matched];
        return { from, to, matched, note: `${dayLabel} ${String(hw.h).padStart(2, '0')}:${String(hw.min).padStart(2, '0')} 起 60 分钟 = ${fmtHM(from)}~${fmtHM(to).slice(11)}` };
    }

    for (const [word, off] of [['大前天', -3], ['前天', -2], ['昨天', -1], ['今天', 0]]) {
        if (text.includes(word)) return { ...dayOff(off), matched: [word], note: `${word} = ${fmt(dayOff(off).from)}` };
    }

    let m = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日号]?/);
    if (m) {
        const r = dayRange(+m[1], +m[2], +m[3]);
        return { ...r, matched: [m[0]], note: `${m[0]} = ${fmt(r.from)}` };
    }

    const yearWord = [['前年', -2], ['去年', -1], ['今年', 0]].find(([w]) => text.includes(w));
    if (yearWord) {
        const y = Y + yearWord[1];
        const md = text.match(/(\d{1,2})[月.\/](\d{1,2})[日号]?/);
        if (md) {
            const r = dayRange(y, +md[1], +md[2]);
            return { ...r, matched: [yearWord[0], md[0]], note: `${yearWord[0]}${md[0]} = ${fmt(r.from)}` };
        }
        const onlyM = text.match(/(\d{1,2})月/);
        if (onlyM) {
            const mm = +onlyM[1];
            const from = ymdToSec(y, mm, 1);
            const to = ymdToSec(y, mm + 1, 1) - 1;
            return { from, to, matched: [yearWord[0], onlyM[0]], note: `${yearWord[0]}${onlyM[0]} = ${fmt(from)}~${fmt(to)}` };
        }
        const from = ymdToSec(y, 1, 1);
        const to = ymdToSec(y + 1, 1, 1) - 1;
        return { from, to, matched: [yearWord[0]], note: `${yearWord[0]} = ${fmt(from)}~${fmt(to)}` };
    }

    if (/上个月|上月/.test(text)) {
        const from = ymdToSec(Y, M - 1, 1);
        const to = ymdToSec(Y, M, 1) - 1;
        return { from, to, matched: [text.match(/上个月|上月/)[0]], note: `上个月 = ${fmt(from)}~${fmt(to)}` };
    }

    if (/上周|上星期/.test(text)) {
        const dow = (new Date(todayMs).getUTCDay() + 6) % 7; 
        const thisMon = todayMs - dow * DAY * 1000;
        const from = Math.floor((thisMon - 7 * DAY * 1000 - UTC8_MS) / 1000);
        const to = from + 7 * DAY - 1;
        return { from, to, matched: [text.match(/上周|上星期/)[0]], note: `上周 = ${fmt(from)}~${fmt(to)}` };
    }

    let mm2 = text.match(/(?:最近|近|过去)\s*(\d{1,3})\s*天/);
    if (mm2) {
        const n = Math.min(365, Math.max(1, +mm2[1]));
        const from = Math.floor((todayMs - (n - 1) * DAY * 1000 - UTC8_MS) / 1000);
        const to = Math.floor((todayMs + DAY * 1000 - 1 - UTC8_MS) / 1000);
        return { from, to, matched: [mm2[0]], note: `${mm2[0]} = ${fmt(from)}~${fmt(to)}` };
    }
    if (/最近一周|近一周|这周|本周/.test(text)) {
        const dow = (new Date(todayMs).getUTCDay() + 6) % 7;
        const from = Math.floor((todayMs - dow * DAY * 1000 - UTC8_MS) / 1000);
        const to = Math.floor((todayMs + DAY * 1000 - 1 - UTC8_MS) / 1000);
        return { from, to, matched: [text.match(/最近一周|近一周|这周|本周/)[0]], note: `本周 = ${fmt(from)}~${fmt(to)}` };
    }

    const mdOnly = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
    if (mdOnly && +mdOnly[1] >= 1 && +mdOnly[1] <= 12 && +mdOnly[2] >= 1 && +mdOnly[2] <= 31) {
        const r = dayRange(Y, +mdOnly[1], +mdOnly[2]);
        return { ...r, matched: [mdOnly[0]], note: `${mdOnly[0]} = ${fmt(r.from)}（当年）` };
    }
    const monOnly = text.match(/(\d{1,2})月/);
    if (monOnly && +monOnly[1] >= 1 && +monOnly[1] <= 12) {
        const from = ymdToSec(Y, +monOnly[1], 1);
        const to = ymdToSec(Y, +monOnly[1] + 1, 1) - 1;
        return { from, to, matched: [monOnly[0]], note: `${monOnly[0]} = ${fmt(from)}~${fmt(to)}（当年）` };
    }

    return null;
}


function expand(terms) {
    const map = synMap();
    const out = [];
    for (const t of terms) {
        const alts = new Set(t.alts);
        for (const a of t.alts) {
            const g = map.get(String(a).toLowerCase());
            if (g) for (const x of g) alts.add(x);
        }
        if (alts.size > t.alts.length) {
            out.push({ alts: [...alts].slice(0, 12), src: 'syn' });
            continue;
        }

        let split = null;
        for (const a of t.alts) {
            const s = String(a);
            if (s.length < 3) continue;
            const lower = s.toLowerCase();
            for (const [key, group] of map) {
                if (key.length < 2 || !lower.includes(key)) continue;
                split = { group, rest: lower.split(key).join('').trim() };
                break;
            }
            if (split) break;
        }
        if (split) {
            out.push({ alts: [...new Set(split.group)].slice(0, 12), src: 'syn' });
            if (split.rest.length >= 2) out.push({ alts: [split.rest], src: 'user', soft: true });
            continue;
        }

        out.push({ alts: t.alts.slice(0, 12), src: t.src });
    }
    return out;
}

export function parseQuery(raw, opts = {}) {
    const text = String(raw ?? '').trim();
    const now = opts.now ?? Date.now();
    const time = resolveTime(text, now);
    const terms = expand(extractTerms(text, { now }));
    const notes = [];
    if (time) notes.push(`时间：${time.note}`);
    for (const t of terms) {
        if (t.src === 'syn') notes.push(`同义扩展：${t.alts.join(' / ')}`);
    }
    return {
        raw: text,
        terms,
        from: time?.from ?? null,
        to: time?.to ?? null,
        timeNote: time?.note ?? '',
        cleaned: terms.map((g) => g.alts[0]).join(''),
        notes,
    };
}

export function matchScore(text, parsed, opts = {}) {
    const t = String(text ?? '').toLowerCase();
    if (!t) return 0;
    const groups = parsed?.terms ?? [];
    if (!groups.length) return 1; 

    let score = 0;
    let hitGroups = 0;
    const pos = [];
    for (const g of groups) {
        let best = 0;
        let bestPos = -1;
        for (const a of g.alts) {
            const k = String(a).toLowerCase();
            const idx = t.indexOf(k);
            if (idx < 0) continue;
            if (/^[a-z]{1,2}$/.test(k)) {
                const before = idx > 0 ? t[idx - 1] : ' ';
                const after = idx + k.length < t.length ? t[idx + k.length] : ' ';
                if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) continue;
            }
            const s = 1 + (idx < 15 ? 0.5 : 0) + (k.length >= 2 ? 0.2 : 0);
            if (s > best) { best = s; bestPos = idx; }
            if (idx < 15) break;
        }
        if (!best) {
            if (g.soft) continue;          
            if (!opts.loose) return 0;
            continue;
        }
        hitGroups++;
        score += best;
        pos.push(bestPos);
    }
    if (!hitGroups) return 0;
    if (opts.loose && hitGroups < groups.length) score *= hitGroups / groups.length;

    const c = String(parsed?.cleaned ?? '').toLowerCase();
    if (c && c.length >= 2 && !/\s/.test(c) && t.includes(c)) score += 2.5;

    if (pos.length >= 2) {
        const spread = Math.max(...pos) - Math.min(...pos);
        if (spread <= 12) score += 0.8;
        else if (spread <= 30) score += 0.3;
    }

    if (t.length < 5) score *= 0.6;

    return score;
}

export function describeQuery(parsed) {
    const hard = [];
    const soft = [];
    for (const g of parsed?.terms ?? []) {
        const s = g.alts.length > 1 ? `[${g.alts.join('|')}]` : g.alts[0];
        (g.soft ? soft : hard).push(s);
    }
    const bits = [];
    if (hard.length) bits.push(`关键词 ${hard.join(' AND ')}`);
    if (soft.length) bits.push(`加分项 ${soft.join(' / ')}`);
    if (parsed?.timeNote) bits.push(parsed.timeNote);
    return bits.join(' · ') || '无关键词';
}
