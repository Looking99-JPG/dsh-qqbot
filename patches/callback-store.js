import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const ledger = await import('./event-ledger.js').catch(() => null);

export const WINDOW_MS = 24 * 3600 * 1000;
export const DEDUP_MS = 48 * 3600 * 1000;
export const EXPIRE_MS = 36 * 3600 * 1000;
export const FOLLOWUP_EXPIRE_MS = 12 * 3600 * 1000;
const KEEP_MS = 7 * 86400 * 1000;

export const CALLBACK_TOPICS = [
    { id: 'exam', label: '考试/面试', re: /考试|面试|笔试|复试|初试|考研|考公|考编|上岸|补考|挂科|四六级|雅思|托福|答辩|毕业论文/ },
    { id: 'overtime', label: '加班/通宵', re: /加班|通宵|熬夜|通宵达旦|赶工|997|996|007|deadline|ddl|连着干|没睡/ },
    { id: 'move', label: '搬家/租房', re: /搬家|租房|找房|看房|房租|退租|合租|房东|中介|搬走|搬过去/ },
    { id: 'sick', label: '生病/不舒服', re: /生病|发烧|感冒|不舒服|头疼|头痛|头晕|胃疼|胃病|拉肚子|过敏|住院|挂水|牙疼|嗓子疼|中招|阳了/ },
    { id: 'travel', label: '出差/旅行', re: /出差|旅行|旅游|出游|赶飞机|赶火车|高铁|机票|酒店|行程|年假出去/ },
    { id: 'emo', label: '失恋/emo', re: /失恋|分手|被甩|emo了|emo中|难过|郁闷|崩溃|抑郁|心里堵|想哭/ },
    { id: 'work', label: '工作/工资', re: /上班|下班|发工资|工资条|老板|同事|辞职|裸辞|跳槽|实习|求职|周报|绩效|裁员|工位|打卡/ },
    { id: 'relation', label: '感情/相亲', re: /相亲|恋爱|对象|男朋友|女朋友|喜欢的人|表白|约会|彩礼|前任|催婚/ },
    { id: 'pet', label: '宠物', re: /宠物|养猫|养狗|遛狗|铲屎|猫粮|狗粮|仓鼠|喵星人|汪星人|猫(?!屎|腻)|狗(?!屎|屁|日|带|逼|币)/ },
    { id: 'money', label: '钱/消费', re: /花钱|省钱|穷|吃土|买不起|外卖|余额/ },
];

const TOPIC_BY_ID = new Map(CALLBACK_TOPICS.map((t) => [t.id, t]));

export function callbackEnabled() {
    return String(process.env.QQBOT_CALLBACK ?? '').trim() !== '0';
}

export function callbackHome() {
    return join(homedir(), '.dsh-qqbot');
}

export function callbackFile() {
    return process.env.QQBOT_CALLBACK_FILE || join(callbackHome(), 'callback.json');
}

export function attendanceFile() {
    return process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
}

export function topicLabel(id) {
    return TOPIC_BY_ID.get(id)?.label || String(id);
}

function cleanText(t) {
    return String(t ?? '').replace(/<qqbot-at-user[^>]*\/>|<@[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const JUNK_RE = /\[群聊的聊天记录\]|=== 消息|\[发送者\]|\[附件\d\]|合并转发/;

const MD_MEDIA_RE = /!?\[[^\]\n]{0,80}\]\((?:https?:)?\/\/[^)\s]+\)/g;
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>（）()\[\]]+/gi;
const CJK_RE = /[\u3400-\u9fff]/;

export function stripMedia(s) {
    return String(s ?? '').replace(MD_MEDIA_RE, ' ').replace(URL_RE, ' ').replace(/\s+/g, ' ').trim();
}

export function isJunkQuote(s) {
    const t = String(s ?? '').trim();
    if (!t) return true;
    if (JUNK_RE.test(t)) return true;
    const bare = stripMedia(t);
    if (!bare) return true;                                   
    const noPunct = bare.replace(/[\s\p{P}\p{S}]+/gu, '');
    if (!noPunct) return true;                                
    if (!CJK_RE.test(noPunct) && noPunct.length < 8) return true;   
    return false;
}

const MIN_QUOTE = 3;

