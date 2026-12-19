import { existsSync, readFileSync, statSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LINES } from './persona.js';

const FILE = () => process.env.QQBOT_GROUP_PROFILE_FILE || 'D:/qqbot-data/QQ群数据/群档.json';
const MAX_LEN = Number(process.env.QQBOT_GROUP_PROFILE_MAX ?? 400);

const DIGEST_FILE = () => process.env.QQBOT_DIGEST_FILE
    || join(process.env.USERPROFILE || '.', '.dsh-qqbot', 'group-digest.json');
const DIGEST_FRESH_DAYS = 1;   
const DIGEST_DROP_DAYS = 4;    

function dayMs(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function digestAgeDays(day, now) {
    const d = dayMs(day);
    if (!Number.isFinite(d)) return null;
    const n = new Date(now);
    const today = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.max(0, Math.round((today - d) / 86400000));
}

let digestCache = { key: '', data: null };   

function loadDigest() {
    const p = DIGEST_FILE();
    let key = p + '|0';
    try { const st = statSync(p); key = p + '|' + st.mtimeMs + '|' + st.size; } catch { key = p + '|0'; }
    if (digestCache.key === key) return digestCache.data;
    let data = null;
    try {
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (j && typeof j === 'object' && !Array.isArray(j)) data = j;
    } catch { data = null; }
    digestCache = { key, data };
    return data;
}

function digestPart(peerId, now) {
    if (String(process.env.QQBOT_GROUP_DIGEST_INJECT ?? '1').trim() === '0') return null;
    const j = loadDigest();
    if (!j) return null;
    let best = null;
    for (const v of Object.values(j)) {
        if (!v || typeof v !== 'object') continue;
        if (String(v.gid ?? '') !== String(peerId)) continue;
        if (!best || String(v.day) > String(best.day)) best = v;
    }
    if (!best) return null;
    const day = String(best.day ?? '').trim();
    const text = String(best.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const age = digestAgeDays(day, now);
    if (age === null || age >= DIGEST_DROP_DAYS) return null;
    const body = text.slice(0, 150);
    const tag = age <= DIGEST_FRESH_DAYS
        ? `〔群日报·${day}〕`
        : `〔群日报·${day}｜旧观测·${age} 天前〕`;
    return { line: `〔群档·内部〕${tag}${body}`, day, ageDays: age, fresh: age <= DIGEST_FRESH_DAYS, chars: body.length };
}

let cache = { key: '', map: null };

function load() {
    const p = FILE();
    let mt = 0;
    try { mt = existsSync(p) ? statSync(p).mtimeMs : 0; } catch { mt = 0; }
    const key = `${p}|${mt}`;
    if (cache.key === key) return cache.map;
    let map = null;
    try {
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (j && typeof j === 'object' && !Array.isArray(j)) {
            map = {};
            for (const [k, v] of Object.entries(j)) {
                if (!k.startsWith('_') && v && typeof v === 'object') map[k] = v;
            }
        }
    } catch { map = null; }
    cache = { key, map };
    return map;
}

function positionLine(id) {
    const m = load();
    if (!m) return '';
    const e = m[id];
    if (!e) return '';

    const name = String(e.name ?? '').trim();
    const kind = String(e.kind ?? '').trim();
    const crowd = String(e.crowd ?? '').trim();
    const topic = String(e.topic ?? '').trim();
    const date = String(e.date ?? '').trim();
    if (!name && !crowd && !topic) return '';

    const head = (name || '本群') + (kind ? `（${kind}）` : '');
    const body = [crowd, topic ? `聊${topic}` : ''].filter(Boolean).join('；');
    let stale = '';
    try {
        const d = Date.parse(date);
        if (Number.isFinite(d)) {
            const days = Math.floor((Date.now() - d) / 86400000);
            if (days > 3) stale = `〔旧观测·${days} 天前，可能过时；要准就查记录〕`;
        }
    } catch { stale = ''; }
    let line = `〔群档·内部〕〔群定位·人工〕${head}：${body}${date ? `〔${date}〕` : ''}${stale}`;
    if (line.length > MAX_LEN) line = line.slice(0, MAX_LEN - 1) + '…';
    return line;
}

export function groupProfileBlock({ scope = '', peerId = '', now = Date.now() } = {}) {
    const empty = { text: '', hasPosition: false, digest: null };
    if (String(process.env.QQBOT_GROUP_PROFILE ?? '1').trim() === '0') return empty;
    if (scope !== 'group') return empty;
    const id = String(peerId ?? '').trim();
    if (!id) return empty;
    const pos = positionLine(id);
    if (!pos) return empty;          
    const dig = digestPart(id, now);
    return {
        text: [pos, dig?.line].filter(Boolean).join('\n') + '\n',
        hasPosition: true,
        digest: dig ? { day: dig.day, ageDays: dig.ageDays, fresh: dig.fresh, chars: dig.chars } : null,
    };
}

export function groupProfileLine({ scope = '', peerId = '' } = {}) {
    if (String(process.env.QQBOT_GROUP_PROFILE ?? '1').trim() === '0') return '';
    if (scope !== 'group') return '';
    const id = String(peerId ?? '').trim();
    if (!id) return '';
    const pos = positionLine(id);
    return pos ? pos + '\n' : '';
}

export function _reset() { cache = { key: '', map: null }; digestCache = { key: '', data: null }; }

const DUTY_ASK = /(群主|群管|管理员|群老大|群主人)/;
export function dutyHint(text) {
    try {
        if (String(process.env.QQBOT_DUTY_HINT ?? '1').trim() === '0') return '';
        if (!DUTY_ASK.test(String(text ?? ''))) return '';
        return LINES.dutyHint;
    } catch { return ''; }
}

export function _ids() { return Object.keys(load() ?? {}); }

if (process.argv.includes('--selftest')) {
    const dir = mkdtempSync(join(tmpdir(), 'gp-'));
    const P = join(dir, '群档.json');
    const D = join(dir, 'digest.json');
    process.env.QQBOT_GROUP_PROFILE_FILE = P;
    process.env.QQBOT_DIGEST_FILE = D;
    const now = new Date(2026, 10, 10, 12, 0, 0).getTime(); 
    const _d = new Date(); const todayStr = _d.getFullYear() + '-' + String(_d.getMonth() + 1).padStart(2, '0') + '-' + String(_d.getDate()).padStart(2, '0');
    let fail = 0;
    const ok = (cond, name, detail = '') => { console.log(`${cond ? '✅' : '❌'} ${name}${detail ? ' · ' + detail : ''}`); if (!cond) fail += 1; };
    const write = (p, obj) => writeFileSync(p, JSON.stringify(obj), 'utf8');
    const run = (opts = {}) => { _reset(); return groupProfileBlock({ scope: 'group', peerId: 'g1', now, ...opts }); };

    write(P, { g1: { name: '群一', kind: '外群', crowd: '10 人常驻', topic: '甲、乙', date: todayStr } });
    write(D, { 'g1|2026-11-09': { gid: 'g1', day: '2026-11-09', text: '【今日话题】丙 【气氛】热' } });
    let r = run();
    ok(r.hasPosition && !!r.digest && /〔群定位·人工〕/.test(r.text) && /〔群日报·2026-11-09〕/.test(r.text), '① 双源合并成一段', r.text.replace(/\n/g, '⏎'));
    ok(r.text.indexOf('群定位·人工') < r.text.indexOf('群日报·'), '①b 顺序=人工在前');
    ok(!/旧观测/.test(r.text), '①c 1 天前不降级');

    write(D, {});
    r = run();
    ok(r.hasPosition && !r.digest && r.text.includes('群定位·人工') && !r.text.includes('群日报'), '② 只有人工档');

    write(P, { other: { name: '别的群' } });
    write(D, { 'g1|2026-11-10': { gid: 'g1', day: '2026-11-10', text: '【今日话题】丁' } });
    r = run();
    ok(!r.hasPosition && !r.digest && r.text === '', '③ 未登记群：有日报也不注入（fail-closed）');

    write(P, { g1: { name: '群一', kind: '外群', crowd: '10 人常驻', topic: '甲、乙', date: todayStr } });
    write(D, { 'g1|2026-11-08': { gid: 'g1', day: '2026-11-08', text: 'x' } });
    r = run();
    ok(!!r.digest && /旧观测·2 天前/.test(r.text), '④ 2 天前降级旧观测', r.text.trim());
    write(D, { 'g1|2026-11-06': { gid: 'g1', day: '2026-11-06', text: 'x' } });
    r = run();
    ok(!r.digest && !r.text.includes('群日报'), '④b 4 天前不再注入');

    writeFileSync(P, '{坏', 'utf8'); writeFileSync(D, 'not json', 'utf8');
    let threw = false;
    try { r = run(); } catch { threw = true; }
    ok(!threw && r.text === '', '⑤ 坏 JSON 不抛、返回空');

    write(P, { g1: { name: '群一' } });
    r = groupProfileBlock({ scope: 'c2c', peerId: 'u1', now });
    ok(r.text === '', '⑥ c2c 不注入');
    process.env.QQBOT_GROUP_PROFILE = '0';
    r = run();
    ok(r.text === '', '⑥b 总开关关整段');
    delete process.env.QQBOT_GROUP_PROFILE;
    delete process.env.QQBOT_GROUP_PROFILE_FILE;
    delete process.env.QQBOT_DIGEST_FILE;
    _reset();
    console.log(fail === 0 ? '全部通过' : `失败 ${fail}`);
    process.exitCode = fail === 0 ? 0 : 1;
}
