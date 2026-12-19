import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAggressive } from './affect-lexicon.js';
import { judgeAttribution } from './injector-attribution.mjs';

const ATTEND = () => process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const TAIL_BYTES = 256 * 1024;

function enabled() {
    return String(process.env.QQBOT_ECHO ?? '').trim() !== '0';
}

const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
};

const JUNK = /(【表情[:：][^】]*】|\[群聊的聊天记录\]|=== 消息|^\s*<@[^>]*>\s*$)/;

const DAILY_MAX = () => {
    const n = Math.floor(Number(process.env.QQBOT_ECHO_DAILY_MAX ?? 3));
    return Number.isFinite(n) && n >= 0 ? n : 3;
};
const daily = new Map();   
const seen = new Set();    

const localDate = (d = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

function tailText(f, bytes = TAIL_BYTES) {
    try {
        if (!existsSync(f)) return '';
        const size = statSync(f).size;
        if (size <= bytes) return readFileSync(f, 'utf8');
        const s = readFileSync(f).subarray(size - bytes).toString('utf8');
        const i = s.indexOf('\n');
        return i >= 0 ? s.slice(i + 1) : s;
    } catch { return ''; }
}

export function echoHint(peerId, opt = {}) {
    if (!enabled()) return '';
    const want = String(peerId ?? '').replace(/^group:/, '').trim();
    if (!want) return '';
    const now = Number(opt.now) || Date.now();
    const minutes = num(opt.minutes ?? process.env.QQBOT_ECHO_MIN, 10);
    const minLen = num(opt.minLen, 6);
    const minPeople = num(opt.minPeople ?? process.env.QQBOT_ECHO_PEOPLE, 2);
    const since = now - minutes * 60 * 1000;

    const day = localDate(new Date(now));
    const dkey = `${want}|${day}`;
    if ((daily.get(dkey) || 0) >= DAILY_MAX()) return '';

    const text = tailText(ATTEND());
    if (!text) return '';

    const by = new Map();
    for (const line of text.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        let r;
        try { r = JSON.parse(s); } catch { continue; }
        if (r?.scope !== 'group' || String(r.peerId ?? '') !== want) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now + 60 * 1000) continue;
        const body = String(r.text ?? '').replace(/\s+/g, ' ').trim();
        if (!body || JUNK.test(body)) continue;
        if ([...body].length < minLen || [...body].length > 60) continue;
        const who = String(r.senderId ?? '');
        if (!who) continue;
        const set = by.get(body) || new Set();
        set.add(who);
        by.set(body, set);
    }
    if (!by.size) return '';

    let best = null;
    for (const [body, who] of by) {
        if (who.size < minPeople) continue;
        if (isAggressive(body)) continue;              
        if (judgeAttribution(body).target === 'self') continue;
        if (seen.has(`${want}|${body}`)) continue;    
        if (!best || who.size > best.people) best = { body, people: who.size };
    }
    if (!best) return '';

    seen.add(`${want}|${best.body}`);
    daily.set(dkey, (daily.get(dkey) || 0) + 1);
    if (seen.size > 400) seen.clear();                

    return `〔复读〕群里 ${best.people} 个人在重复「${best.body}」——想跟就跟一句（原样复读、或者加个字），`
        + `不想跟就别理。别解释、别分析这句为什么好笑。\n`;
}

export function _reset() {
    daily.clear();
    seen.clear();
}