export function clipText(t, n = 60) {
    const arr = Array.from(String(t ?? ''));
    return arr.length <= n ? arr.join('') : arr.slice(0, n).join('') + '…';
}

function pickSentence(text, re) {
    const parts = String(text).split(/[。！？!?；;\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const s of parts) if (re.test(s)) return s;
    return String(text);
}

export function loadCallbacks() {
    const f = callbackFile();
    if (!existsSync(f)) return [];
    try {
        const j = JSON.parse(readFileSync(f, 'utf8'));
        const items = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
        return items.filter((x) => x && typeof x === 'object');
    }
    catch { return []; }
}

export function saveCallbacks(items) {
    const f = callbackFile();
    try {
        mkdirSync(dirname(f), { recursive: true });
        const tmp = f + '.tmp';
        writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
        renameSync(tmp, f);
        return true;
    }
    catch { return false; }
}

const CANCEL_RE = /算了|改天|再说吧|不去了|取消了|没去成/;

function hasFollowupAfter(rows, r, t, now) {
    const gid = String(r?.peerId ?? '');
    const sid = String(r?.senderId ?? '');
    if (!gid || !sid) return false;
    const list = Array.isArray(rows) ? rows : [];
    for (let j = 0; j < list.length; j += 1) {
        const p = list[j];
        if (!p || p.scope !== 'group' || !p.text) continue;
        if (String(p.peerId ?? '') !== gid) continue;
        if (String(p.senderId ?? '') !== sid) continue;
        const pt = Date.parse(p.t);
        if (!Number.isFinite(pt) || pt <= t || pt > now + 60 * 1000) continue;
        const ptxt = stripMedia(cleanText(p.text));
        if (!ptxt || isJunkQuote(ptxt)) continue;
        if (CANCEL_RE.test(ptxt)) continue;
        return true;
    }
    return false;
}

export function extractCandidates(rows, now = Date.now()) {
    const since = now - WINDOW_MS;
    const found = [];
    const seen = new Set();
    for (let i = (rows?.length || 0) - 1; i >= 0; i -= 1) {
        const r = rows[i];
        if (!r || r.scope !== 'group' || !r.text) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now + 60 * 1000) continue;
        const text = stripMedia(cleanText(r.text));
        if (!text || isJunkQuote(text)) continue;
        const topic = CALLBACK_TOPICS.find((x) => x.re.test(text));
        if (!topic) continue;
        let quote = clipText(pickSentence(text, topic.re), 60);
        if (Array.from(quote).length < MIN_QUOTE) quote = clipText(text, 60);
        if (Array.from(quote).length < MIN_QUOTE) continue;
        const key = `${r.peerId || r.senderId}|${topic.id}`;
        if (seen.has(key)) continue;      
        seen.add(key);
        const ctx = [];
        for (let j = i - 1; j >= 0 && ctx.length < 2; j -= 1) {
            const p = rows[j];
            if (!p || p.scope !== 'group' || !p.text) continue;
            if (String(p.peerId ?? '') !== String(r.peerId ?? '')) continue;
            const pt = stripMedia(cleanText(p.text));
            if (!pt || isJunkQuote(pt)) continue;
            ctx.unshift(`${p.nick || '群友'}：${pt.slice(0, 40)}`);
        }
        found.push({
            topic: topic.id,
            senderId: r.senderId || '',
            nick: r.nick || '群友',
            peerId: r.peerId || '',
            quote,
            saidAt: new Date(t).toISOString(),
            saidMs: t,
            ctx,
            hasFollowup: hasFollowupAfter(rows, r, t, now),
        });
    }
    return found;
}

export function cooldownKey(x) {
    const gid = String(x?.gid ?? '').trim() || String(x?.peerId ?? '').trim();
    return gid ? `g:${gid}|${x?.topic ?? ''}` : `s:${x?.senderId ?? ''}|${x?.topic ?? ''}`;
}

