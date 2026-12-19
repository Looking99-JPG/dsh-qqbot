import { existsSync, readFileSync, statSync } from 'node:fs';
import {
    judgeAttribution,
    mentionsIn as _sharedMentionsIn,
    stripMentions as _sharedStripMentions,
} from './injector-attribution.mjs';
import { BOT } from './persona.js';

export const stripMentions = _sharedStripMentions;
export const mentionsIn = _sharedMentionsIn;

const ATTEND = () => process.env.QQBOT_ATTEND_FILE || 'D:/qqbot-data/QQ群数据/出勤.jsonl';
const SELF_SAID = () => process.env.QQBOT_SELF_SAID_FILE || 'D:/qqbot-data/QQ群数据/鲸鱼娘的家/自述/我说过的话.jsonl';

const TAIL_BYTES = 512 * 1024;


const TRADE_TALK = /(纯币|出币|收币|卖币|买币|出号|收号|买号|卖号|代练|交易|挂单|拍卖|报价|价格|多少钱|几个钱|多少米|出金|收金|搬砖|租号|收购|出售|买卖|收一个|出一个|出手|卖了|买了)/;
const DOMAIN_WORD = /(专武|武器|音感仪|长刃|迅刀|佩枪|臂铠|配卡|词条|声骸|共鸣链|命座|圣遗物|专精|掉率|在哪|出处|获取|毕业|配队|阵容|面板|满级|技能|天赋|材料|推荐|开图|钢铁|圣所|仲裁|夜灵|三傻|大蜘蛛|紫卡|白金|声望|集团|赏金|氏族|开荒|配装|玩法)/;
const FOLLOW_MS = 180 * 1000;
const LAST_SELF_MS = 15 * 60 * 1000;

function trace(line) {
    if (String(process.env.QQBOT_PENDING_Q_TRACE ?? '0') !== '1') return;
    try { console.warn('[pending-q] ' + line); } catch {  }
}

export function pendingQEnabled() {
    return String(process.env.QQBOT_PENDING_Q ?? '1').trim() !== '0';
}

function tailText(f, bytes = TAIL_BYTES) {
    try {
        if (!existsSync(f)) return '';
        const size = statSync(f).size;
        if (size <= bytes) return readFileSync(f, 'utf8');
        const buf = readFileSync(f);
        const s = buf.subarray(size - bytes).toString('utf8');
        const i = s.indexOf('\n');
        return i >= 0 ? s.slice(i + 1) : s;
    } catch { return ''; }
}

export function lowInfo(text) {
    const s = stripMentions(text);
    if (!s) return false;                             
    if (s.length <= 4) return true;
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(s)) return true; 
    if (/^(在吗|在不|在不在|人呢|有人吗|喂|你好|出来|醒醒|试试|测试|test|ping)$/i.test(s)) return true;
    return false;
}

const QUESTION_WORD = /(怎么|怎样|怎么样|什么|啥|哪|多少|几点|多久|能不能|可不可以|有没有|是不是|要不要|如何|为什么|为啥|行不行|带什么|配什么|推荐什么|用什么|带哪|换什么)/;
const RECOMMEND_ASK = /(带什么|配什么|用什么|换什么|哪个好|怎么带|怎么配|怎么选|推荐什么|有啥推荐|怎么玩)/;
const ENTITY_WORD = /(专武|武器|音感仪|长刃|迅刀|佩枪|臂铠|配卡|词条|声骸|共鸣链|命座|圣遗物|专精|掉率|在哪|出处|获取|刷|毕业|配队|阵容|面板|满级|技能|天赋|材料|推荐)/;

export function looksLikeQuestion(text) {
    const s = stripMentions(text);
    if (s.length < 4) return false;
    if (/[？?]/.test(s)) return true;
    if (RECOMMEND_ASK.test(s) && s.length >= 4) return true;
    if (QUESTION_WORD.test(s) && (ENTITY_WORD.test(s) || s.length >= 8)) return true;
    if (ENTITY_WORD.test(s) && /[吗呢吧啊呀]$/.test(s)) return true;
    return false;
}

const clip = (t, n) => {
    const a = Array.from(String(t ?? ''));
    return a.length <= n ? a.join('') : a.slice(0, n).join('') + '…';
};

