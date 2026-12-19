import { readFileSync, statSync, existsSync } from 'node:fs';

const FILE = process.env.QQBOT_LEXICON_FILE || 'D:/qqbot-data/QQ群数据/词库-标注结果-模型.jsonl';
const EXT_FILES = (process.env.QQBOT_LEXICON_EXT || [
    'D:/qqbot-data/QQ群数据/词库-梗-20261107.jsonl',
    'D:/qqbot-data/QQ群数据/词库-扩-20261023.jsonl',
    'D:/qqbot-data/QQ群数据/词库-梗-20261023.jsonl',
].join(',')).split(',').map((x) => x.trim()).filter(Boolean);
const MAX_HITS = 3;
const PY_FILE_DEFAULT = 'D:/qqbot-data/runtime/anti-lexicon-20261113/pinyin.json';
const pinyinFile = () => process.env.QQBOT_LEXICON_PY_FILE || PY_FILE_DEFAULT;

let cache = null;      

function stampOf(f) {
    try { const st = statSync(f); return st.mtimeMs + ':' + st.size; } catch { return '0'; }
}

function load() {
    const mt = stampOf(FILE);
    const extKey = EXT_FILES.map(stampOf).join('|');
    const pyOn = String(process.env.QQBOT_LEXICON_PY ?? '1') !== '0';
    const pyFile = pinyinFile();
    const pyStamp = pyOn ? stampOf(pyFile) : 'off';
    const cacheKey = mt + '|' + extKey + '|' + (pyOn ? pyFile : 'off') + '|' + pyStamp;
    if (cache && cache.cacheKey === cacheKey) return cache;
    const map = new Map();
    const readInto = (file, overwrite) => {
        if (!existsSync(file)) return;
        for (const line of readFileSync(file, 'utf8').split('\n')) {
            const s = line.trim();
            if (!s) continue;
            let o;
            try { o = JSON.parse(s); } catch { continue; }
            const term = String(o.term ?? '').trim();
            if (!term) continue;
            if (!overwrite && map.has(term)) continue;   
            if (String(process.env.QQBOT_LEXICON_FILTER ?? '1') !== '0') {
                const cat = String(o.类别 ?? '');
                const gloss = String(o.释义 ?? '');
                const isNoise = term.length <= 1
                    || /^[0-9]+$/.test(term)
                    || /正常词|普通词|正常动词|普通动词/.test(cat + ' ' + gloss);
                if (isNoise) continue;
            }
            map.set(term, {
                term,
                cat: String(o.类别 ?? ''),
                power: Number(o.强度) || 0,
                at: o.冲人 === true,
                gloss: String(o.释义 ?? ''),
                reply: String(o.回法 ?? ''),
                add: String(o.加码 ?? ''),
                flip: String(o.反转 ?? ''),
                source: String(o.出处 ?? ''),
                fresh: String(o.时效 ?? ''),
                offend: o.冒犯 === true,
            });
        }
    };
    readInto(FILE, true);
    for (const ext of EXT_FILES) readInto(ext, false);   
    const byLen = [...map.keys()].sort((a, b) => b.length - a.length);
    let pyIndex = null;
    let pyDiag = { enabled: pyOn, file: pyFile, stamp: pyStamp, loaded: false, entries: 0, usable: 0, reason: '' };
    try {
        if (pyOn) {
            if (!existsSync(pyFile)) {
                pyDiag.reason = 'missing';
            } else {
                const pj = JSON.parse(readFileSync(pyFile, 'utf8'));
                const pm = pj && pj.map && typeof pj.map === 'object' && !Array.isArray(pj.map) ? pj.map : {};
                const blocked = new Set((Array.isArray(pj?._meta?.blockedAliases) ? pj._meta.blockedAliases : [])
                    .map((x) => String(x || '').toLowerCase()).filter(Boolean));
                const acc = new Map();
                let entries = 0;
                for (const [term, py] of Object.entries(pm)) {
                    entries += 1;
                    const k = String(py || '').toLowerCase();
                    if (k.length < 3 || k.length > 12 || !/^[a-z]+$/.test(k)) continue;   
                    if (blocked.has(k)) continue;          
                    if (!map.has(term)) continue;          
                    if (acc.has(k)) { if (acc.get(k) !== term) acc.set(k, null); }   
                    else acc.set(k, term);
                }
                pyIndex = new Map([...acc.entries()].filter(([, v]) => v));
                pyDiag = { ...pyDiag, loaded: true, entries, usable: pyIndex.size, reason: pyIndex.size ? '' : 'no-usable-alias' };
            }
        } else {
            pyDiag.reason = 'disabled';
        }
    } catch (err) { pyIndex = null; pyDiag = { ...pyDiag, loaded: false, usable: 0, reason: 'bad-json' }; }
    cache = { cacheKey, mtimeMs: mt, extKey, pyStamp, map, byLen, pyIndex, pyDiag };
    return cache;
}