export function recordCandidates(items, found, now = Date.now()) {
    const added = [];
    for (const c of found) {
        const cKey = cooldownKey({ gid: c.peerId, senderId: c.senderId, topic: c.topic });
        const dup = items.some((x) => x
            && cooldownKey(x) === cKey
            && Math.abs(now - Date.parse(x.createdAt)) < DEDUP_MS);
        if (dup) continue;
        const item = {
            createdAt: new Date(now).toISOString(),
            topic: c.topic,
            senderId: c.senderId,
            nick: c.nick,
            quote: c.quote,
            status: 'pending',
            gid: String(c.peerId || ''),   
            peerId: c.peerId,
            saidAt: c.saidAt,
            ctx: c.ctx,
            hasFollowup: c.hasFollowup === true,
        };
        items.push(item);
        added.push(item);
        try {
            ledger?.recordEvent?.({
                topic: c.topic,
                nick: c.nick,
                senderId: c.senderId,
                peerId: c.peerId,
                quote: c.quote,
                ctx: c.ctx,
                saidMs: Number.isFinite(Date.parse(c.saidAt)) ? Date.parse(c.saidAt) : now,
            });
        } catch {  }
    }
    return { items, added };
}

export function expireCandidates(items, now = Date.now()) {
    let expired = 0;
    for (const it of items) {
        if (!it || it.status !== 'pending') continue;
        const born = Date.parse(it.createdAt);
        const ttl = it.hasFollowup === false ? FOLLOWUP_EXPIRE_MS : EXPIRE_MS;
        if (!Number.isFinite(born) || now - born > ttl) {
            it.status = 'expired';
            it.expiredAt = new Date(now).toISOString();
            expired += 1;
        }
    }
    return { items, expired };
}

export function pickPending(items, peerId, now = Date.now()) {
    const cand = items.filter((it) => it
        && it.status === 'pending'
        && (!peerId || it.peerId === peerId)
        && rosterStatusOf(it.senderId) !== 'left'      
        && rosterStatusOf(it.senderId) !== 'kicked'
        && it.hasFollowup === true                     
        && Number.isFinite(Date.parse(it.createdAt))
        && now - Date.parse(it.createdAt) <= EXPIRE_MS);
    if (cand.length === 0) return null;
    cand.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return cand[0];
}

let __rosterStatus = { mt: 0, map: new Map() };
function rosterStatusOf(id) {
    try {
        const p = process.env.QQBOT_ROSTER_FILE || 'D:/qqbot-data/QQ群数据/成员.json';
        const st = statSync(p);
        if (st.mtimeMs !== __rosterStatus.mt) {
            const j = JSON.parse(readFileSync(p, 'utf8'));
            const map = new Map();
            for (const [k, v] of Object.entries((j && j.members) || {})) map.set(k, String((v && v.status) || ''));
            __rosterStatus = { mt: st.mtimeMs, map };
        }
        return __rosterStatus.map.get(String(id)) || '';
    } catch { return ''; }
}

export function markDone(items, item, now = Date.now()) {
    if (!item) return false;
    const hit = items.find((x) => x === item)
        || items.find((x) => x && x.createdAt === item.createdAt && x.senderId === item.senderId && x.topic === item.topic);
    if (!hit || hit.status !== 'pending') return false;
    hit.status = 'done';
    hit.doneAt = new Date(now).toISOString();
    return true;
}

function prune(items, now) {
    return items.filter((it) => {
        const born = Date.parse(it?.createdAt);
        return Number.isFinite(born) && now - born < KEEP_MS;
    });
}

export function refreshCallbacks({ rows = [], now = Date.now() } = {}) {
    let items = loadCallbacks();
    const before = items.length;
    const { expired } = expireCandidates(items, now);
    const { added } = recordCandidates(items, extractCandidates(rows, now), now);
    const kept = prune(items, now);
    if (added.length > 0 || expired > 0 || kept.length !== before || !existsSync(callbackFile())) {
        saveCallbacks(kept);
    }
    return { items: kept, added: added.length, expired };
}

export function relDay(saidAtIso, now = Date.now()) {
    const d = new Date(Date.parse(saidAtIso));
    if (!Number.isFinite(d.getTime())) return '';
    const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const n = new Date();
    const b = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    const days = Math.round((b - a) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days === 2) return '前天';
    return `${days} 天前`;
}

export function callbackHint(item, now = Date.now()) {
    if (!item) return '';
    const when = relDay(item.saidAt || item.createdAt, now);
    return `${when} ${item.nick} 提过「${item.quote}」（${topicLabel(item.topic)}）`;
}