export function recentEntries(groupId, now, windowMs) {
    const want = String(groupId ?? '').replace(/^group:/, '').trim();
    if (!want) return [];
    const since = now - windowMs;
    const text = tailText(ATTEND());
    if (!text) return [];
    const rows = [];
    for (const line of text.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        let r;
        try { r = JSON.parse(s); } catch { continue; }
        if (r?.scope !== 'group') continue;
        if (String(r.peerId ?? '') !== want) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now + 60 * 1000) continue;
        const body = stripMentions(r.text);
        if (!body) continue;
        rows.push({
            t, startT: t,
            senderId: String(r.senderId ?? ''), nick: String(r.nick ?? '群友'),
            text: body, raw: String(r.text ?? ''),
        });
    }
    rows.sort((a, b) => a.t - b.t);
    const MERGE_MS = 120 * 1000;
    const merged = [];
    for (const r of rows) {
        const last = merged[merged.length - 1];
        if (last && last.senderId === r.senderId && r.t - last.t <= MERGE_MS) {
            last.text = last.text + ' / ' + r.text;
            last.raw = last.raw + ' / ' + r.raw;
            last.t = r.t;
        } else {
            merged.push({ ...r });
        }
    }
    return merged;
}

export function lastSelfSpokeAt(groupId, now, windowMs) {
    const want = String(groupId ?? '').replace(/^group:/, '').trim();
    if (!want) return 0;
    const since = now - windowMs;
    const text = tailText(SELF_SAID(), 256 * 1024);
    if (!text) return 0;
    let last = 0;
    for (const line of text.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        let r;
        try { r = JSON.parse(s); } catch { continue; }
        const peer = String(r?.peerId ?? '');
        if (peer !== 'group:' + want && peer !== want) continue;
        const t = Date.parse(r.t);
        if (!Number.isFinite(t) || t < since || t > now) continue;
        if (t > last) last = t;
    }
    return last;
}

function selfSpeakBefore(entries, i, selfAt) {
    const no = { afterSelfOnly: false, short: false, gap: null };
    if (!selfAt || !Number.isFinite(selfAt)) return no;
    const e = entries[i];
    const start = Number(Number.isFinite(e?.startT) ? e.startT : e?.t);
    if (!Number.isFinite(start) || start < selfAt) return no;
    for (let j = 0; j < entries.length; j += 1) {
        if (j === i) continue;
        const o = entries[j];
        const sj = Number(Number.isFinite(o?.startT) ? o.startT : o?.t);
        if (Number.isFinite(sj) && sj > selfAt && sj < start) return no;   
    }
    const gap = start - selfAt;
    return { afterSelfOnly: true, short: gap <= FOLLOW_MS, gap };
}

export function judgeOwnership(text, o = {}) {
    const raw = String(o.raw ?? text ?? '');
    const body = stripMentions(text ?? raw);
    const gap = Number(o.gap);
    const saidJustNow = o.afterSelfOnly && Number.isFinite(gap) && gap <= LAST_SELF_MS;
    const a = judgeAttribution(body, { raw, secondPersonToSelf: saidJustNow ? true : false });
    if (a.target === 'self' && a.signal !== 'second-person') return { owned: true, signal: a.signal, why: a.why };
    if (a.target === 'other' && a.signal === 'at-other') return { owned: false, signal: a.signal, why: a.why };
    const trade = TRADE_TALK.test(body);
    if (a.target === 'self' && a.signal === 'second-person') {
        if (!trade) return { owned: true, signal: 'second-person→her', why: '有「你/你们」，她 ' + Math.max(1, Math.round(gap / 1000)) + ' 秒前刚说过话且中间没人插话 ⇒ 这个「你」指她' };
        return { owned: false, signal: 'trade-talk', why: '有「你」但内容是买卖/交易话术 ⇒ 群友之间的事' };
    }
    if (trade) return { owned: false, signal: 'trade-talk', why: '第三人称买卖/交易话术（纯币/出币/多少钱/卖了…），不是问她' };
    if (a.target === 'other' && a.signal === 'second-person') {
        return { owned: false, signal: 'second-person→other', why: '有「你/你们」，但她不是这句之前最后说话的人 ⇒ 这个「你」指群友' };
    }
    if (o.afterSelfOnly && o.short) {
        return { owned: true, signal: 'follow-up', why: '她 ' + Math.max(1, Math.round(gap / 1000)) + ' 秒前刚说完，这句就是紧接着的下一句 ⇒ 追问她' };
    }
    if (DOMAIN_WORD.test(body)) {
        const w = String(body).match(DOMAIN_WORD)[0];
        return { owned: true, signal: 'domain-ask', why: '问的是游戏内容「' + w + '」——她是这个群的游戏资料 bot，这类问句默认由她答' };
    }
    return { owned: false, signal: 'none', why: '没有指向她的信号（@她/叫她' + BOT.self + '/她刚说完的追问/她能答的游戏实体），是群友之间的对话' };
}

