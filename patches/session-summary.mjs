import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function sessionSummaryFile() {
    return process.env.QQBOT_SESSION_SUMMARY_FILE || path.join(os.homedir(), '.dsh-qqbot', 'session-summaries.json');
}
export function sessionSummaryEnabled() {
    return String(process.env.QQBOT_SESSION_SUMMARY ?? '1') !== '0';
}
const STOP = /^(?:的|了|吗|呢|啊|吧|是|有|没|在|这|那|和|与|我|你|他|她|它|们|就|都|也|还|很|太|不|要|会|能|把|被|对|给|从|到|以及|请问|怎么|什么|为什么|哪些|哪个|那个|这个|一下|可以|没有|不是|就是|然后|但是|因为|所以)$/;
const EVENT_RE = /(决定|约定|以后|下次|明天|后天|昨天|今天|生日|喜欢|讨厌|不吃|爱吃|怕|打算|计划|记得|说过|名字|叫|住在|来自|工作|上学|养了|买了|抽到|通关|打到|段位|周年|考试|放假|结婚|入职|离职|本命|主玩)/;
function clean(text) {
    return String(text ?? '')
        .replace(/<qqbot-at-user[^>]*\/?>/gi, '')
        .replace(/<@!?[^>]+>/g, '')
        .replace(/<faceType=[^>]*>/gi, '')
        .replace(/<[^>]{1,40}>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
const FACT_KEEP = /(决定|约定|记得|说过|住在|来自)/;
const QUESTION_WORD = /(啥|什么|哪|谁|怎么|为什么|为啥|多少|几[个号点天]|多久|是不是|有没有|能不能|会不会|可不可以|来着)/;
export function shouldRemember(text) {
    const s = clean(text);
    if (s.length < 8) return false;
    if (/^(?:哈+|草+|6+|嗯+|哦+|对+|好+|行+|笑死|确实|真的假的|[?？!！。.~～]+)$/i.test(s)) return false;
    if (/https?:\/\//i.test(s)) return false;
    if (!FACT_KEEP.test(s)) {
        if (/[?？]\s*$/.test(s)) return false;
        if (/(吗|么|来着)\s*$/.test(s)) return false;
        if (/呢\s*$/.test(s) && QUESTION_WORD.test(s)) return false;
    }
    if (EVENT_RE.test(s)) return true;
    return s.length >= 14 && /[\u4e00-\u9fff]{4,}/.test(s);
}
function keyOf(scope, peerId) { return `${String(scope || '')}:${String(peerId || '')}`; }
function load() {
    try {
        const j = JSON.parse(fs.readFileSync(sessionSummaryFile(), 'utf8'));
        if (j && typeof j === 'object' && j.chats && typeof j.chats === 'object') return j;
    } catch {  }
    return { version: 1, chats: {} };
}
function save(j, onError) {
    try {
        const f = sessionSummaryFile();
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const tmp = f + '.tmp-' + process.pid + '-' + Date.now();
        fs.writeFileSync(tmp, JSON.stringify(j), 'utf8');
        fs.renameSync(tmp, f);
        return true;
    } catch (e) {
        try { onError?.(e); } catch {  }
        return false;
    }
}
export function addSessionNote({ scope = '', peerId = '', senderId = '', text = '', now = Date.now(), logger = null } = {}) {
    try {
        if (!sessionSummaryEnabled() || (scope !== 'group' && scope !== 'c2c')) return false;
        if (!peerId || !shouldRemember(text)) return false;
        const j = load();
        const key = keyOf(scope, peerId);
        const chat = j.chats[key] || (j.chats[key] = { scope, peerId: String(peerId), updatedAt: 0, notes: [] });
        const s = clean(text).slice(0, 120);
        const who = String(senderId || '').slice(-8);
        if (!Array.isArray(chat.notes)) chat.notes = [];
        const dup = chat.notes.some((n) => n && n.text === s && n.who === who);
        if (dup) return false;
        chat.notes.push({ t: new Date(now).toISOString(), who, text: s });
        if (chat.notes.length > 30) chat.notes = chat.notes.slice(-30);
        chat.updatedAt = now;
        const keys = Object.keys(j.chats);
        if (keys.length > 80) { keys.sort((a, b) => (j.chats[a].updatedAt || 0) - (j.chats[b].updatedAt || 0)); for (const k of keys.slice(0, keys.length - 80)) delete j.chats[k]; }
        return save(j, (e) => logger?.warn?.('[session-summary] save failed: ' + String(e?.message || e)));
    } catch (e) { try { logger?.warn?.('[session-summary] add failed: ' + String(e?.message || e)); } catch {} return false; }
}
function grams(text) {
    const c = clean(text).toLowerCase();
    const s = c.replace(/[^\u4e00-\u9fffa-z0-9]+/g, '');
    const set = new Set();
    for (const w of c.split(/[^\u4e00-\u9fffa-z0-9]+/g)) if (w.length >= 2 && !STOP.test(w)) set.add(w);
    for (let i = 0; i + 2 <= s.length; i++) { const g = s.slice(i, i + 2); if (!STOP.test(g)) set.add(g); }
    return set;
}
export function recallSessionSummary({ scope = '', peerId = '', text = '', k = 2 } = {}) {
    try {
        if (!sessionSummaryEnabled() || !peerId || !String(text || '').trim()) return '';
        const j = load();
        const chat = j.chats[keyOf(scope, peerId)];
        if (!chat || !Array.isArray(chat.notes) || !chat.notes.length) return '';
        const q = grams(text);
        if (!q.size) return '';
        const scored = [];
        for (const n of chat.notes) {
            if (!n || typeof n.text !== 'string' || !n.text) continue;
            const g = grams(n.text);
            let score = 0;
            for (const x of q) if (g.has(x)) score += x.length >= 3 ? 2 : 1;
            if (score > 0 && n.text !== clean(text)) scored.push({ n, score });
        }
        scored.sort((a, b) => b.score - a.score || String(b.n.t).localeCompare(String(a.n.t || '')));
        const picked = scored.slice(0, Math.max(1, Number(k) || 2));
        if (!picked.length) return '';
        return picked.map(({ n }) => `- ${n.text}（${localDayLabel(n.t)}）`).join('\n') + '\n';
    } catch { return ''; }
}
function localDayLabel(t) {
    const ms = Date.parse(String(t ?? ''));
    if (!Number.isFinite(ms)) return String(t ?? '').slice(5, 10);
    return new Date(ms + 8 * 3600e3).toISOString().slice(5, 10);
}
export function _reset() { try { fs.rmSync(sessionSummaryFile(), { force: true }); } catch {} }
