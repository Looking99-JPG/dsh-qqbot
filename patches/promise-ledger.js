import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FILE = () => process.env.QQBOT_PROMISE_FILE || join(homedir(), '.dsh-qqbot', 'promises.json');
const HIT_COOLDOWN_MS = 6 * 60 * 60 * 1000;   

function load() {
    try {
        if (!existsSync(FILE())) return [];
        const j = JSON.parse(readFileSync(FILE(), 'utf8'));
        return Array.isArray(j) ? j : (Array.isArray(j?.items) ? j.items : []);
    } catch { return []; }
}
function save(items) {
    try { writeFileSync(FILE(), JSON.stringify(items, null, 2), 'utf8'); return true; } catch { return false; }
}

export function listAll() { return load(); }
export function listOpen() { return load().filter((x) => !x.doneAt); }

export function addPromise({ senderId = '', nick = '', what = '', at = '', waitFor = [], payoff = '' }) {
    const items = load();
    const entry = {
        id: 'pid-' + Date.now().toString(36),
        senderId: String(senderId || ''),
        nick: String(nick || ''),
        what: String(what || ''),
        at: String(at || new Date().toISOString().slice(0, 10)),
        waitFor: (Array.isArray(waitFor) ? waitFor : String(waitFor).split(/[,，\s]+/)).filter(Boolean),
        payoff: String(payoff || ''),
        doneAt: null,
        lastHitAt: 0,
    };
    items.push(entry);
    save(items);
    return entry;
}

export function markDone(id, note = '') {
    const items = load();
    const it = items.find((x) => x.id === id);
    if (!it) return false;
    it.doneAt = new Date().toISOString().slice(0, 10);
    if (note) it.doneNote = String(note).slice(0, 200);
    return save(items);
}

function daysBetween(from, to = new Date().toISOString().slice(0, 10)) {
    const a = Date.parse(from + 'T00:00:00Z');
    const b = Date.parse(to + 'T00:00:00Z');
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return Math.round((b - a) / 86400000);
}

export function promiseLine({ senderId = '', text = '' } = {}) {
    const sid = String(senderId || '');
    const t = String(text || '');
    if (!t) return '';
    const now = Date.now();
    const hits = [];
    for (const it of listOpen()) {
        if (it.senderId && sid && String(it.senderId).toUpperCase() !== sid.toUpperCase()) continue;
        if (it.senderId && !sid) continue;
        const kws = (it.waitFor || []).filter(Boolean);
        if (!kws.length) continue;
        if (!kws.some((k) => t.includes(String(k)))) continue;
        if (it.lastHitAt && now - Number(it.lastHitAt) < HIT_COOLDOWN_MS) continue;
        hits.push(it);
    }
    if (!hits.length) return '';
    try {
        const items = load();
        for (const h of hits) {
            const it = items.find((x) => x.id === h.id);
            if (it) it.lastHitAt = now;
        }
        save(items);
    } catch {  }
    return hits.map((it) => {
        const who = it.nick ? it.nick + ' ' : '';
        const d = daysBetween(it.at);
        return `〔账本〕${who}${it.at} 说过「${it.what}」${d === null ? '' : `（距今 ${d} 天）`}；`
            + `他让你：${it.payoff}。`
            + `——如果这次就是他说的那件事，直接兑现；如果他只是顺口提到、不是在问你，就当没看见，别主动提。`;
    }).join('\n');
}

function selftest() {
    const tmp = join(process.env.TEMP || '.', 'promise-selftest-' + Date.now() + '.json');
    process.env.QQBOT_PROMISE_FILE = tmp;
    const ok = [];
    const eq = (name, cond) => ok.push([name, !!cond]);

    addPromise({ senderId: 'AAA111', nick: '🌟', what: '他 10-20 出了非洲之星，让下次再出时对比间隔', at: '2026-10-20', waitFor: ['非洲之星', '又出了'], payoff: '算给他看隔了多少天' });
    eq('空文本不命中', promiseLine({ senderId: 'AAA111', text: '' }) === '');
    eq('别人说起不命中', promiseLine({ senderId: 'BBB222', text: '非洲之星又出了' }) === '');
    const hit = promiseLine({ senderId: 'aaa111', text: '我今天又出了一颗非洲之星' });
    eq('本人命中（大小写不敏感）', hit.includes('〔账本〕') && hit.includes('非洲之星'));
    eq('命中带天数', /距今 \d+ 天/.test(hit));
    eq('6 小时内不再命中（冷却）', promiseLine({ senderId: 'AAA111', text: '非洲之星' }) === '');
    const open = listOpen();
    eq('未兑现仍有 1 条', open.length === 1);
    markDone(open[0].id);
    eq('兑现后不再命中', promiseLine({ senderId: 'AAA111', text: '非洲之星' }) === '');
    try { require('node:fs').unlinkSync(tmp); } catch { }

    const bad = ok.filter(([, v]) => !v);
    for (const [n, v] of ok) console.log((v ? '✅ ' : '❌ ') + n);
    console.log(`合计 ${ok.length - bad.length} 绿 / ${bad.length} 红`);
    process.exit(bad.length ? 1 : 0);
}

try {
    if (process.argv[1] && /promise-ledger\.js$/.test(process.argv[1].replace(/\\/g, '/')) && process.argv.includes('--selftest')) selftest();
} catch {  }