export function pickPendingQuestion(entries, selfAt, opts = {}) {
    if (!Array.isArray(entries) || !entries.length) return null;
    const sink = Array.isArray(opts.sink) ? opts.sink : null;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
        const e = entries[i];
        if (!e || !Number.isFinite(e.t)) continue;
        if (selfAt && e.t <= selfAt) return null;      
        if (!looksLikeQuestion(e.text)) continue;
        const before = selfSpeakBefore(entries, i, selfAt);
        const own = judgeOwnership(e.text, {
            raw: e.raw ?? e.text,
            afterSelfOnly: before.afterSelfOnly,
            short: before.short,
            gap: before.gap,
        });
        if (!own.owned) {
            if (sink) sink.push({ nick: e.nick || '群友', text: e.text, t: e.t, signal: own.signal, why: own.why });
            continue;                                  
        }
        return { nick: e.nick || '群友', text: e.text, t: e.t, signal: own.signal, why: own.why };
    }
    return null;
}

const seen = new Map();
const SEEN_TTL = 30 * 60 * 1000;

function noteSeen(groupId, key, now) {
    const g = String(groupId ?? '');
    let m = seen.get(g);
    if (!m) { m = new Map(); seen.set(g, m); }
    for (const [k, at] of m) if (now - at > SEEN_TTL) m.delete(k);
    if (m.has(key)) return false;
    m.set(key, now);
    if (m.size > 64) m.delete(m.keys().next().value);
    return true;
}

export function pendingQuestionHint(o = {}) {
    try {
        if (!pendingQEnabled()) return '';
        const groupId = String(o.groupId ?? '').replace(/^group:/, '').trim();
        if (!groupId) return '';
        if (!lowInfo(o.currentText)) return '';        
        const atNow = mentionsIn(o.currentText);
        if (atNow.others.length && !atNow.self) {
            trace('不挂：本轮当前消息 @ 的是群友（' + atNow.others.length + ' 个），不是' + BOT.self);
            return '';
        }
        const now = Number(o.now) || Date.now();
        const windowMs = Number(o.windowMs) > 0 ? Number(o.windowMs) : 60 * 60 * 1000;
        const entries = recentEntries(groupId, now, windowMs).filter((e) => e.t < now - 1500);   
        if (!entries.length) return '';
        const selfAt = lastSelfSpokeAt(groupId, now, windowMs);
        const dropped = [];
        const q = pickPendingQuestion(entries, selfAt, { sink: dropped });
        if (!q) {
            trace('不挂：窗口内没有指向' + BOT.self + '的待答问句'
                + (dropped.length
                    ? '（舍掉 ' + dropped.length + ' 条：'
                        + dropped.slice(0, 3).map((d) => d.nick + '「' + clip(d.text, 12) + '」=' + d.signal).join(' / ')
                        + '）'
                    : ''));
            return '';
        }
        const key = String(q.t) + '|' + q.text.slice(0, 24);
        if (!noteSeen(groupId, key, now)) return '';
        trace('命中 [' + q.signal + '] ' + q.nick + '「' + clip(q.text, 16) + '」—— ' + q.why);
        const ago = Math.max(1, Math.round((now - q.t) / 60000));
        return '〔未答〕' + q.nick + ' 在 ' + ago + ' 分钟前问「' + clip(q.text, 20) + '」，还没人答——'
            + '这轮先答它，开头点明「回' + q.nick + '刚才那句」，别挂当前消息；答不上就说哪里不确定。\n';
    } catch {
        return '';
    }
}

export function _reset() {
    seen.clear();
}
