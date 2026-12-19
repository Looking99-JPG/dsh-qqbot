import { readFileSync, statSync, appendFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { attackUpgrades, attackViolation } from './affect-lexicon.js';

const DEFAULT_FILE = 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/核心/她的话.jsonl';
const MAX_LINES = 2;
const RECENT_KEEP = 3;

let cache = null;      
const recent = [];     

export function quipFile() {
    return process.env.QQBOT_QUIP_FILE || DEFAULT_FILE;
}

function enabled() {
    return String(process.env.QQBOT_QUIP ?? '').trim() !== '0';
}

export function loadQuips() {
    if (!enabled()) return [];
    try {
        const f = quipFile();
        const st = statSync(f);
        if (cache && cache.mtimeMs === st.mtimeMs) return cache.rows;
        const rows = readFileSync(f, 'utf8')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .filter((x) => x && typeof x.text === 'string' && x.text.trim());
        cache = { mtimeMs: st.mtimeMs, rows };
        return rows;
    } catch { return []; }
}

const SCENES = [
    { scene: '外号', re: /(大肥鱼|老肥鱼|小肥鱼|肥鱼|老飞宇|鲶鱼|胖鱼)/ },
    { scene: '贬低', re: /(废物|垃圾|笨蛋|蠢|傻|拉胯|不如|就这水平|菜鸡|丢人|什么破)/ },
    { scene: '挑衅', re: /(不服|嘴硬|你再说|再说一遍|还敢|来啊|你行你上|谁怕谁|能咋地|试试|你确定)/ },
    { scene: '接情绪', re: /(好累|累死|撑不住|想哭|难受|崩溃|破防|心态炸|头疼|头晕|发烧|不舒服|没睡)/ },
    { scene: '讨饭', re: /(饭|饿|吃|请客|奶茶)/ },
    { scene: '被夸', re: /(厉害|牛逼|强啊|靠谱|聪明|好棒)/ },
];

export function sceneOf(text) {
    const t = String(text ?? '');
    if (!t.trim()) return '';
    for (const s of SCENES) if (s.re.test(t)) return s.scene;
    return '';
}

export function quipsFor(scene, { n = MAX_LINES } = {}) {
    if (!enabled()) return [];
    const rows = loadQuips();
    if (!rows.length) return [];
    const key = String(scene ?? '').trim();
    const real = rows.some((r) => r.scene === key) ? key : sceneOf(key);
    if (!real) return [];
    const pool = rows.filter((r) => r.scene === real && !recent.includes(r.text));
    const src = pool.length >= n ? pool : rows.filter((r) => r.scene === real);
    const start = src.length > n ? Math.abs(Date.now() + src.length) % src.length : 0;
    const picked = [];
    for (let i = 0; i < src.length && picked.length < Math.min(n, src.length); i += 1) {
        picked.push(src[(start + i) % src.length].text);
    }
    for (const p of picked) {
        recent.push(p);
        while (recent.length > RECENT_KEEP) recent.shift();
    }
    return picked;
}

export function quipLine(scene, opt) {
    const list = quipsFor(scene, opt);
    if (!list.length) return '';
    const up = nextUpgrade();
    const tail = up ? `\n（这是你的旧水平，这次要比它更有劲——${up.name}：${up.line}）` : '';
    return '〔你以前这么回过〕' + list.map((t) => `「${t}」`).join('') + tail + '\n';
}

let upIdx = 0;
function nextUpgrade() {
    try {
        const list = attackUpgrades();
        if (!list.length) return null;
        const u = list[upIdx % list.length];
        upIdx += 1;
        return u;
    } catch { return null; }
}

export function _reset() {
    cache = null;
    recent.length = 0;
    candCache = null;
}


const SOFT_RE = /(我再练|我错了|对不起|我尽量|抱歉|不好意思|好的|收到|明白|sorry|听你的|你说得对)/i;

export function candidateFile() {
    return process.env.QQBOT_QUIP_CANDIDATE_FILE || join(homedir(), '.dsh-qqbot', 'quip-candidates.jsonl');
}

const CANDIDATE_MAX_DEFAULT = 2000;
function candidateMaxLines() {
    const raw = Number(process.env.QQBOT_QUIP_CANDIDATE_MAX);
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : CANDIDATE_MAX_DEFAULT;
}
let candCache = null;   

function statStamp(f) {
    try { const st = statSync(f); return { ok: true, mtimeMs: st.mtimeMs, size: st.size }; }
    catch { return { ok: false, mtimeMs: 0, size: 0 }; }
}

function candidateIndex(f) {
    const st = statStamp(f);
    if (candCache && candCache.file === f && candCache.mtimeMs === st.mtimeMs && candCache.size === st.size
        && candCache.missing === !st.ok) return candCache;
    const idx = { file: f, mtimeMs: st.mtimeMs, size: st.size, missing: !st.ok, texts: new Set(), count: 0 };
    if (st.ok) {
        try {
            for (const line of readFileSync(f, 'utf8').split('\n')) {
                const s = line.trim();
                if (!s) continue;
                idx.count += 1;
                try {
                    const o = JSON.parse(s);
                    if (o && typeof o.text === 'string') idx.texts.add(o.text);
                } catch {  }
            }
        } catch {  }
    }
    candCache = idx;
    return idx;
}

export function noteCandidate(text) {
    if (String(process.env.QQBOT_QUIP_CANDIDATE ?? '').trim() === '0') return false;
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return false;
    const n = [...t].length;
    if (n < 3 || n > 14) return false;              
    if (!/[\u4e00-\u9fa5]/.test(t)) return false;   
    if (/https?:\/\//i.test(t)) return false;
    if (SOFT_RE.test(t)) return false;              
    if (attackViolation(t)) return false;           
    const f = candidateFile();
    const idx = candidateIndex(f);
    if (idx.texts.has(t)) return false;             
    const line = JSON.stringify({
        t: new Date().toISOString(),
        text: t,
        scene: sceneOf(t),
        len: n,
    });
    try {
        mkdirSync(dirname(f), { recursive: true });
        const max = candidateMaxLines();
        if (idx.count >= max) {
            const backup = f + '.1';
            try { unlinkSync(backup); } catch {  }
            let moved = false;
            try { renameSync(f, backup); moved = true; } catch { moved = false; }
            if (moved || !existsSync(f)) {
                writeFileSync(f, line + '\n', 'utf8');
                const st2 = statStamp(f);
                candCache = { file: f, mtimeMs: st2.mtimeMs, size: st2.size, missing: !st2.ok, texts: new Set([t]), count: 1 };
                return true;
            }
            appendFileSync(f, line + '\n', 'utf8');
            idx.texts.add(t);
            idx.count += 1;
            const st3 = statStamp(f);
            if (st3.ok) { idx.mtimeMs = st3.mtimeMs; idx.size = st3.size; } else candCache = null;
            return true;
        }
        appendFileSync(f, line + '\n', 'utf8');
        idx.texts.add(t);
        idx.count += 1;
        idx.missing = false;
        const st2 = statStamp(f);
        if (st2.ok) { idx.mtimeMs = st2.mtimeMs; idx.size = st2.size; }
        else candCache = null;   
        return true;
    } catch { return false; }
}