export function findTerms(text) {
    if (process.env.QQBOT_LEXICON === '0') return [];
    const t = String(text ?? '');
    if (!t) return [];
    const { map, byLen } = load();
    const hits = [];
    const used = [];      
    for (const term of byLen) {
        if (hits.length >= MAX_HITS) break;
        let idx = t.indexOf(term);
        while (idx >= 0) {
            const end = idx + term.length;
            const overlap = used.some(([a, b]) => idx < b && end > a);
            if (!overlap) {
                used.push([idx, end]);
                hits.push(map.get(term));
                break;
            }
            idx = t.indexOf(term, idx + 1);
        }
    }
    try {
        const cur = load();
        const py = cur && cur.pyIndex;
        if (py && py.size && hits.length < MAX_HITS && /[a-z]{3,}/i.test(t)) {
            const seen = new Set(hits.map((h) => h.term));
            for (const m of t.toLowerCase().matchAll(/(?<![a-z0-9])[a-z]{3,12}(?![a-z0-9])/g)) {
                const term = py.get(m[0]);
                if (!term || seen.has(term)) continue;
                seen.add(term);
                hits.push({ ...map.get(term), via: 'pinyin' });
                if (hits.length >= MAX_HITS) break;
            }
        }
    } catch {  }
    return hits;
}

const DEMO_REPLY_RE = /接一句|同款|加码|反转/;
const isDemoReply = (v) => DEMO_REPLY_RE.test(String(v ?? ''));

export function lexiconHint(text) {
    let hits;
    try { hits = findTerms(text); } catch { return ''; }
    if (hits.length === 0) return '';
    const how = (s) => {
        const t = String(s).replace(/：例：/g, '（例：');
        return /（例：/.test(t) && !/）$/.test(t) ? t + '）' : t;
    };
    const isJoke = (h) => Boolean(h.add || h.flip);
    const allJoke = hits.every(isJoke);
    const lines = hits.map((h) => {
        const joke = isJoke(h);
        const parts = [`「${h.term}」= ${h.gloss || '（无释义）'}`];
        if (!joke && h.cat) parts.push(`类别 ${h.cat}`);
        if (!joke && h.source) parts.push(`出处 ${h.source}`);
        if (!joke) parts.push(`强度 ${h.power}｜冲人 ${h.at ? '是' : '否'}`);
        if (h.offend) parts.push('⚠️ 冒犯类：别主动用、别重复');
        if (joke) {
            const ways = [h.add ? `加码：${how(h.add)}` : '', h.flip ? `反转：${how(h.flip)}` : ''].filter(Boolean).join('／');
            parts.push(`接法 → ${ways}`);
        } else if (h.reply) {
            if (!isDemoReply(h.reply)) parts.push(`回法：${h.reply}（约束·别加台词）`);
        }
        return '- ' + parts.join('｜');
    });
    if (allJoke) {
        const body = hits.map((h) => {
            const ways = [h.add ? `加码：${how(h.add)}` : '', h.flip ? `反转：${how(h.flip)}` : ''].filter(Boolean).join('／');
            return `「${h.term}」= ${h.gloss || '（无释义）'}（强度 ${h.power}｜冲人 ${h.at ? '是' : '否'}）｜${ways}`;
        }).join('；');
        return `〔梗〕${body}（别解释、别复述原句，挑一档改成自己的话；接不住就正经答）\n`;
    }
    const tail = hits.some(isJoke) ? '\n（玩梗：别解释、别复述原句，挑一档改成自己的话，一句就够；接不住就按正经答）' : '';
    return `〔词库〕对方话里有本群黑话，按释义理解、按「回法」的约束处理；没给回法的只按释义理解，别自己编台词（也别把释义念出来）：\n${lines.join('\n')}${tail}`;
}

export function lexiconSize() {
    return load().map.size;
}

export function pinyinDiag() {
    return { ...load().pyDiag };
}

export function memePlaybook(text, { n = 1 } = {}) {
    const hits = findTerms(text).filter((h) => h.add || h.flip).slice(0, n);
    if (!hits.length) return '';
    const how = (s) => {
        const t = String(s).replace(/：例：/g, '（例：');
        return /（例：/.test(t) && !/）$/.test(t) ? t + '）' : t;
    };
    const body = hits.map((h) => {
        const ways = [h.add ? `加码：${how(h.add)}` : '', h.flip ? `反转：${how(h.flip)}` : ''].filter(Boolean).join('／');
        return `「${h.term}」= ${h.gloss || '（无释义）'}｜${ways}`;
    }).join('；');
    return `〔梗〕${body}（挑一档改成自己的话）`;
}

export function lexiconEntries() {
    return [...load().map.values()];
}
